/**
 * Consultas de AXIS a los datos (parte 4c, ReAct acotado).
 *
 *   1.ª llamada  el modelo responde o pide UNA consulta («consulta»)
 *   dispositivo  Finax la valida y la ejecuta sobre los movimientos LOCALES
 *   2.ª llamada  el modelo responde con el resultado («resultados_de_consultas»);
 *                ya no puede pedir otra
 *
 * Solo tres consultas, cerradas y de solo lectura. Lo que pide el modelo se
 * valida estrictamente (`parseToolRequest`); lo que devuelve Finax va acotado
 * (como mucho 5 movimientos y 8 categorías, conceptos de 60 caracteres, sin
 * notas y sin nada que parezca un secreto) y con las cifras ya formateadas,
 * para que el modelo las copie y la validación las reconozca (`toolResultFigures`).
 *
 * Desde el 2026-12-24 también hace CUENTAS (`simular`, `comparar_productos`: chat/calc.ts) y puede encadenar hasta
 * `MAX_ROUNDS` consultas. Finax calcula; el modelo solo lo cuenta. Las cuentas claras del mensaje («¿me compro unas
 * zapatillas de 120 €?») las hace el dispositivo antes de llamar a la IA y viajan ya en la primera llamada.
 * `toolsLeft` dice cuántas consultas quedan; un cliente antiguo no lo manda y sigue con una sola y sin cuentas.
 */
import { formatCents } from '../../money'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, movementLabel, type Movement } from '../../types'
import { extractFigures, type AllowedFigure } from '../core/figures'
import { looksLikeSecret } from './secrets'
import { categorySpend, compareWithBefore } from './spending'

const CATEGORIES: readonly string[] = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES]

export const CHAT_TOOLS = ['resumen_mes', 'gasto_por_categoria', 'buscar_movimientos', 'buscar_mercado', 'simular', 'comparar_productos', 'lo_que_viene', 'objetivo'] as const
/** Las que hacen cuentas con tus datos (chat/calc.ts). */
export const CALC_TOOLS: ReadonlySet<ChatToolName> = new Set(['simular', 'comparar_productos', 'lo_que_viene', 'objetivo'])
/** Qué se puede simular. */
export const CALC_CASES = ['compra', 'gasto_mensual', 'gastar_menos', 'ingreso_mensual', 'prestamo', 'invertir_una_vez', 'invertir_cada_mes', 'ahorrar', 'ahorrar_cada_mes'] as const
export type CalcCase = (typeof CALC_CASES)[number]
/** Consultas que ejecuta el servidor (necesitan internet), nunca el dispositivo: el cliente no puede aportar su resultado. */
export const SERVER_TOOLS: ReadonlySet<ChatToolName> = new Set(['buscar_mercado'])
export type ChatToolName = (typeof CHAT_TOOLS)[number]

export const TOOL_LIMITS = Object.freeze({
  /** Consultas que puede pedir el modelo por pregunta (3 llamadas como mucho). */
  MAX_ROUNDS: 2,
  /** Resultados que admite el servidor: las cuentas hechas antes de llamar y las consultas. */
  MAX_RESULTS: 4,
  MAX_MOVEMENTS: 5,
  MAX_CATEGORIES: 8,
  MAX_LABEL_CHARS: 60,
  MAX_SEARCH_CHARS: 40,
  /** Dos nombres de producto. */
  MAX_PRODUCTS_CHARS: 160,
  MAX_AMOUNT_EUR: 10_000_000,
  MAX_MONTHS: 600,
})

export interface ChatToolRequest {
  herramienta: ChatToolName
  /** `YYYY-MM`. Obligatorio en resumen_mes y gasto_por_categoria. */
  mes?: string
  categoria?: string
  /** Texto a buscar en el concepto (buscar_movimientos). */
  texto?: string
  tipo?: 'ingreso' | 'gasto'
  /** Qué simular. Obligatorio en simular, con «importe». */
  caso?: CalcCase
  /** En euros. */
  importe?: number
  meses?: number
  /** Interés anual de un préstamo (%). */
  interes?: number
}

export interface ChatToolResult {
  consulta: ChatToolRequest
  /** Resultado ya resumido, con importes formateados («1.300,00 €»). */
  resultado: Record<string, unknown>
}

/** Descripción de las consultas para el modelo (solo en la primera llamada). */
export const TOOLS_FOR_PROMPT = {
  instrucciones:
    'Si para responder bien necesitas un dato exacto de sus movimientos que NO está en «datos_actuales» (por ejemplo, cuánto gastó en una categoría un mes concreto o qué movimientos tiene con un concepto), pide UNA consulta en «consulta» y pon en «reply» solo una frase breve. Finax la ejecutará en su dispositivo y te devolverá el resultado. Si ya tienes los datos, «consulta» debe ser null. Nunca pidas una consulta para algo que no sea una cifra o un movimiento suyo.',
  consultas: {
    resumen_mes: 'Ingresos, gastos y ahorro de un mes. Requiere «mes» (AAAA-MM).',
    gasto_por_categoria: 'Gasto por categoría de un mes, o el de una sola categoría (con los meses anteriores y tu media, para saber si se está pasando). Requiere «mes» (AAAA-MM); «categoria» opcional.',
    buscar_movimientos: `Hasta ${TOOL_LIMITS.MAX_MOVEMENTS} movimientos, los más recientes, filtrados por «mes», «categoria», «tipo» (ingreso | gasto) y/o «texto» del concepto.`,
    buscar_mercado:
      'Si pregunta por un activo o un tema de mercado (oro, depósitos, tipos, hipotecas, bolsa…): titulares recientes de fuentes oficiales (BCE, Fed, Banco de España) y la nota de la investigación de Finax sobre ese tema. Requiere «texto» con el tema (pocas palabras). Es contexto fechado, nunca una recomendación.',
  },
  categorias: CATEGORIES,
} as const

const CALC_TOOLS_FOR_PROMPT = {
  simular:
    'Hace las cuentas de una decisión con sus datos y su plan. Requiere «caso» e «importe» (euros). Casos: compra (¿me lo puedo permitir?, y cuánto sería invertido), gasto_mensual (un gasto NUEVO que ahora no tiene: una suscripción, un gimnasio), gastar_menos (recortar algo que ya gasta: «importe» es lo que dejaría de gastar al mes y «categoria», en qué; su ahorro SUBE), ingreso_mensual (le suben la paga), prestamo (requiere «meses» e «interes» en %), invertir_una_vez, invertir_cada_mes («meses» opcional: 120 por defecto), ahorrar (cuánto tarda en juntar esa cantidad) y ahorrar_cada_mes (cuánto junta; «meses» opcional).',
  lo_que_viene: 'Cuánto puede gastar aún este mes sin bajar su ahorro y qué gastos que no son de cada mes vienen en los próximos 3 meses. Sin más datos.',
  objetivo: 'Si llega a tiempo a uno de sus objetivos, qué va antes, cuánto le falta y cuándo lo tendría. Requiere «texto» con el nombre del objetivo.',
  comparar_productos: 'Compara dos o más fondos o ETF del catálogo de Finax: comisión, coste con sus aportaciones y si llevan lo mismo. Requiere «texto» con sus nombres separados por «;».',
} as const

/** Lo que se ofrece a un cliente que sabe encadenar consultas y hacer cuentas. */
export function toolsForPrompt({ left, generic }: { left: number; generic?: boolean }) {
  const { comparar_productos: compare, ...calc } = CALC_TOOLS_FOR_PROMPT
  return {
    instrucciones: `Si para responder bien te falta un dato exacto de sus movimientos o una CUENTA (si se puede permitir algo, cuánto tendría si invierte, cuánto tarda en ahorrar), pide una consulta en «consulta» y pon en «reply» solo una frase breve. Finax la ejecuta en su dispositivo y te devuelve el resultado. Te ${left === 1 ? 'queda 1 consulta' : `quedan ${left} consultas`}. NUNCA hagas tú esas cuentas. Si «resultados_de_consultas» ya trae lo que necesitas, no la repitas: «consulta» debe ser null.`,
    consultas: { ...TOOLS_FOR_PROMPT.consultas, ...calc, ...(generic ? {} : { comparar_productos: compare }) },
    categorias: CATEGORIES,
  }
}

/** ¿Puede pedir otra consulta? Sin `toolsLeft` (cliente antiguo), una sola y nunca con resultados. */
export const toolsOffered = (input: { toolsLeft?: number; toolResults?: readonly ChatToolResult[] }): boolean => (input.toolsLeft === undefined ? !input.toolResults : input.toolsLeft > 0)

/** Cómo contar los resultados, según lo que traen. */
export const RESULTS_GUIDE =
  'Son cuentas y datos de Finax: úsalos y no los recalcules. Con una simulación, empieza por la respuesta clara (sí, con cuidado o todavía no), di por qué con una o dos cifras, compara con la otra opción si la hay (invertirlo, esperar) y termina con lo que harías tú. Lo que daría invertir es una aproximación: preséntalo con «podría» o «unos», di que también puede perder y no lo des por hecho.'

/** Esquema del campo «consulta» (solo en la primera llamada). */
export const TOOL_REQUEST_SCHEMA = {
  anyOf: [
    { type: 'null' },
    {
      type: 'object',
      properties: {
        herramienta: { type: 'string', enum: CHAT_TOOLS.filter((t) => !CALC_TOOLS.has(t)) },
        mes: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        categoria: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        texto: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        tipo: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['ingreso', 'gasto'] }] },
      },
      required: ['herramienta', 'mes', 'categoria', 'texto', 'tipo'],
      additionalProperties: false,
    },
  ],
} as const

/** El mismo, con los campos de las cuentas. */
export const CALC_REQUEST_SCHEMA = {
  anyOf: [
    { type: 'null' },
    {
      type: 'object',
      properties: {
        ...TOOL_REQUEST_SCHEMA.anyOf[1].properties,
        herramienta: { type: 'string', enum: [...CHAT_TOOLS] },
        caso: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...CALC_CASES] }] },
        importe: { anyOf: [{ type: 'null' }, { type: 'number' }] },
        meses: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
        interes: { anyOf: [{ type: 'null' }, { type: 'number' }] },
      },
      required: [...TOOL_REQUEST_SCHEMA.anyOf[1].required, 'caso', 'importe', 'meses', 'interes'],
      additionalProperties: false,
    },
  ],
} as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const CATEGORY_SET: ReadonlySet<string> = new Set(CATEGORIES)

/** Consulta pedida por el modelo, validada; `null` si no hay o no es válida. */
export function parseToolRequest(raw: unknown): ChatToolRequest | null {
  if (!isRecord(raw)) return null
  const allowed = new Set(['herramienta', 'mes', 'categoria', 'texto', 'tipo', 'caso', 'importe', 'meses', 'interes'])
  if (Object.keys(raw).some((k) => !allowed.has(k))) return null
  const tool = raw.herramienta
  if (typeof tool !== 'string' || !(CHAT_TOOLS as readonly string[]).includes(tool)) return null
  const opt = (k: string) => (raw[k] === null || raw[k] === undefined ? undefined : raw[k])
  const mes = opt('mes')
  const categoria = opt('categoria')
  const texto = opt('texto')
  const tipo = opt('tipo')
  if (mes !== undefined && (typeof mes !== 'string' || !MONTH.test(mes))) return null
  if (categoria !== undefined && (typeof categoria !== 'string' || !CATEGORY_SET.has(categoria))) return null
  if (texto !== undefined && (typeof texto !== 'string' || texto.trim() === '' || texto.length > (tool === 'comparar_productos' ? TOOL_LIMITS.MAX_PRODUCTS_CHARS : TOOL_LIMITS.MAX_SEARCH_CHARS) || looksLikeSecret(texto))) return null
  if (tipo !== undefined && tipo !== 'ingreso' && tipo !== 'gasto') return null
  if ((tool === 'resumen_mes' || tool === 'gasto_por_categoria') && mes === undefined) return null
  if ((tool === 'buscar_mercado' || tool === 'comparar_productos' || tool === 'objetivo') && texto === undefined) return null
  const calc = tool === 'simular' ? parseCalc(opt) : {}
  if (calc === null) return null
  return {
    herramienta: tool as ChatToolName,
    ...(mes !== undefined ? { mes: mes as string } : {}),
    ...(categoria !== undefined ? { categoria: categoria as string } : {}),
    ...(texto !== undefined ? { texto: (texto as string).trim() } : {}),
    ...(tipo !== undefined ? { tipo: tipo as 'ingreso' | 'gasto' } : {}),
    ...calc,
  }
}

/** Los campos de `simular`; `null` si falta alguno o no tiene sentido. En las demás herramientas se ignoran. */
function parseCalc(opt: (k: string) => unknown): Pick<ChatToolRequest, 'caso' | 'importe' | 'meses' | 'interes'> | null {
  const caso = opt('caso')
  const importe = opt('importe')
  const meses = opt('meses')
  const interes = opt('interes')
  if (typeof caso !== 'string' || !(CALC_CASES as readonly string[]).includes(caso)) return null
  if (typeof importe !== 'number' || !Number.isFinite(importe) || importe < 0.01 || importe > TOOL_LIMITS.MAX_AMOUNT_EUR) return null
  if (meses !== undefined && (typeof meses !== 'number' || !Number.isInteger(meses) || meses < 1 || meses > TOOL_LIMITS.MAX_MONTHS)) return null
  if (interes !== undefined && (typeof interes !== 'number' || !Number.isFinite(interes) || interes < 0 || interes > 100)) return null
  if (caso === 'prestamo' && (meses === undefined || interes === undefined)) return null
  return { caso: caso as CalcCase, importe: Math.round(importe * 100) / 100, ...(meses !== undefined ? { meses: meses as number } : {}), ...(interes !== undefined ? { interes: interes as number } : {}) }
}

/** La misma consulta con los mismos datos: repetirla no aporta nada. */
export const sameRequest = (a: ChatToolRequest, b: ChatToolRequest): boolean => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const signed = (m: Movement) => (m.type === 'ingreso' ? m.amountCents : -m.amountCents)
/** Concepto que puede salir del dispositivo: el que se ve en Movimientos, recortado y nunca algo que parezca un secreto. */
const safeLabel = (m: Movement) => {
  const label = movementLabel(m).slice(0, TOOL_LIMITS.MAX_LABEL_CHARS)
  return looksLikeSecret(label) ? m.category : label
}

/** Ejecuta una consulta ya validada sobre los movimientos locales. Pura y determinista. */
export function runChatTool(request: ChatToolRequest, movements: readonly Movement[]): ChatToolResult {
  if (SERVER_TOOLS.has(request.herramienta)) throw new Error('consulta que solo ejecuta el servidor')
  if (CALC_TOOLS.has(request.herramienta)) throw new Error('las cuentas las hace chat/calc.ts')
  const inMonth = (m: Movement) => !request.mes || m.date.startsWith(request.mes)
  switch (request.herramienta) {
    case 'resumen_mes': {
      const ms = movements.filter(inMonth)
      const income = ms.filter((m) => m.type === 'ingreso').reduce((t, m) => t + m.amountCents, 0)
      const expense = ms.filter((m) => m.type === 'gasto').reduce((t, m) => t + m.amountCents, 0)
      return {
        consulta: request,
        resultado: { mes: request.mes, movimientos: ms.length, ingresos: formatCents(income), gastos: formatCents(expense), ahorro: formatCents(income - expense) },
      }
    }
    case 'gasto_por_categoria': {
      const byCategory = new Map<string, number>()
      for (const m of movements) if (m.type === 'gasto' && inMonth(m)) byCategory.set(m.category, (byCategory.get(m.category) ?? 0) + m.amountCents)
      if (request.categoria) {
        const compared = request.mes ? compareWithBefore(categorySpend(movements, request.categoria, request.mes)) : {}
        return { consulta: request, resultado: { mes: request.mes, categoria: request.categoria, gasto: formatCents(byCategory.get(request.categoria) ?? 0), ...compared } }
      }
      const list = [...byCategory.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')).slice(0, TOOL_LIMITS.MAX_CATEGORIES)
      return { consulta: request, resultado: { mes: request.mes, por_categoria: list.map(([categoria, cents]) => ({ categoria, gasto: formatCents(cents) })) } }
    }
    case 'buscar_movimientos': {
      const needle = request.texto ? fold(request.texto) : null
      const found = movements
        .filter((m) => inMonth(m) && (!request.categoria || m.category === request.categoria) && (!request.tipo || m.type === request.tipo) && (!needle || fold(movementLabel(m)).includes(needle)))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.amountCents - a.amountCents))
      return {
        consulta: request,
        resultado: {
          encontrados: found.length,
          movimientos: found.slice(0, TOOL_LIMITS.MAX_MOVEMENTS).map((m) => ({ fecha: m.date, tipo: m.type, importe: formatCents(signed(m)), categoria: m.category, concepto: safeLabel(m) })),
        },
      }
    }
    default:
      // Nunca llega aquí: las del servidor y las cuentas se descartan arriba.
      throw new Error('consulta desconocida')
  }
}

/** Forma y límites de un resultado recibido por el servidor (defensa: el cliente podría mandar cualquier cosa). */
export function isChatToolResults(v: unknown): v is ChatToolResult[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > TOOL_LIMITS.MAX_RESULTS) return false
  return v.every((r) => {
    const consulta = isRecord(r) ? parseToolRequest(r.consulta) : null
    // El resultado de una consulta del servidor nunca puede venir del cliente.
    if (!isRecord(r) || consulta === null || SERVER_TOOLS.has(consulta.herramienta) || !isRecord(r.resultado)) return false
    const text = JSON.stringify(r.resultado)
    return text.length <= 2_000 && !looksLikeSecret(text)
  })
}

/** Cifras de los resultados: el chat puede citarlas (fuente `history`, como el histórico compacto). */
export function toolResultFigures(results: readonly ChatToolResult[] | undefined): AllowedFigure[] {
  if (!results) return []
  const texts: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') texts.push(v)
    else if (typeof v === 'number') texts.push(`${v} movimientos`)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (isRecord(v)) Object.values(v).forEach(walk)
  }
  // Los resultados de buscar_mercado son texto de terceros (titulares, notas): sus cifras no se pueden citar.
  for (const r of results) if (!SERVER_TOOLS.has(r.consulta.herramienta)) walk(r.resultado)
  return texts.flatMap((t) =>
    extractFigures(t).flatMap((f): AllowedFigure[] => {
      const n = Number(f.key.slice(2))
      if (f.kind === 'money') {
        const cents = Math.round(n * 100)
        // El mismo importe sin signo («gastaste 40,00 €») dice lo mismo.
        return [cents, Math.abs(cents)].map((c) => ({ key: `m:${(c / 100).toFixed(2)}`, kind: 'money' as const, cents: c, text: f.raw.trim(), label: 'Consulta de AXIS', source: 'history' as const }))
      }
      if (f.kind === 'percent') return [{ key: f.key, kind: 'percent', value: n, text: f.raw.trim(), label: 'Consulta de AXIS', source: 'history' }]
      if (f.kind === 'count') return [{ key: f.key, kind: 'count', value: n, text: f.raw.trim(), label: 'Consulta de AXIS', source: 'history' }]
      return []
    }),
  )
}

/* ------------------------- lo que dicen las cuentas ------------------------- */

export type CalcVerdict = 'sí' | 'con cuidado' | 'no por ahora'

/** Qué salió en cada compra simulada, para comprobar que la respuesta no lo contradice. */
export const purchaseVerdicts = (results: readonly ChatToolResult[] | undefined): CalcVerdict[] =>
  (results ?? []).filter((r) => r.consulta.caso === 'compra').map((r) => r.resultado.te_lo_puedes_permitir as CalcVerdict)

const ESTIMATES: ReadonlySet<string> = new Set(['si_va_mal', 'normal', 'si_va_bien', 'normal_limpio', 'normal_en_euros_de_hoy'])
/** Importes que solo existen como aproximación de futuro: no se pueden dar por hechos. */
export function estimateKeys(results: readonly ChatToolResult[] | undefined): Set<string> {
  const out = new Set<string>()
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string') {
      if (ESTIMATES.has(key)) for (const f of extractFigures(v)) if (f.kind === 'money') out.add(f.key)
    } else if (Array.isArray(v)) v.forEach((x) => walk(x))
    else if (isRecord(v)) for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  for (const r of results ?? []) if (CALC_TOOLS.has(r.consulta.herramienta)) walk(r.resultado)
  return out
}
