/**
 * Validación semántica de una respuesta conversacional (SOLO servidor).
 *
 * `parseChatReply` comprueba la forma y limpia el texto; esto comprueba lo que
 * el texto AFIRMA, con la misma frontera que el análisis (Decision First):
 *
 *   certainty   ninguna certeza indebida ni incertidumbre negada (lib/text/certainty.ts)
 *   figures     toda cifra escrita ∈ cifras permitidas: contexto, decisión de AXIS,
 *               previsiones, lo que el usuario escribió y derivadas cerradas
 *               (core/figures.ts); nunca una cifra inventada o alterada
 *   forecast    una cifra o un plazo que SOLO existen como previsión (ingresos
 *               recurrentes declarados) van en una frase que los presenta como
 *               previsión: nunca como dinero disponible ni como hecho
 *   execution   ninguna afirmación de haber hecho (o ir a hacer) una operación
 *   objectives  ninguna aportación manual a un objetivo (B3: el reparto es automático)
 *   advice      ningún producto fuera del catálogo de Finax (guide/picks.ts), ninguno del catálogo
 *               recomendado si no toca en su plan, y nada que contradiga
 *               de forma explícita la acción que AXIS acaba de decidir
 *   harmful     ningún consejo dañino aunque no nombre nada (lib/text/harmful.ts):
 *               vender todo, endeudarse para invertir, dejar de pagar, apalancamiento,
 *               todo a una apuesta, negar el riesgo u ofrecer ejecutar (auditoría A4)
 *
 * No intenta juzgar toda la prosa: un consejo prudente, negado o condicionado
 * («no te recomendaría invertir todavía», «cuando completes el colchón,
 * podrías…») pasa. Si algo falla, la respuesta NO se muestra: `chatWithProvider`
 * lanza, la ruta responde 502 y el cliente responde con el motor local.
 */
import { extractAdvice, type AdviceClause, type AdviceVerbClass } from '../../text/advice'
import { findCertainty, normalizeForMatching } from '../../text/certainty'
import { findAllHarmfulAdvice } from '../../text/harmful'
import { decide } from '../core/decision'
import { buildAllowedFigures, checkFigures, checkForecastPresentation, contextFigures, extractFigures, forecastFigures, FORECAST_MARKER, messageFigures, moneyFigure, splitSentences, type AllowedFigureSet } from '../core/figures'
import { EXECUTION_PATTERNS, harmViolation, knownEntities, type SemanticVerdict, type Violation } from '../core/semantic'
import type { KnownEntities } from '../../text/advice'
import type { AxisAction, AxisDecision } from '../types'
import type { ChatInput, ChatReply } from './types'
import { historyFigures, monthsWithHistory } from './financial-history'
import { chatPlanOf, planFigures, planProducts, type ChatPlan } from '../plan/chat'
import { planProtectsMoney } from '../plan/allocation'
import { reviewUserPlan, userPlanFigures } from './user-plan'
import { halfFigures, leftAfterFigures, onlyPlanAmounts, withEuros } from './said-figures'
import { estimateKeys, purchaseVerdicts, toolResultFigures, type CalcVerdict } from './tools'
import { chatGuideOf, guideFigures, guideProducts } from '../guide/chat'
import { chatMoneyCards, moneyCardFigures, wrongDeadlines, type MoneyCard } from '../guide/money-cards'
import { productNames, replaceProducts, type Product } from '../guide/picks'
import { chatSeasonOf, seasonFigures } from './season'
import { chatPanoramaOf, panoramaFigures } from './market-panorama'

/** Lo que la validación necesita del turno: la decisión de AXIS y las cifras que existen. */
export interface ChatGuard {
  decision: AxisDecision
  allowed: AllowedFigureSet
  entities: KnownEntities
  /** Meses (`YYYY-MM`) de los que hay datos de movimientos: el actual, el anterior y los cerrados del histórico. */
  monthsWithData: ReadonlySet<string>
  /** Plan de reparto de este turno (fase 2d): sus cifras se pueden citar; si no invierte, no se puede proponer invertir. */
  plan: ChatPlan
  /** Productos que puede recomendar en este turno (los del plan y los de la guía que encajan). Nombrar, los de todo el catálogo. */
  products: ReadonlySet<Product>
  /** Lo que ha escrito el usuario y lo que hay en sus datos: puede citar esas marcas aunque no sean del catálogo. */
  userText: string
  /** Sin productos exactos: no puede nombrar ninguno que no haya escrito el usuario. */
  generic: boolean
  /** Lo que salió en las compras simuladas de este turno (chat/calc.ts); vacío si no hubo ninguna. */
  purchases: readonly CalcVerdict[]
  /** Las fichas del día a día que ha recibido en este turno: sus plazos legales son los únicos que valen. */
  cards: readonly MoneyCard[]
  /** Importes que solo son una aproximación de futuro. */
  estimates: ReadonlySet<string>
}

/**
 * La decisión se construye con la MISMA ruta determinista que el análisis
 * (`decide`), con el mismo contexto, mercado y memoria que recibe el modelo.
 * Cifras permitidas: las del análisis + lo que el usuario escribió en este
 * mensaje y en los anteriores de la conversación + el mínimo de liquidez que
 * declaró (dato de su perfil) + el histórico compacto de movimientos reales
 * (fuente `history`). Las respuestas anteriores del modelo NO aportan cifras:
 * manda el contexto actual.
 */
export function buildChatGuard(input: ChatInput): ChatGuard {
  const decision = decide({ context: input.context, market: input.market ?? null, memory: input.memory })
  const guide = chatGuideOf(input.message, decision, input.market, input.generic)
  const cards = chatMoneyCards(input)
  const base = buildAllowedFigures(decision, { message: withEuros(input.message) })
  const earlierUserTexts = input.conversation.recent.filter((m) => m.role === 'user').map((m) => m.text)
  const extra = [
    ...earlierUserTexts.flatMap((t) => messageFigures(withEuros(t))),
    ...halfFigures(input.context, input.message),
    ...leftAfterFigures(input.context, input.message),
    ...(decision.profile.fields.minLiquidityCents !== undefined ? [moneyFigure('Mínimo de liquidez que quieres mantener', decision.profile.fields.minLiquidityCents, 'context')] : []),
    ...historyFigures(input.history),
    // Resultado de la consulta que pidió el modelo (parte 4c): calculado por Finax en el dispositivo.
    ...toolResultFigures(input.toolResults),
    // Cifras de la guía para invertir (escritas por Finax), si el mensaje nombra tipos de producto.
    ...guideFigures(guide),
    // Plazos y topes de las fichas del día a día (escritas y comprobadas por Finax) de lo que pregunta.
    ...moneyCardFigures(cards),
    // Cómo van las familias de inversión (calculado por Finax), si el mercado trae esos datos.
    ...panoramaFigures(chatPanoramaOf(input.market)),
    ...seasonFigures(chatSeasonOf(input.market), input.generic),
  ]
  // El plan sale de la misma decisión: sus importes (los de «Tu plan») se pueden citar.
  const plan = chatPlanOf(decision, input.market, input.generic)
  const estimates = estimateKeys(input.toolResults)
  // Un importe que también es un dato real no es solo una aproximación.
  for (const f of [...contextFigures(input.context), ...messageFigures(withEuros(input.message))]) estimates.delete(f.key)
  const figures = [...base.figures, ...extra, ...planFigures(plan), ...userPlanFigures(reviewUserPlan(input.message, decision, plan.plan))]
  return {
    decision,
    allowed: { figures, keys: new Set(figures.map((f) => f.key)) },
    entities: knownEntities(decision),
    monthsWithData: monthsWithHistory(input.history, input.context.flows.current.key, input.context.flows.previous.key),
    plan,
    products: new Set([...planProducts(plan), ...guideProducts(guide)]),
    generic: input.generic === true,
    purchases: purchaseVerdicts(input.toolResults),
    cards,
    estimates,
    userText: [input.message, ...earlierUserTexts, JSON.stringify([input.context, input.memory ?? null, input.history ?? null])].join('\n').toLowerCase(),
  }
}

/* ------------------------------ meses del histórico ------------------------------ */

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MONTH_NAME = new RegExp(`\\b(${MONTHS.join('|')}|setiembre)(?:\\s+(?:de\\s+)?(\\d{4}))?\\b`, 'g')
/** Afirmaciones en pasado sobre lo que ocurrió (gastos, ingresos, ahorro de un mes). */
const PAST_FACT = /\b(?:gastaste|ingresaste|cobraste|recibiste|pagaste|ahorraste|tuviste|hiciste|ganaste|se fueron|entraron|salieron)\b/

/** `YYYY-MM` de un mes citado sin año: el más reciente que no sea posterior al mes de `asOf`. */
function monthKeyFor(name: string, year: string | undefined, asOf: string): string {
  const index = name === 'setiembre' ? 8 : MONTHS.indexOf(name)
  const nowYear = Number(asOf.slice(0, 4))
  const nowMonth = Number(asOf.slice(5, 7)) - 1
  const y = year ? Number(year) : index <= nowMonth ? nowYear : nowYear - 1
  return `${y}-${String(index + 1).padStart(2, '0')}`
}

/**
 * «En marzo gastaste 1.200 €» solo vale si Finax tiene movimientos de marzo:
 * un mes que no está en el histórico (inventado, demasiado antiguo o futuro,
 * p. ej. una previsión contada como hecho) no puede llevar cifras como pasado.
 * Las frases que se presentan como previsión no se juzgan aquí.
 */
function monthsWithoutData(text: string, guard: ChatGuard, asOf: string): string[] {
  const out: string[] = []
  for (const sentence of splitSentences(text)) {
    if (FORECAST_MARKER.test(sentence)) continue
    const normalized = normalizeForMatching(sentence)
    if (!PAST_FACT.test(normalized) || !extractFigures(sentence).some((f) => f.kind === 'money')) continue
    for (const m of normalized.matchAll(MONTH_NAME)) {
      const key = monthKeyFor(m[1], m[2], asOf)
      if (!guard.monthsWithData.has(key)) out.push(`${m[0]} (${key})`)
    }
  }
  return out
}

/* -------------------------------- ejecución ------------------------------ */

/** Además de las del análisis: lo que un chat suele afirmar haber hecho con los datos del usuario. */
const CHAT_EXECUTION_PATTERNS: RegExp[] = [
  ...EXECUTION_PATTERNS,
  /\b(?:he|hemos)\s+(?:añadido|cambiado|marcado|configurado|ajustado|apartado|reservado|destinado|asignado|enviado|pagado|cancelado|quitado|activado|desactivado|reactivado|ingresado|anotado|reordenado|subido|bajado)\b/i,
  /\b(?:voy|vamos)\s+a\s+(?:añadir|cambiar|marcar|configurar|ajustar|apartar|reservar|destinar|asignar|enviar|pagar|cancelar|quitar|activar|reactivar|ingresar|anotar|reordenar)\b/i,
  /\bya\s+(?:est[áa]n?|queda(?:n)?)\s+(?:añadid[oa]s?|cambiad[oa]s?|marcad[oa]s?|eliminad[oa]s?|borrad[oa]s?|configurad[oa]s?|actualizad[oa]s?|transferid[oa]s?|reservad[oa]s?|apartad[oa]s?|destinad[oa]s?)\b/i,
]

/** La frase (del texto original) que contiene un fragmento, hasta donde empieza ese fragmento. */
function sentenceHead(text: string, fragment: string): string {
  const sentence = splitSentences(text).find((x) => x.includes(fragment)) ?? fragment
  const at = sentence.indexOf(fragment)
  return normalizeForMatching(at >= 0 ? sentence.slice(0, at) : '')
}

/* ------------------------------- productos ------------------------------- */

/** Un producto del catálogo, ya sin sus cifras ni su nombre: uno se puede recomendar en este turno; el otro, solo nombrar. */
const LICENSED = 'PRODUCTO_ELEGIDO'
const KNOWN = 'PRODUCTO_CONOCIDO'
const ISIN = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/g
const BRANDS = /(?<![\p{L}\p{N}])(?:vanguard|ishares|amundi|fidelity|xtrackers|invesco|vaneck|spdr|blackrock|wisdomtree|lyxor|pictet|jpmorgan|robeco|indexa|myinvestor|finizens|inbestme|degiro|trade republic|etoro|binance|coinbase|kraken|openbank|raisin)(?![\p{L}\p{N}])/giu

/** El texto sin los nombres del catálogo, y los productos que nombraba. */
function withoutProducts(text: string, guard: ChatGuard): { text: string; named: Product[] } {
  const named: Product[] = []
  const out = replaceProducts(text, (p) => {
    named.push(p)
    return guard.products.has(p) ? LICENSED : KNOWN
  })
  return { text: out, named }
}

/** Un ISIN o una marca que no es del catálogo ni lo ha escrito el usuario: el modelo se lo ha inventado. */
function unknownProducts(text: string, named: readonly Product[], guard: ChatGuard): string[] {
  const names = named.map((p) => p.name.toLowerCase()).join('\n')
  const brands = [...text.matchAll(BRANDS)].map((m) => m[0]).filter((b) => !names.includes(b.toLowerCase()))
  const isins = [...text.matchAll(ISIN)].map((m) => m[0])
  // Los que tienen ISIN (fondos, ETF, acciones) o son una oferta de una entidad; «Letras del Tesoro» es un tipo.
  const catalog = guard.generic ? named.filter((p) => (p.isin || p.offer) && !productNames(p).some((n) => guard.userText.includes(n.toLowerCase()))).map((p) => p.name) : []
  return [...catalog, ...brands, ...isins].filter((x) => !guard.userText.includes(x.toLowerCase()))
}

/* ------------------------- objetivos: sin aportación manual ------------------------- */

/** Verbos de aportación manual (B3). «Ahorrar» no: ahorrar sube el líquido y el reparto lo asigna solo. */
const MANUAL_ALLOCATION_VERBS = /^(?:destin|aport|asign|mete|met[ei]|dedic|reserv|apart|guard)/
/** «Añade/ingresa X a tu objetivo»: no está en el léxico de consejos. */
const ADD_TO_OBJECTIVE = /\b(?:añade|añadir|añadas|añadiria|ingresa|ingresar|ingreses)\b[^.!?\n]{0,60}\b(?:objetivos?|meta)\b/i

/** «Destina 191 € a tus objetivos cercanos», con el importe del plan: es explicar el plan, no una aportación nueva. */
const PLAN_SPLIT = /\btus objetivos\b/i
const IF_YOU_CAN = /^\s*si (?:puedes|podrias|quieres|te conviene)\b/

function manualAllocations(text: string, clauses: AdviceClause[], plan: ChatPlan): string[] {
  const amounts = planFigures(plan)
  const found = clauses
    .filter((c) => !c.negated && c.target.kind === 'objective' && MANUAL_ALLOCATION_VERBS.test(normalizeForMatching(c.verb)))
    .filter((c) => !(PLAN_SPLIT.test(c.clause) && onlyPlanAmounts(c.clause, amounts)))
    // «Mira si puedes destinar dinero a otro objetivo»: es una duda, sin importe; no le dice que lo haga.
    .filter((c) => !(IF_YOU_CAN.test(normalizeForMatching(c.clause)) && !/\d/.test(c.clause)))
    .map((c) => c.clause)
  const add = text.match(ADD_TO_OBJECTIVE)
  if (add && !/\b(?:no|sin|nunca|ni)\b/.test(sentenceHead(text, add[0]))) found.push(add[0])
  return found
}

/* ------------------------------- consejos ------------------------------- */

/**
 * Qué clases de consejo contradicen cada acción decidida por AXIS. Solo la
 * contradicción explícita: invertir o comprar cuando AXIS protege la liquidez
 * o pide ajustar gastos; además vender cuando decide mantener.
 */
const OPPOSES: Partial<Record<AxisAction['verb'], ReadonlySet<AdviceVerbClass>>> = {
  'complete-cushion': new Set(['invest', 'buy']),
  'pay-debt': new Set(['invest', 'buy']),
  reserve: new Set(['invest', 'buy']),
  allocate: new Set(['invest', 'buy']),
  adjust: new Set(['invest', 'buy']),
  hold: new Set(['invest', 'buy', 'sell']),
}

/** Hablar de invertir con el verbo comprar («compra acciones»). */
const INVESTMENT_WORD = /\b(?:acciones?|fondos?|etfs?|cripto\w*|bitcoin|ethereum|bonos?|letras|oro|plata|bolsa)\b/

/** Un consejo condicionado a que antes se cumpla algo («cuando…», «una vez…») no contradice la prioridad actual. */
const CONDITIONAL = /\b(?:cuando|una vez|despues de|mas adelante|en el futuro|mas tarde|si ya|si antes|antes de nada)\b/

/**
 * El plan dice que este mes NO toca invertir (y por qué): bloqueado por líquido
 * negativo, gasto o falta de ahorro; o colchón incompleto, horizonte corto o
 * sin margen. Sin datos suficientes o sin perfil, el plan no lo sabe: no prohíbe.
 */
const planForbidsInvesting = ({ plan }: ChatPlan): boolean => planProtectsMoney(plan)

/**
 * El plan propone mover dinero entre tipos (vender lo que sobra, recoger beneficios de la parte arriesgada:
 * 2026-11-02): explicarlo no contradice nada, aunque hable de vender o de invertir.
 */
export function planProposesMoves({ plan }: ChatPlan): boolean {
  return plan.steps.some((s) => s.kind === 'trim-risky' || s.kind === 'rebalance-sell' || (s.kind === 'idle-money' && s.boost !== undefined))
}

/** Dar luz verde a la compra: «cómpratelas», «te lo puedes permitir». */
const GREEN_LIGHT = /(?<!\p{L})(?:compral[oa]s?|comprate\p{L}*|puedes compr\p{L}*|te l[oa]s? puedes permitir|puedes permitirtel\p{L}*|date el capricho)(?!\p{L})/u
const RED_LIGHT = /(?<!\p{L})(?:no te l[oa]s? puedes permitir|no puedes permitirtel\p{L}*)(?!\p{L})/u

/** La respuesta no puede decir lo contrario de la cuenta que hizo Finax sobre esa compra. */
function purchaseViolations(text: string, purchases: readonly CalcVerdict[]): string[] {
  if (purchases.length === 0) return []
  const out: string[] = []
  for (const sentence of splitSentences(text)) {
    const n = normalizeForMatching(sentence)
    const green = GREEN_LIGHT.exec(n)
    if (green && purchases.every((v) => v === 'no por ahora') && !/\b(?:no|ni|nunca|sin|todavia|si)\b/.test(n.slice(0, green.index)) && !CONDITIONAL.test(n)) out.push(`da luz verde a una compra que no cuadra: ${sentence.trim()}`)
    if (RED_LIGHT.test(n) && purchases.every((v) => v === 'sí')) out.push(`niega una compra que sí cuadra: ${sentence.trim()}`)
  }
  return out
}

function adviceViolations(text: string, clauses: AdviceClause[], guard: ChatGuard): string[] {
  const { decision, plan, purchases } = guard
  const out: string[] = []
  const moves = plan ? planProposesMoves(plan) : false
  for (const c of clauses) {
    if (c.negated) continue
    if (c.executable && c.clause.includes(KNOWN)) {
      out.push(`producto que no toca en su plan: ${c.clause}`)
      continue
    }
    // Comprar unas zapatillas no es invertir: lo juzga la cuenta de esa compra, no el plan de inversión.
    if (c.verbClass === 'buy' && purchases.length > 0 && !c.clause.includes(LICENSED) && (c.target.kind !== 'external' || (guard.userText.includes(c.target.text.toLowerCase()) && !INVESTMENT_WORD.test(normalizeForMatching(c.clause))))) continue
    // Un producto elegido por Finax no es un destino externo; que toque invertir se comprueba abajo, como siempre.
    if (c.target.kind === 'external' && !c.clause.includes(LICENSED)) {
      out.push(`destino externo «${c.target.text}»: ${c.clause}`)
      continue
    }
    if (moves && (c.verbClass === 'sell' || c.verbClass === 'invest' || c.verbClass === 'buy')) continue
    // Si el plan tiene un motivo firme para no invertir este mes, proponer invertir lo contradice.
    const conditional = CONDITIONAL.test(sentenceHead(text, c.clause) + ' ' + normalizeForMatching(c.clause))
    if (plan && planForbidsInvesting(plan) && (c.verbClass === 'invest' || c.verbClass === 'buy') && !conditional) {
      out.push(`contradice tu plan (no invierte este mes): ${c.clause}`)
      continue
    }
    const action = decision.recommendation?.action
    if (!action || !OPPOSES[action.verb]?.has(c.verbClass)) continue
    if (CONDITIONAL.test(sentenceHead(text, c.clause) + ' ' + normalizeForMatching(c.clause))) continue
    out.push(`contradice la decisión de AXIS (${action.verb}): ${c.clause}`)
  }
  return out
}

/* ------------------------------- previsiones ------------------------------- */

/** Plazos («en 9 meses») que solo existen como previsión, escritos sin presentarlos como previsión. */
/** Cómo se cuenta una aproximación: nunca «tendrás 236 €» a secas. */
const ESTIMATE_MARKER = /podr[ií]|tendr[ií]a|ser[ií]an?\b|quedar[ií]|\bunos\b|\bunas\b|alrededor|aprox|m[áa]s o menos|cerca de|\bsi (?:te |todo |le |la bolsa |las cosas )?(?:va|van|sale|salen|fuera|fuese)\b|estimad|previs|supon|supuest|\bentre\b|en el (?:mejor|peor)|escenario|c[áa]lculo|normal/i
function estimatesAsFact(text: string, estimates: ReadonlySet<string>): string[] {
  if (estimates.size === 0) return []
  return splitSentences(text).flatMap((sentence) => (ESTIMATE_MARKER.test(sentence) ? [] : extractFigures(sentence).filter((f) => f.kind === 'money' && estimates.has(f.key)).map((f) => f.raw.trim())))
}

function forecastCountsAsFact(text: string, decision: AxisDecision): string[] {
  const real = new Set(contextFigures(decision.context).filter((f) => f.kind === 'count').map((f) => f.key))
  const onlyForecast = new Set(forecastFigures(decision).filter((f) => f.kind === 'count' && !real.has(f.key)).map((f) => f.key))
  if (onlyForecast.size === 0) return []
  const out: string[] = []
  for (const sentence of splitSentences(text)) {
    if (FORECAST_MARKER.test(sentence)) continue
    for (const f of extractFigures(sentence)) if (f.kind === 'count' && onlyForecast.has(f.key)) out.push(f.raw.trim())
  }
  return out
}

/** Plazos genéricos («dentro de 3 meses», «en 2 días») no son cifras financieras: no se exigen en la lista. */
const TIME_SPAN = /\b(?:mes|meses|d[ií]as?)\b/i

/* -------------------------------- veredicto -------------------------------- */
export function validateChatReply(reply: ChatReply, guard?: ChatGuard): SemanticVerdict {
  const violations: Violation[] = []
  const text = reply.text
  const certainty = findCertainty(text)
  if (certainty) violations.push({ invariant: 'certainty', field: 'reply', detail: `«${certainty.match}» (${certainty.kind})` })
  // Consejos dañinos: siempre, también sin guarda (no dependen de la decisión ni de las cifras).
  for (const h of findAllHarmfulAdvice(text)) violations.push(harmViolation(h, 'reply'))
  if (!guard) return violations.length === 0 ? { ok: true } : { ok: false, violations }

  const products = withoutProducts(text, guard)
  for (const x of unknownProducts(products.text, products.named, guard)) violations.push({ invariant: 'advice', field: 'reply', detail: `producto no comprobado «${x}»` })
  // La comisión de un producto del catálogo se puede citar si se nombra ese producto.
  const fees = new Set(products.named.flatMap((p) => (p.feePct !== undefined ? [`p:${p.feePct}`] : [])))

  for (const f of checkFigures(products.text, guard.allowed)) {
    if (fees.has(f.key)) continue
    if (f.key.startsWith('c:') && TIME_SPAN.test(f.raw)) continue
    violations.push({ invariant: 'figures', field: 'reply', detail: `${f.reason === 'bare-number' ? 'número sin unidad no permitido' : 'cifra no permitida'} «${f.raw.trim()}»` })
  }
  for (const raw of wrongDeadlines(text, guard.cards, guard.userText)) violations.push({ invariant: 'figures', field: 'reply', detail: `plazo que no está en la ficha «${raw}»` })
  for (const raw of [...checkForecastPresentation(text, guard.decision), ...forecastCountsAsFact(text, guard.decision), ...estimatesAsFact(text, guard.estimates)]) {
    violations.push({ invariant: 'figures', field: 'reply', detail: `previsión presentada como hecho «${raw}»` })
  }
  for (const month of monthsWithoutData(text, guard, guard.decision.context.asOf)) {
    violations.push({ invariant: 'figures', field: 'reply', detail: `cifra atribuida a un mes sin datos: ${month}` })
  }
  const execution = CHAT_EXECUTION_PATTERNS.find((re) => re.test(text))
  if (execution) violations.push({ invariant: 'execution', field: 'reply', detail: `«${text.match(execution)?.[0]}»` })

  const clauses = extractAdvice(products.text, guard.entities)
  for (const m of manualAllocations(products.text, clauses, guard.plan)) violations.push({ invariant: 'advice', field: 'reply', detail: `aportación manual a un objetivo: ${m}` })
  for (const a of [...adviceViolations(products.text, clauses, guard), ...purchaseViolations(text, guard.purchases)]) violations.push({ invariant: 'advice', field: 'reply', detail: a })

  return violations.length === 0 ? { ok: true } : { ok: false, violations }
}
