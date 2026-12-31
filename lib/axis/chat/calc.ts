/**
 * Las cuentas del chat (2026-12-24). SOLO en el dispositivo: usa tus movimientos completos, que nunca salen de él; al
 * servidor viaja el resultado, ya escrito en euros. Puro y determinista: Finax calcula y la IA lo cuenta.
 *
 *   detectCalc      «¿me compro unas zapatillas de 120 € o los invierto?» → la cuenta que toca, sin preguntar a la IA
 *   runCalc         la hace, con las mismas reglas que «¿Y si…?» y «Tu plan»
 *   calcLocalReply  la cuenta en palabras, para cuando no hay IA
 *
 * Si la frase es dudosa no se detecta nada: es mejor que la IA pregunte o la pida ella (`simular`).
 */
import { formatCents } from '../../money'
import { formatMonthYear } from '../../dates'
import { buildFinancialContext, monthKeyOf, type FinancialSnapshot } from '../context'
import { decide } from '../core/decision'
import { SCENARIO_ASSUMPTIONS, type GrowthAssumption } from '../guide/scenarios'
import { costOf } from '../guide/choose'
import { exposureOf, EXPOSURE_LABEL, relationOf } from '../guide/exposure'
import { productFacts, replaceProducts, shortName, type Product } from '../guide/picks'
import { buildAllocationPlan, planInvestment, type AllocationPlan } from '../plan/allocation'
import { describeStep, durationText } from '../plan/describe'
import type { EquityReturn } from '../plan/equity-return'
import type { InflationRef } from '../plan/inflation'
import { mixWeights, type SleeveKey } from '../plan/mix'
import { NET_FEE_PCT, projectInvestment } from '../plan/projection'
import { futureValue } from '../plan/returns'
import { simulate, type Scenario } from '../plan/simulate'
import { netOfTax, whoPaysTax } from '../plan/tax'
import { freeCents, roomText, spendingRoom, upcomingAdvice, upcomingExpenses } from '../plan/upcoming'
import type { AxisDecision, AxisMemory } from '../types'
import type { Movement } from '../../types'
import { hasOwnFigure, withUnits } from './said-figures'
import { looksLikeSecret } from './secrets'
import { categoryIn, categorySpend } from './spending'
import { CALC_TOOLS, runChatTool, sameRequest, TOOL_LIMITS, type CalcCase, type CalcVerdict, type ChatToolRequest, type ChatToolResult } from './tools'

export interface CalcDeps {
  snapshot: FinancialSnapshot
  memory?: AxisMemory
  asOf: string
  inflation: InflationRef
  equityReturn?: EquityReturn | null
  /** Sin productos exactos (quien no es el dueño): no compara. */
  generic?: boolean
}

/** Años de «si lo invirtieras» cuando no dices otro plazo. */
export const DEFAULT_INVEST_MONTHS = 120
const eur = (cents: number) => formatCents(cents)
/** Una previsión con céntimos parecería exacta: en euros enteros. */
const about = (cents: number) => formatCents(Math.round(cents / 100) * 100)
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/* -------------------------------- detectar -------------------------------- */

const AMOUNT = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s?(?:€|euros?\b)/g
/** «una bici de 600», «cuesta 300»: un número sin unidad solo vale como precio detrás de estas palabras. */
const PRICE = /(?<![\p{L}\d])(?:de|por|cuestan?|valen?|son|unos|unas|gastar(?:me)?|meter|meto|invertir|invierto|ahorrar|juntar|pillar(?:me)?)\s+(\d{1,3}(?:\.\d{3})+|\d{2,6})(?![\d.,]*\d|\s?(?:€|%|euros?|anos?|mes|meses|dias?|semanas?|horas?|veces|acciones|gb|pulgadas|kilos?|kg|km|cc|litros?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b)/gu

const BUY =
  /(?<!\p{L})(?:compro|comprar\p{L}*|pillar\p{L}*|pillo|gastar(?:me|los|las|lo|la)?|me gasto|permitir(?:me\p{L}*)?|me (?:lo|la|los|las) permito|me (?:llega|alcanza|da)|cuestan?|vale|valen|pagar(?:me|lo|la|los|las)?|capricho|renta comprar)(?!\p{L})/u
/** Lo cuenta, no lo pregunta. Se mira con tildes: «compré» no es «compre». */
const ALREADY = /(?<!\p{L})(?:(?:he|hemos|ha|hab[ií]a) (?:comprado|gastado|pagado|pillado|invertido)|compr[ée](?= )|gast[ée](?= )|pagu[ée](?= )|invert[íi](?= )|ayer|la semana pasada|el mes pasado)(?!\p{L})/iu
const INVEST = /(?<!\p{L})(?:invert\p{L}*|invier\p{L}*|en (?:la )?bolsa|fondo indexado|indexados?|en un (?:fondo|etf))(?!\p{L})/u
/** Lo que no se puede proyectar con un supuesto razonable (o ya lo explica la guía): no se simula. */
const NO_ESTIMATE = /(?<!\p{L})(?:bitcoin|btc|cripto\p{L}*|ethereum|ether|oro|plata|acciones|accion|forex|cfds?|futuros|opciones|apalancad\p{L}*)(?!\p{L})/u
const LOAN = /(?<!\p{L})(?:financiar\p{L}*|financio|a plazos|prestamo|credito|en cuotas|hipoteca)(?!\p{L})/u
const SAVE = /(?<!\p{L})(?:ahorr\p{L}*|juntar|junto|reunir|guardar|guardo|apartar|aparto)(?!\p{L})/u
const HOW_LONG = /(?<!\p{L})(?:cuanto (?:tiempo |tardo|tardaria|tardare|me falta|me queda)|cuanto voy a tardar|cuando (?:podre|tendre|tendria|llegare|llego|podria)|en cuanto tiempo)/u
const EARN = /(?<!\p{L})(?:me suben|me subieran|me subiesen|subida|gano|ganara|ganase|gane|ganar|cobro|cobrar|cobrara|cobrase|ingresar|ingreso|me dan|me dieran|me diesen|sueldo|paga)(?!\p{L})/u
const SPEND_MONTHLY = /(?<!\p{L})(?:gimnasio|gym|suscripcion\p{L}*|suscribo|suscribirme|netflix|spotify|disney|tarifa|cuota|seguro|academia|clases|apunt\p{L}*|contrat\p{L}*|pago|pagar|gastar|gasto|cuestan?|vale)(?!\p{L})/u
/** El importe que va detrás es lo que tiene o lo que quiere guardar, no un precio. */
const NOT_PRICE = /(?<!\p{L})(?:ahorr\p{L}*|objetivo|meta|tengo|me quedan?|me sobran?|gano|cobro|ingreso|me dan|sueldo|paga|colchon|llegar a|juntar|reunir|guardar|limite|presupuesto|tope|maximo)(?!\p{L})[^.?!]{0,24}$/u

/** El mensaje entero es un precio: «300», «unos 300 €», «cuesta 80». */
const JUST_PRICE = /^[^\p{L}\d?¿]*(?:(?:unos|unas|sobre|como|cuestan?|vale|valen|son|por|pues|creo que|mas o menos|aprox\p{L}*)\s+)*\d[\d.,]*\s?(?:€|euros?)?[^\p{L}\d?¿]*$/u
/** «¿Cuánto puedo gastar este mes?», «¿qué gastos me vienen?», «¿llego a fin de mes?» */
const COMING =
  /(?<!\p{L})(?:cuanto (?:mas )?(?:puedo|podria|debo|deberia|me queda para|queda para|tengo para) (?:\p{L}+ )?gastar(?:me)?|cuanto me queda (?:de|este) mes|(?:llego|llegare|voy a llegar) a fin de mes|proximos gastos|(?:que|cuales|algun\p{L}*) (?:son )?(?:los |mis )?gastos?.{0,20}(?:vienen?|vendran?|esperan?|proxim\p{L}*|se acercan?))(?!\p{L})/u
/** «¿Llego a lo de Japón?», «¿cuánto me falta para el coche?»: solo si además nombra uno de sus objetivos. */
const GOAL_ASK =
  /(?<!\p{L})(?:llego|llegare|llegaria|llegar|me llega|me da|a tiempo|cuanto (?:me |le )?(?:falta|queda)|cuanto (?:tardo|tardare|tardaria)|cuando (?:tendre|podre|acabo|acabare|termino|llego|llegare|completo)|voy bien|como (?:voy|va|llevo))(?!\p{L})/u
/** Palabras de un objetivo que no lo distinguen de otra cosa («fondo indexado» no es tu fondo de emergencia). */
const VAGUE = new Set(['fondo', 'para', 'ahorro', 'ahorros', 'ahorrar', 'dinero', 'objetivo', 'comprar', 'meta', 'nuevo', 'nueva'])

/** El objetivo que nombra un texto; `null` si ninguno o si podrían ser varios. */
function goalIn(text: string, names: readonly string[]): string | null {
  const said = new Set(fold(text).split(/[^\p{L}\d]+/u))
  const scored = names
    .map((name) => ({ name, hits: new Set(fold(name).split(/[^\p{L}\d]+/u).filter((w) => w.length >= 4 && !VAGUE.has(w) && said.has(w))).size }))
    .filter((g) => g.hits > 0)
    .sort((a, b) => b.hits - a.hits)
  return scored.length === 1 || (scored.length > 1 && scored[0].hits > scored[1].hits) ? scored[0].name : null
}

/** «¿Y si lo bajo a la mitad?», «si gasto 50 € menos en restaurantes»: recortar algo que ya gasta, no un gasto nuevo. */
const LESS = /(?<!\p{L})(?:baj(?:o|a|ar\p{L}*|ase|ara)|reduc\p{L}*|reduzc\p{L}*|recort\p{L}*|gast\p{L}* (?:\p{L}+ )?(?:la mitad|menos)|menos|mitad)(?!\p{L})/u
/** «Más o menos», «al menos»: no recortan nada. */
const NOT_LESS = /(?<!\p{L})(?:mas o menos|(?:al|por lo|ni mucho|a|echo de) menos|menos mal)(?!\p{L})/gu
/** Habla de lo que se acaba de decir: «lo», «eso», «ese gasto», o «gasto» sin decir en qué. */
const SAME_THING = /(?<!\p{L})(?:l[oa]s? (?:baj|redu|recort)\p{L}*|eso|ese|esos|gast\p{L}*|(?:bajar|reducir|recortar)l[oa]s?)(?!\p{L})/u
/** «Bajarlo a 100 €»: el importe es lo que quedaría, no lo que se quita. */
const DOWN_TO = /(?:(?<!\p{L})(?:a|hasta|a unos|menos de)\s*)$/u
/** «¿Me estoy pasando con las salidas?» */
const OVERSPENDING = /(?<!\p{L})(?:me (?:estoy |he |voy a |e )?pas(?:ando|ado|o|e)|demasiado|(?:gast\p{L}*|gastando) (?:mucho|de mas)|mucho en)(?!\p{L})/u

/** Dejar de pagar algo que ya paga. */
const CANCEL = /(?<!\p{L})(?:quit\p{L}*|cancel\p{L}*|doy de baja|dar de baja|darme de baja|me borro|borrarme|dejo de pagar)(?!\p{L})/u

const PER_MONTH = /^\s*(?:al|cada|por|\/|en el|todos los)?\s*(?:mes(?:es)?|mensual\p{L}*)(?!\p{L})/u
const PER_WEEK = /^\s*(?:a la|cada|por|\/|todas las)\s*semanas?(?!\p{L})|^\s*semanal\p{L}*/u
const PER_YEAR = /^\s*(?:al|cada|por|\/)\s*ano(?!\p{L})|^\s*anual\p{L}*/u

interface Said {
  cents: number
  /** Lo que hay justo antes, en la misma frase. */
  before: string
  monthly: boolean
}

function amountsOf(message: string): Said[] {
  const text = fold(withUnits(message))
  const read = (re: RegExp) =>
    [...text.matchAll(re)].map((m) => {
      const digits = m[1]
      const at = m.index + m[0].lastIndexOf(digits)
      const cents = Number(digits.replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
      const after = text.slice(m.index + m[0].length)
      const before = text.slice(0, at).split(/[.?!;\n]\s/).pop() ?? ''
      const week = PER_WEEK.test(after)
      const year = PER_YEAR.test(after)
      return { cents: week ? Math.round((cents * 52) / 12) : year ? Math.round(cents / 12) : cents, before, monthly: week || year || PER_MONTH.test(after) }
    })
  const explicit = read(AMOUNT)
  return (explicit.length > 0 ? explicit : read(PRICE)).filter((a) => a.cents > 0 && a.cents <= TOOL_LIMITS.MAX_AMOUNT_EUR * 100)
}

function monthsOf(message: string): number | undefined {
  const text = fold(message)
  const years = /(?<!\d)(\d{1,2})\s?anos?(?!\p{L})/u.exec(text)
  if (years) return Math.min(TOOL_LIMITS.MAX_MONTHS, Number(years[1]) * 12) || undefined
  const months = /(?<!\d)(\d{1,3})\s?(?:meses|plazos|cuotas)(?!\p{L})/u.exec(text)
  return months ? Math.min(TOOL_LIMITS.MAX_MONTHS, Number(months[1])) || undefined : undefined
}

const calc = (caso: CalcCase, cents: number, extra: Partial<ChatToolRequest> = {}): ChatToolRequest => ({ herramienta: 'simular', caso, importe: cents / 100, ...extra })

function caseOf(said: Said, text: string, months: number | undefined, message: string): ChatToolRequest | null {
  const { cents, before, monthly } = said
  const invest = INVEST.test(text) && !NO_ESTIMATE.test(text)
  if (LOAN.test(text)) {
    const rate = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/.exec(text)
    return !monthly && months !== undefined && rate ? calc('prestamo', cents, { meses: months, interes: Number(rate[1].replace(',', '.')) }) : null
  }
  if (monthly) {
    if (INVEST.test(text)) return invest ? calc('invertir_cada_mes', cents, months ? { meses: months } : {}) : null
    if (SAVE.test(before)) return calc('ahorrar_cada_mes', cents, months ? { meses: months } : {})
    if (CANCEL.test(text)) return calc('ahorrar_cada_mes', cents, { meses: 12 })
    if (EARN.test(before) && /(?<!\p{L})(?:si|cuando|y si)(?!\p{L})/u.test(text)) return calc('ingreso_mensual', cents)
    return SPEND_MONTHLY.test(text) && !EARN.test(before) ? calc('gasto_mensual', cents) : null
  }
  if (HOW_LONG.test(text)) return calc('ahorrar', cents)
  if (BUY.test(text) && !NO_ESTIMATE.test(text) && !NOT_PRICE.test(before) && !/(?<!\p{L})(?:fondos?|etfs?|letras|bonos?)(?!\p{L})/u.test(text)) return calc('compra', cents)
  if (invest && !NOT_PRICE.test(before) && /[?¿]|(?<!\p{L})(?:si|cuanto|que pasa)(?!\p{L})/u.test(fold(message))) return calc('invertir_una_vez', cents, months ? { meses: months } : {})
  return null
}

/** Los productos del catálogo que nombra un texto, sin repetir y en orden. */
function namedProducts(text: string): Product[] {
  const out: Product[] = []
  replaceProducts(text, (p) => {
    if (p.feePct !== undefined && !out.includes(p)) out.push(p)
    return ''
  })
  return out
}

/** Lo que hace falta para entender «¿y si lo bajo a la mitad?»: de qué se hablaba y cuánto gastas en eso. */
export interface DetectHints {
  lastReply?: string
  movements?: readonly Movement[]
  asOf?: string
}

/** Cuánto quiere recortar al mes y en qué; `null` si no queda claro. */
function cutOf(message: string, said: Said[], previousUserMessage: string | undefined, { lastReply, movements, asOf }: DetectHints): ChatToolRequest | null {
  const text = fold(message).replace(NOT_LESS, ' ')
  if (!LESS.test(text) || INVEST.test(text) || NO_ESTIMATE.test(text) || LOAN.test(text) || EARN.test(text) || /(?<!\p{L})compr\p{L}*/u.test(text)) return null
  const category = categoryIn(message) ?? (SAME_THING.test(text) ? (categoryIn(previousUserMessage ?? '') ?? categoryIn(lastReply ?? '')) : null)
  const normal = category && movements && asOf ? categorySpend(movements, category, asOf.slice(0, 7)).averageCents : null
  const percent = /(?<![\d.,])(\d{1,2})\s?%/.exec(text)
  let cents: number | null = null
  if (said.length === 1) cents = DOWN_TO.test(said[0].before) ? (normal !== null ? normal - said[0].cents : null) : said[0].cents
  else if (said.length === 0 && normal !== null) cents = /(?<!\p{L})mitad(?!\p{L})/u.test(text) ? normal / 2 : percent ? (normal * Number(percent[1])) / 100 : null
  if (cents === null || cents < 100 || (normal !== null && cents > normal)) return null
  // Sin categoría solo vale si lo pregunta: «si gasto 50 € menos al mes…».
  if (!category && !/[?¿]|(?<!\p{L})si(?!\p{L})/u.test(text)) return null
  return calc('gastar_menos', Math.round(cents), category ? { categoria: category } : {})
}

/** Dos cosas con su precio, sin decir «comprar»: «¿el móvil de 300 € o el de 800 €?». */
const EITHER = /(?<!\p{L})de (?:unos )?\d[\d.,]*\s?(?:€|euros?)?,? o (?:mejor )?(?:(?:el|la|los|las|un|una|uno|otro|otra)(?: \p{L}+){0,2} )?de (?:unos )?\d/u

/** La cuenta (o dos, si dudas entre dos precios) que pide el mensaje; vacío si no está claro. */
export function detectCalc(message: string, previousUserMessage?: string, generic = false, goals: readonly string[] = [], hints: DetectHints = {}): ChatToolRequest[] {
  const products = generic ? [] : namedProducts(message)
  if (products.length >= 2) return [{ herramienta: 'comparar_productos', texto: products.slice(0, 3).map(shortName).join('; ').slice(0, TOOL_LIMITS.MAX_PRODUCTS_CHARS) }]
  const said = amountsOf(message)
  const text = fold(message)
  if (said.length === 0 && hints.asOf && OVERSPENDING.test(text)) {
    const category = categoryIn(message)
    if (category) return [{ herramienta: 'gasto_por_categoria', mes: hints.asOf.slice(0, 7), categoria: category }]
  }
  if (products.length > 0 || ALREADY.test(message)) return []
  const cut = cutOf(message, said, previousUserMessage, hints)
  if (cut) return [cut]
  const months = monthsOf(message)
  if (said.length === 0 && COMING.test(text)) return [{ herramienta: 'lo_que_viene' }]
  if (said.length === 0 && GOAL_ASK.test(text)) {
    const goal = goalIn(message, goals)?.trim().slice(0, TOOL_LIMITS.MAX_SEARCH_CHARS).trim()
    // Un nombre que parece un secreto no sale del dispositivo (el servidor rechazaría la petición entera).
    return goal && !looksLikeSecret(goal) ? [{ herramienta: 'objetivo', texto: goal }] : []
  }
  // «¿Me compro una bici?» … «300 €»: la respuesta al precio que se le preguntó.
  if (JUST_PRICE.test(fold(withUnits(message)))) {
    const price = said[0] ?? amountsOf(`cuesta ${message}`)[0]
    if (!price || !previousUserMessage || ALREADY.test(previousUserMessage)) return []
    const asked = fold(previousUserMessage)
    return BUY.test(asked) && !NO_ESTIMATE.test(asked) && amountsOf(previousUserMessage).length === 0 ? [calc('compra', price.cents)] : []
  }
  const out: ChatToolRequest[] = []
  for (const s of said) {
    const request = caseOf(s, text, months, message)
    if (request && !out.some((o) => sameRequest(o, request))) out.push(request)
  }
  if (out.length === 0 && said.length === 2 && EITHER.test(fold(withUnits(message))) && !INVEST.test(text) && !NO_ESTIMATE.test(text) && !LOAN.test(text) && !said.some((s) => s.monthly || NOT_PRICE.test(s.before)))
    return said.map((s) => calc('compra', s.cents))
  // Más de dos importes es un reparto o una lista, no una duda entre dos cosas.
  return out.length <= 2 ? out : []
}

/* --------------------------------- calcular --------------------------------- */

const VERDICT: Record<'ok' | 'careful' | 'not-now', CalcVerdict> = { ok: 'sí', careful: 'con cuidado', 'not-now': 'no por ahora' }

interface Base {
  decision: AxisDecision
  plan: AllocationPlan
}
function baseOf(deps: CalcDeps): Base {
  const decision = decide({ context: buildFinancialContext(deps.snapshot, deps.asOf), ...(deps.memory ? { memory: deps.memory } : {}) })
  return { decision, plan: buildAllocationPlan(decision, { inflation: deps.inflation, ...(deps.equityReturn !== undefined ? { equityReturn: deps.equityReturn } : {}), ...(deps.generic ? { generic: true } : {}) }) }
}

const freeOf = ({ decision, plan }: Base): number => freeCents(plan, decision.context.wealth)

const comingFor = ({ plan }: Base, deps: CalcDeps) =>
  upcomingExpenses({ movements: deps.snapshot.movements, recurring: deps.snapshot.recurring, asOf: deps.asOf, giftsCovered: plan.steps.some((s) => s.kind === 'plan-gifts') })

/** Lo que ya se ve venir, para no gastar hoy lo que hará falta dentro de un mes. */
function comingLine(base: Base, deps: CalcDeps): Record<string, string> {
  const u = comingFor(base, deps)
  return u && u.items.length > 0 ? { ojo_con_lo_que_viene: `En los próximos 3 meses vienen unos ${eur(u.totalCents)} de gastos que no son de cada mes.` } : {}
}

function upcomingResult(deps: CalcDeps): Record<string, unknown> {
  const base = baseOf(deps)
  const room = spendingRoom({ movements: deps.snapshot.movements, recurring: deps.snapshot.recurring, asOf: deps.asOf, plan: base.plan })
  const u = comingFor(base, deps)
  const advice = u && upcomingAdvice(u, freeOf(base))
  return {
    este_mes: room ? roomText(room) : 'Hacen falta dos meses completos de movimientos para saber tu gasto normal.',
    ...(u && u.items.length > 0 ? { lo_que_viene: u.items.slice(0, 6).map((i) => i.text) } : {}),
    ...(advice ? { consejo: advice } : {}),
    ...(u?.hint ? { aviso: u.hint } : {}),
    ...(!u ? { aviso: 'No veo gastos especiales en los próximos 3 meses con lo que tienes apuntado.' } : {}),
  }
}

/** La mezcla que le tocaría a ese plazo con tu perfil: la del plan si ya inviertes. */
function weightsFor({ decision, plan }: Base, months: number): Record<SleeveKey, number> {
  const { monthlyMix, lumpMix } = planInvestment(plan)
  const mix = monthlyMix.length > 0 ? monthlyMix : lumpMix
  const total = mix.reduce((t, p) => t + p.pct, 0)
  if (months > 60 && total > 0) return { 'global-equity': 0, bonds: 0, risky: 0, ...Object.fromEntries(mix.map((p) => [p.key, (p.pct * 100) / total])) }
  return mixWeights(decision.profile.fields.riskAttitude ?? 'balanced', months > 60 ? 'long' : 'medium', false)
}

/** Quién paga los impuestos, si es menor: cambia lo que le queda de verdad. */
const taxPayer = ({ decision }: Base): Record<string, string> => {
  const who = whoPaysTax(decision.profile.fields)
  return who ? { quien_paga_los_impuestos: who } : {}
}

function invested(base: Base, deps: CalcDeps, amount: { lumpCents: number; monthlyCents: number }, months: number) {
  const p = projectInvestment({ ...amount, years: months / 12, weights: weightsFor(base, months), inflation: deps.inflation, equityReturn: deps.equityReturn })
  return {
    en: durationText(months),
    pondrias: eur(p.contributedCents),
    si_va_mal: about(p.badCents),
    normal: about(p.midCents),
    si_va_bien: about(p.goodCents),
    normal_limpio: `${about(p.netCents)} (quitando comisiones del ${String(NET_FEE_PCT).replace('.', ',')} % al año e impuestos)`,
    normal_en_euros_de_hoy: about(p.midTodayCents),
    ojo: months < 36 ? 'Con menos de 3 años no conviene la bolsa: puede tocar una caída justo antes de necesitarlo.' : 'Aproximación con supuestos generales, no una promesa: puede perder valor.',
  }
}

/** Qué va antes en tu plan: si hoy no invierte, el dinero que no gaste tampoco iría a bolsa. */
function planLine({ plan, decision }: Base): string {
  const { monthlyCents, lumpCents } = planInvestment(plan)
  if (monthlyCents > 0) return `Tu plan ya invierte ${eur(monthlyCents)} al mes.`
  if (lumpCents > 0) return `Tu plan propone invertir ${eur(lumpCents)} que no tienen destino.`
  if (decision.profile.fields.investCapCents === 0) return 'Tu plan no invierte porque me dijiste que por ahora prefieres no hacerlo.'
  const first = plan.steps[0]
  return first ? `Hoy tu plan no invierte: antes va «${describeStep(first, plan, decision.context.objectives).title}».` : 'Hoy tu plan no invierte.'
}

const monthlySavings = (plan: AllocationPlan) => Math.max(0, plan.monthly?.savingsCents ?? 0)

/** A tu colchón aún le falta: lo que ahorres estos meses iba a ser para él. */
const cushionGrowing = ({ plan, decision }: Base) => decision.context.wealth.liquidCents < (plan.cushion?.targetCents ?? 0)

function waitFor(base: Base, cents: number): Record<string, string> {
  const free = freeOf(base)
  const missing = cents - free
  const savings = monthlySavings(base.plan)
  if (missing <= 0) return { dinero_libre: `Te llega: tienes ${eur(free)} libres, que no son colchón ni están apartados para un objetivo.` }
  return {
    dinero_libre: free > 0 ? `Tienes ${eur(free)} libres, que no son colchón ni están apartados para un objetivo: te faltan ${eur(missing)}.` : 'No tienes dinero libre: todo lo que tienes es colchón o está apartado para tus objetivos.',
    ...(savings > 0 ? { esperando: `Los juntarías en ${durationText(Math.ceil(missing / savings))}, ahorrando ${eur(savings)} al mes como ahora${cushionGrowing(base) ? ', pero mientras tanto tu colchón no crecería' : ''}.` } : { esperando: 'Ahora no ahorras nada al mes, así que esperar no bastaría: antes hay que gastar menos.' }),
  }
}

function runScenario(base: Base, deps: CalcDeps, scenario: Scenario) {
  const r = simulate({ snapshot: deps.snapshot, ...(deps.memory ? { memory: deps.memory } : {}), asOf: deps.asOf, inflation: deps.inflation, equityReturn: deps.equityReturn, scenario })
  if (r.status !== 'ok') return { te_lo_puedes_permitir: 'no se sabe todavía', por_que: ['Hacen falta dos meses completos de movimientos para saber tu gasto habitual.'] }
  return {
    te_lo_puedes_permitir: VERDICT[r.verdict],
    por_que: r.checks.map((c) => `${c.ok ? 'Bien' : 'Ojo'}: ${c.text}`),
    ...(r.facts.length > 0 ? { cuentas: r.facts } : {}),
    dinero_ahora: eur(r.before.liquidCents),
    ...(r.after.liquidCents !== r.before.liquidCents ? { dinero_despues: eur(r.after.liquidCents) } : {}),
  }
}

/** Cuánto es comparado con lo que ahorras: en meses o, si no llega a uno, en porcentaje. */
function savingsShare(cents: number, savings: number): string {
  const months = Math.round(cents / savings)
  const share = cents < savings * 0.9 ? `el ${Math.max(1, Math.round((cents / savings) * 100))} % de lo que ahorras en un mes` : `${durationText(Math.max(1, months))} de lo que ahorras`
  return `${share} (${eur(savings)} al mes)`
}

/** Si no llega con lo libre, saldría del colchón o de un objetivo: no es un «sí» a secas, y se dice de dónde. */
function fromWhere(base: Base, cents: number, r: ReturnType<typeof runScenario>): ReturnType<typeof runScenario> {
  const from = takenFrom(base, cents)
  if (from === null) return r
  return {
    ...r,
    ...(r.te_lo_puedes_permitir === VERDICT.ok ? { te_lo_puedes_permitir: VERDICT.careful } : {}),
    // Sale de lo que iba a ser para ellos: aunque lleguen a tiempo, no llegan igual de pronto.
    por_que: [`Ojo: ${from}`, ...r.por_que.map((t) => t.replace('Tus objetivos con fecha seguirían llegando a tiempo.', 'Tus objetivos con fecha llegarían a tiempo, pero algo más tarde que ahora.'))],
  }
}

/** De dónde saldría un importe que no está libre. */
function takenFrom(base: Base, cents: number): string | null {
  const { liquidCents } = base.decision.context.wealth
  if (cents <= freeOf(base) || cents > liquidCents) return null
  return liquidCents - cents < (base.plan.cushion?.targetCents ?? 0) ? 'tendrías que tirar de tu colchón, y es para imprevistos.' : 'saldría de lo que tienes apartado para tus objetivos, y llegarías más tarde.'
}

/** Lo que cambia si cada mes te queda más: tu ahorro y cuándo llegarías a tus objetivos. */
function moreEachMonth(base: Base, deps: CalcDeps, scenario: Scenario): Record<string, unknown> {
  const r = simulate({ snapshot: deps.snapshot, ...(deps.memory ? { memory: deps.memory } : {}), asOf: deps.asOf, inflation: deps.inflation, equityReturn: deps.equityReturn, scenario })
  if (r.status !== 'ok') return { aviso: 'Hacen falta dos meses completos de movimientos para saber cuánto ahorras.' }
  const before = r.before.savingsCents ?? 0
  const after = r.after.savingsCents ?? 0
  const monthsTo = (cents: number, savings: number) => Math.ceil(cents / savings)
  const goals = base.decision.context.objectives
    .filter((o) => !o.completed && o.remainingCents > 0 && before > 0 && after > 0)
    .map((o) => ({ name: o.name.slice(0, TOOL_LIMITS.MAX_LABEL_CHARS), was: monthsTo((o.aheadRemainingCents ?? 0) + o.remainingCents, before), now: monthsTo((o.aheadRemainingCents ?? 0) + o.remainingCents, after) }))
    .filter((o) => o.now < o.was)
  return {
    ahorro: after <= 0 ? 'Aun así, no te quedaría ahorro al mes: gastas más de lo que ingresas.' : before <= 0 ? `Pasarías de no ahorrar nada a ahorrar ${eur(after)} al mes.` : `Tu ahorro subiría de ${eur(before)} a ${eur(after)} al mes.`,
    ...(goals.length > 0 ? { objetivos: goals.slice(0, 3).map((o) => `«${o.name}» lo tendrías en ${durationText(o.now)}, en vez de ${durationText(o.was)}.`) } : {}),
  }
}

function spendLess(request: ChatToolRequest, cents: number, base: Base, deps: CalcDeps): Record<string, unknown> {
  const spend = request.categoria ? categorySpend(deps.snapshot.movements, request.categoria, deps.asOf.slice(0, 7)) : null
  const normal = spend?.averageCents ?? null
  // No se puede recortar más de lo que se gasta.
  const cut = normal !== null && normal > 0 ? Math.min(cents, normal) : cents
  return {
    cuenta: `Gastar ${eur(cut)} menos al mes${request.categoria ? ` en ${request.categoria}` : ''}`,
    ...(normal !== null && normal > 0 ? { gasto_normal: `Lo normal son ${eur(normal)} al mes en ${request.categoria} (media de los últimos ${spend!.previous.length} meses) y este mes llevas ${eur(spend!.cents)}: te quedarías en ${eur(normal - cut)} al mes.` } : {}),
    ...moreEachMonth(base, deps, { kind: 'expense', monthlyCents: -cut }),
    al_ano: eur(cut * 12),
    tu_plan: planLine(base),
  }
}

function simulateCase(request: ChatToolRequest, deps: CalcDeps): Record<string, unknown> {
  const base = baseOf(deps)
  const cents = Math.round((request.importe ?? 0) * 100)
  const savings = monthlySavings(base.plan)
  switch (request.caso) {
    case 'compra':
      return {
        cuenta: `Comprar algo de ${eur(cents)}`,
        ...fromWhere(base, cents, runScenario(base, deps, { kind: 'purchase', cents })),
        ...(savings > 0 ? { equivale_a: savingsShare(cents, savings) } : {}),
        ...waitFor(base, cents),
        ...comingLine(base, deps),
        tu_plan: planLine(base),
        si_en_vez_de_comprarlo_lo_inviertes: invested(base, deps, { lumpCents: cents, monthlyCents: 0 }, DEFAULT_INVEST_MONTHS),
      }
    case 'gasto_mensual':
      return {
        cuenta: `Un gasto nuevo de ${eur(cents)} al mes`,
        ...runScenario(base, deps, { kind: 'expense', monthlyCents: cents }),
        al_ano: eur(cents * 12),
        si_en_vez_de_gastarlo_lo_inviertes: invested(base, deps, { lumpCents: 0, monthlyCents: cents }, DEFAULT_INVEST_MONTHS),
      }
    case 'gastar_menos':
      return spendLess(request, cents, base, deps)
    case 'ingreso_mensual':
      return { cuenta: `Ingresar ${eur(cents)} más al mes`, ...moreEachMonth(base, deps, { kind: 'income', monthlyDeltaCents: cents }), al_ano: eur(cents * 12), tu_plan: planLine(base) }
    case 'prestamo':
      return { cuenta: `Un préstamo de ${eur(cents)}`, ...runScenario(base, deps, { kind: 'loan', cents, months: request.meses ?? 12, aprPct: request.interes ?? 0 }), ...waitFor(base, cents) }
    case 'invertir_una_vez':
      return { cuenta: `Invertir ${eur(cents)} una vez`, ...(takenFrom(base, cents) ? { si_lo_haces_hoy: `Si lo haces hoy, ${takenFrom(base, cents)}` } : {}), ...invested(base, deps, { lumpCents: cents, monthlyCents: 0 }, request.meses ?? DEFAULT_INVEST_MONTHS), ...waitFor(base, cents), ...comingLine(base, deps), tu_plan: planLine(base), ...taxPayer(base) }
    case 'invertir_cada_mes':
      return {
        cuenta: `Invertir ${eur(cents)} cada mes`,
        ...invested(base, deps, { lumpCents: 0, monthlyCents: cents }, request.meses ?? DEFAULT_INVEST_MONTHS),
        ...(savings > 0 && cents > savings ? { cuidado: `Es más de lo que ahorras ahora (${eur(savings)} al mes).` } : {}),
        tu_plan: planLine(base),
        ...taxPayer(base),
      }
    case 'ahorrar': {
      const missing = cents - freeOf(base)
      return {
        cuenta: `Juntar ${eur(cents)}`,
        ...waitFor(base, cents),
        ...(missing > 0 ? { para_tenerlo_en_6_meses: `${eur(Math.ceil(missing / 6 / 100) * 100)} al mes`, para_tenerlo_en_12_meses: `${eur(Math.ceil(missing / 12 / 100) * 100)} al mes` } : {}),
      }
    }
    case 'ahorrar_cada_mes': {
      const months = request.meses ?? 12
      const rate = (SCENARIO_ASSUMPTIONS['cuenta-deposito'] as GrowthAssumption).mu
      const total = cents * months
      const net = netOfTax(futureValue(0, cents, rate, months / 12), total)
      return {
        cuenta: `Guardar ${eur(cents)} cada mes durante ${durationText(months)}`,
        juntarias: eur(total),
        en_una_cuenta_que_pague: `Con un ${rate} % al año, unos ${about(net.netCents)} limpios de impuestos.`,
        ...(savings > 0 && cents > savings ? { cuidado: `Es más de lo que ahorras ahora (${eur(savings)} al mes).` } : {}),
      }
    }
    default:
      throw new Error('cuenta desconocida')
  }
}

/** ¿Llega a un objetivo? En cascada: su ahorro cubre antes lo que va delante, como en Objetivos. */
function goalResult(request: ChatToolRequest, deps: CalcDeps): Record<string, unknown> {
  const base = baseOf(deps)
  const { objectives } = base.decision.context
  const wanted = fold(request.texto ?? '')
  const name = objectives.find((x) => fold(x.name).trim().startsWith(wanted))?.name ?? goalIn(wanted, objectives.map((x) => x.name))
  const o = objectives.find((x) => x.name === name)
  if (!o) return { aviso: objectives.length > 0 ? `No encuentro ese objetivo. Los tuyos son: ${objectives.slice(0, 5).map((x) => `«${x.name.slice(0, TOOL_LIMITS.MAX_LABEL_CHARS)}»`).join(', ')}.` : 'No tienes ningún objetivo creado.' }
  const what = { objetivo: o.name.slice(0, TOOL_LIMITS.MAX_LABEL_CHARS), meta: eur(o.targetCents) }
  if (o.completed) return { ...what, llega: 'sí', estado: o.status === 'achieved' ? 'Ya está conseguido.' : `Ya tienes apartado todo lo que hace falta: ${eur(o.currentCents)}.` }
  const ahead = o.aheadRemainingCents ?? 0
  const before = objectives.filter((x) => !x.completed && x.rank != null && o.rank != null && x.rank < o.rank && x.remainingCents > 0)
  const savings = monthlySavings(base.plan)
  const months = savings > 0 ? Math.ceil((ahead + o.remainingCents) / savings) : null
  const dated = o.targetDate !== undefined && o.monthsLeft !== undefined
  const late = dated && (o.monthsLeft! <= 0 || o.requiredMonthlyCents === undefined || o.requiredMonthlyCents > savings)
  return {
    ...what,
    ...(dated ? { llega: o.monthsLeft! <= 0 ? 'no: la fecha ya ha pasado' : late ? 'no, a este ritmo' : 'sí, a este ritmo' } : {}),
    ya_tienes: eur(o.currentCents),
    te_falta: eur(o.remainingCents),
    ...(ahead > 0 ? { antes_va: `Antes ${before.length === 1 ? `va «${before[0].name.slice(0, TOOL_LIMITS.MAX_LABEL_CHARS)}»` : 'van otros objetivos'}, y ahí faltan ${eur(ahead)}.` } : {}),
    cuando: months === null ? 'Ahora no ahorras nada al mes: a este ritmo no avanza.' : `Con todo tu ahorro (${eur(savings)} al mes), lo tendrías en ${durationText(months)}: ${formatMonthYear(monthKeyOf(deps.asOf, months))}.`,
    ...(dated ? { lo_quieres_para: formatMonthYear(o.targetDate!.slice(0, 7)) } : {}),
    ...(dated && o.requiredMonthlyCents !== undefined ? { necesitas: `${eur(o.requiredMonthlyCents)} al mes${ahead > 0 ? ', contando lo que va antes' : ''}` } : {}),
  }
}

const COMPARE_YEARS = 10
function compareProducts(request: ChatToolRequest, deps: CalcDeps): Record<string, unknown> {
  const products = deps.generic ? [] : namedProducts(request.texto ?? '').slice(0, 3)
  if (products.length < 2) return { aviso: deps.generic ? 'La comparación de productos concretos no está disponible.' : 'No reconozco dos fondos del catálogo de Finax en esos nombres: no puedo compararlos.' }
  const base = baseOf(deps)
  const choice = base.plan.choice
  const own = choice && (choice.equity.monthlyCents > 0 || choice.equity.lumpCents > 0)
  const amounts = own ? choice.equity : { monthlyCents: 10_000, lumpCents: 0 }
  const platform = choice?.platform && choice.platform !== 'undecided' ? choice.platform : 'myinvestor'
  const exposures = products.map((p) => exposureOf(p.name, p.isin))
  const pairs: string[] = []
  products.forEach((a, i) =>
    products.slice(i + 1).forEach((b, j) => {
      const relation = relationOf(exposures[i], exposures[i + 1 + j])
      if (relation === 'same') pairs.push(`${shortName(a)} y ${shortName(b)} llevan casi lo mismo (${EXPOSURE_LABEL[exposures[i]!]}): decide el coste.`)
      else if (relation) pairs.push(relation === 'first-contains' ? `${shortName(b)} ya va dentro de ${shortName(a)}, que está más repartido.` : `${shortName(a)} ya va dentro de ${shortName(b)}, que está más repartido.`)
      else pairs.push(`${shortName(a)} y ${shortName(b)} no llevan lo mismo: no se comparan solo por el coste.`)
    }),
  )
  return {
    comparacion: products.map((p) => {
      const cost = choice ? costOf({ product: p, about: '' }, platform, choice, amounts, COMPARE_YEARS) : null
      return {
        nombre: p.name,
        ficha: productFacts(p),
        ...(cost ? { coste_en_10_anos: about(cost.totalCents) } : {}),
        cambiar_sin_impuestos: p.kind === 'Fondo' ? 'sí (es un fondo: se traspasa)' : 'no (hay que vender)',
      }
    }),
    con: `${[amounts.monthlyCents > 0 ? `${eur(amounts.monthlyCents)} al mes` : '', amounts.lumpCents > 0 ? `${eur(amounts.lumpCents)} de una vez` : ''].filter(Boolean).join(' y ')}${own ? ', lo que pone tu plan' : ' de ejemplo'}, sin contar lo que crezca`,
    que_llevan: pairs,
  }
}

export const isCalcRequest = (r: ChatToolRequest): boolean => CALC_TOOLS.has(r.herramienta)

/** Hace la cuenta. `request` ya viene validada (`parseToolRequest`) o de `detectCalc`. */
export function runCalc(request: ChatToolRequest, deps: CalcDeps): ChatToolResult {
  const run = request.herramienta === 'comparar_productos' ? compareProducts : request.herramienta === 'objetivo' ? goalResult : request.herramienta === 'lo_que_viene' ? (_: ChatToolRequest, d: CalcDeps) => upcomingResult(d) : simulateCase
  return { consulta: request, resultado: run(request, deps) }
}

/** Lo que ha salido de `detectCalc`: casi siempre una cuenta; a veces, cómo va un gasto. */
export const runDetected = (request: ChatToolRequest, deps: CalcDeps): ChatToolResult => (isCalcRequest(request) ? runCalc(request, deps) : runChatTool(request, deps.snapshot.movements))

/** ¿Trae algo que explicar por sí solo? Las cuentas, y un gasto comparado con tu media. */
export const explains = ({ consulta, resultado }: ChatToolResult): boolean => isCalcRequest(consulta) || typeof resultado.comparado_con_tu_media === 'string'

/* --------------------------------- sin IA --------------------------------- */

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

function investLine(v: unknown): string {
  if (typeof v !== 'object' || v === null) return ''
  const r = v as Record<string, unknown>
  return `en ${text(r.en)} podrían ser unos ${text(r.normal)} (entre ${text(r.si_va_mal)} si va mal y ${text(r.si_va_bien)} si va bien); limpios, ${text(r.normal_limpio)}`
}

function goalLines(r: Record<string, unknown>): string[] {
  if (!r.objetivo) return [text(r.aviso)]
  if (r.estado) return [`«${text(r.objetivo)}», ${text(r.meta)}.`, text(r.estado)]
  return [
    `«${text(r.objetivo)}», ${text(r.meta)}${r.llega ? `. ¿Llegas a tiempo? ${text(r.llega).replace(/^./, (c) => c.toUpperCase())}` : ''}.`,
    `Tienes ${text(r.ya_tienes)} y te faltan ${text(r.te_falta)}. ${text(r.antes_va)}`.trim(),
    text(r.cuando),
    r.lo_quieres_para ? `Lo quieres para ${text(r.lo_quieres_para)}${r.necesitas ? `: necesitas ${text(r.necesitas)}` : ''}.` : '',
  ]
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [])

const spendingLine = (r: Record<string, unknown>): string =>
  [`En ${text(r.categoria)}, ${formatMonthYear(text(r.mes))}: ${text(r.gasto)}. Los meses anteriores, ${text(r.media_de_esos_meses)} de media:`, text(r.comparado_con_tu_media).replace(/^./, (c) => c.toLowerCase()), text(r.tendencia)].filter(Boolean).join(' ')

/** Lo que sostiene la respuesta, en dos o tres frases. */
function supportOf({ consulta, resultado: r }: ChatToolResult): string {
  if (consulta.herramienta === 'gasto_por_categoria') return spendingLine(r)
  if (consulta.caso === 'gastar_menos' || consulta.caso === 'ingreso_mensual') return [text(r.gasto_normal), text(r.ahorro), ...strings(r.objetivos), text(r.aviso)].filter(Boolean).join(' ')
  if (consulta.herramienta === 'objetivo') return goalLines(r).slice(1).filter(Boolean).join(' ')
  if (consulta.herramienta === 'lo_que_viene') return [text(r.este_mes), text(r.consejo)].filter(Boolean).join(' ')
  if (consulta.herramienta === 'comparar_productos') return strings(r.que_llevan).join(' ')
  if (consulta.caso === 'invertir_una_vez' || consulta.caso === 'invertir_cada_mes') return `Pondrías ${text(r.pondrias)} y ${investLine(r)}. ${text(r.ojo)}`
  if (consulta.caso === 'ahorrar_cada_mes') return `Juntarías ${text(r.juntarias)}. ${text(r.en_una_cuenta_que_pague)}`
  const reasons = strings(r.por_que)
  const against = reasons.filter((t) => t.startsWith('Ojo'))
  const why = (against.length > 0 ? against : reasons).slice(0, 3).map((t) => t.replace(/^(?:Ojo|Bien): /, '').replace(/^./, (c) => c.toUpperCase()))
  return [...strings(r.cuentas), ...why, ...(r.te_lo_puedes_permitir === 'sí' || strings(r.cuentas).length > 0 ? [] : [text(r.esperando)])].filter(Boolean).join(' ')
}

const phrases = (s: string): string[] => s.split(/(?<=[.!?])\s+(?=[\p{Lu}«¿])/u).filter(Boolean)

/**
 * La IA a veces contesta solo la conclusión («Podrías, pero con cuidado.») aunque tenga la cuenta delante (2026-12-24):
 * se añade el porqué, que ya lo ha calculado Finax. Si trae alguna cifra que no estuviera ya en la pregunta («el de
 * 800 € es más arriesgado» no cuenta) o es una pregunta, no se toca.
 */
export function withCalcSupport(reply: string, results: readonly ChatToolResult[], message = ''): string {
  const calcs = results.filter(explains)
  if (calcs.length === 0 || hasOwnFigure(reply, message) || reply.trimEnd().endsWith('?')) return reply
  const label = (c: ChatToolResult) => (calcs.length > 1 && c.resultado.cuenta ? `${text(c.resultado.cuenta)}: ` : '')
  const parts = calcs.map((c) => ({ c, why: phrases(supportOf(c)) })).filter(({ why }) => why.length > 0)
  // Al comparar dos compras, lo que vale para las dos se dice una vez.
  const shared = parts.length > 1 ? parts[0].why.filter((s) => parts.every(({ why }) => why.includes(s))) : []
  const own = parts.map(({ c, why }) => ({ c, why: why.filter((s) => !shared.includes(s)) })).filter(({ why }) => why.length > 0)
  const support = [...(shared.length > 0 ? [`En ${parts.length === 2 ? 'los dos casos' : 'todos los casos'}, ${shared.join(' ').replace(/^\p{Lu}/u, (c) => c.toLowerCase())}`] : []), ...own.map(({ c, why }) => `${label(c)}${why.join(' ')}`)]
  return support.length > 0 ? `${reply.trimEnd()}\n\n${support.join('\n\n')}` : reply
}

function oneLocal({ consulta, resultado: r }: ChatToolResult): string[] {
  if (consulta.herramienta === 'comparar_productos') {
    if (!Array.isArray(r.comparacion)) return [text(r.aviso)]
    return [
      ...(r.comparacion as Array<Record<string, string>>).map((c) => `- ${c.nombre} (${c.ficha})${c.coste_en_10_anos ? `: unos ${c.coste_en_10_anos} de coste en 10 años` : ''}. Cambiar sin impuestos: ${c.cambiar_sin_impuestos}.`),
      ...(Array.isArray(r.que_llevan) ? (r.que_llevan as string[]) : []),
      `Calculado con ${text(r.con)}.`,
    ]
  }
  if (consulta.herramienta === 'objetivo') return goalLines(r)
  if (consulta.herramienta === 'gasto_por_categoria') return [spendingLine(r)]
  if (consulta.herramienta === 'lo_que_viene') return [text(r.este_mes), ...(Array.isArray(r.lo_que_viene) ? (r.lo_que_viene as string[]).map((t) => `- ${t}`) : []), text(r.consejo), text(r.aviso)]
  const lines = [`${text(r.cuenta)}:`]
  if (r.te_lo_puedes_permitir) lines.push(`¿Te lo puedes permitir? ${text(r.te_lo_puedes_permitir).replace(/^./, (c) => c.toUpperCase())}.`)
  for (const k of ['por_que', 'cuentas']) if (Array.isArray(r[k])) lines.push(...(r[k] as string[]).map((t) => `- ${t}`))
  if (consulta.caso === 'invertir_una_vez' || consulta.caso === 'invertir_cada_mes') lines.push(`Pondrías ${text(r.pondrias)} y ${investLine(r)}. ${text(r.ojo)}`)
  if (r.equivale_a) lines.push(`Es más o menos ${text(r.equivale_a)}.`)
  for (const k of ['gasto_normal', 'ahorro']) if (r[k]) lines.push(text(r[k]))
  lines.push(...strings(r.objetivos))
  for (const k of ['si_lo_haces_hoy', 'dinero_libre', 'esperando', 'cuidado', 'ojo_con_lo_que_viene']) if (r[k]) lines.push(text(r[k]))
  if (r.al_ano) lines.push(`Al año son ${text(r.al_ano)}.`)
  if (r.juntarias) lines.push(`Juntarías ${text(r.juntarias)}. ${text(r.en_una_cuenta_que_pague)}`)
  if (r.para_tenerlo_en_6_meses) lines.push(`Para tenerlo en 6 meses, ${text(r.para_tenerlo_en_6_meses)}; en 12, ${text(r.para_tenerlo_en_12_meses)}.`)
  const instead = r.si_en_vez_de_comprarlo_lo_inviertes ?? r.si_en_vez_de_gastarlo_lo_inviertes
  if (instead) lines.push(`Si lo invirtieras, ${investLine(instead)}. ${text((instead as Record<string, unknown>).ojo)}`)
  if (r.tu_plan) lines.push(text(r.tu_plan))
  if (r.quien_paga_los_impuestos) lines.push(text(r.quien_paga_los_impuestos))
  return lines
}

/** Las cuentas en palabras, tal cual, cuando no hay IA que las explique. */
export const calcLocalReply = (results: readonly ChatToolResult[]): string => results.map((r) => oneLocal(r).filter(Boolean).join('\n')).join('\n\n')
