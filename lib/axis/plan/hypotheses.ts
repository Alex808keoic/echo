/**
 * «Qué podría pasar» (2026-12-23): cuatro hipótesis para el próximo año, con las señales de hoy a su favor, lo que
 * supondría cada una en TUS euros y qué haría. Puro y determinista, sin IA.
 *
 * - No son previsiones y no llevan probabilidad: nadie la sabe. `signal` solo dice si los datos vigentes van hoy en esa
 *   dirección; dos hipótesis contrarias pueden tener señales a la vez, y es información.
 * - Lo que mueve cada una (`EFFECT`) es un supuesto del orden de lo que ha pasado otras veces, igual para todos.
 * - La actualidad nunca cambia cuánto inviertes en bolsa. Solo dos cosas: con los tipos subiendo y la inflación alta,
 *   los bonos nuevos son de corto plazo (`risingRates`, `guide/picks.ts`), y dónde conviene tener lo que no inviertes.
 */
import { formatCents } from '../../money'
import type { ContextIndicator, MarketContext } from '../../market/types'
import { stepPicks } from '../guide/picks'
import type { AxisDecision } from '../types'
import { planInvestment, planRisk, type AllocationPlan } from './allocation'
import { heldBySleeve, type SleeveKey } from './mix'

export type HypothesisId = 'rates-up' | 'cooling' | 'keeps-rising' | 'crash'
export type HypothesisSignal = 'signs' | 'none' | 'always'

/** Inflación (IPC de España, %) a partir de la cual cuenta como alta: por encima del 2 % que busca el BCE. */
export const HIGH_INFLATION_PCT = 2.5
/** Subida de la bolsa en un mes que cuenta como señal, igual que en «Cómo van las inversiones». */
const EQUITY_SIGN_PCT = 4

type EffectKey = SleeveKey | 'short-bonds'
/** Cambio de valor en un año, en %. Supuestos: 2022 (tipos e inflación al alza) y las grandes caídas de la bolsa. */
const EFFECT: Record<HypothesisId, Record<EffectKey, number>> = {
  'rates-up': { 'global-equity': -12, bonds: -8, 'short-bonds': -1, risky: -20 },
  cooling: { 'global-equity': 10, bonds: 6, 'short-bonds': 3, risky: 15 },
  'keeps-rising': { 'global-equity': 18, bonds: 1, 'short-bonds': 2, risky: 25 },
  crash: { 'global-equity': -35, bonds: 3, 'short-bonds': 2, risky: -50 },
}

/** Caída de lo invertido que cabe esperar que lleves bien, en %. Criterio de Finax a partir de tus respuestas. */
export const TOLERANCE_PCT = { conservative: 15, balanced: 26, dynamic: 40 } as const

export interface Hypothesis {
  id: HypothesisId
  title: string
  what: string
  signal: HypothesisSignal
  /** Los datos de hoy que van en esa dirección (o que dan contexto). */
  evidence: string[]
  /** Cambio en un año de lo que tendrías invertido; `null` si no inviertes nada. */
  changeCents: number | null
  changePct: number | null
  actions: string[]
}

export interface HypothesesView {
  hypotheses: Hypothesis[]
  /** Lo que tendrías invertido: lo de hoy, lo que el plan propone de una vez y un año de aportaciones. */
  baseCents: number
  /** Si tu plan aguanta la peor de las cuatro. */
  verdict: { ok: boolean; title: string; text: string }
  /** Lo que la actualidad sí cambia hoy. */
  changes: Array<{ title: string; text: string }>
  /** Sin investigación de mercado vigente no hay señales. */
  hasData: boolean
}

const pct = (n: number, decimals = 2) => `${n.toLocaleString('es-ES', { maximumFractionDigits: decimals })} %`
const signed = (n: number, decimals = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-ES', { maximumFractionDigits: decimals })}`
const eur = (cents: number) => formatCents(Math.round(cents / 100) * 100)

type Market = Pick<MarketContext, 'keyIndicators' | 'assetIndicators'>
function fresh(market: Market | null | undefined, key: string): ContextIndicator | null {
  const i = [...(market?.keyIndicators ?? []), ...(market?.assetIndicators ?? [])].find((x) => x.key === key)
  return i && i.freshness === 'fresh' && typeof i.value === 'number' && Number.isFinite(i.value) ? i : null
}
const changeOf = (i: ContextIndicator | null) => (i && typeof i.changePct === 'number' && Number.isFinite(i.changePct) ? i.changePct : 0)

/** El BCE acaba de subir tipos y la inflación sigue alta, con datos vigentes. */
export function risingRates(market: Market | null | undefined): boolean {
  const ipc = fresh(market, 'ine-ipc')
  return changeOf(fresh(market, 'ecb-dfr')) > 0 && ipc !== null && (ipc.value as number) >= HIGH_INFLATION_PCT
}

/** Subida o bajada que haría falta para volver al punto de partida, en %. */
const recovery = (drop: number) => Math.round((100 / (100 - drop) - 1) * 100)

export function buildHypotheses(plan: AllocationPlan, decision: AxisDecision, market: Market | null | undefined): HypothesesView {
  const profile = decision.profile.fields
  const ctx = decision.context
  const invested = planInvestment(plan)
  const held = heldBySleeve(ctx.investments.positions)
  const long = profile.horizon === 'long'
  // Con importes pequeños todo va a un solo fondo mixto: ahí no se eligen los bonos y no hay nada que cambiar.
  const ownBonds = plan.steps.some((s) => stepPicks(s, plan).some((p) => p.sleeves.length === 1 && p.sleeves[0] === 'bonds'))
  const rising = plan.choice?.risingRates === true && ownBonds
  // Lo de hoy y lo que se pone de una vez vive el año entero; las aportaciones de cada mes, de media la mitad.
  const keys: SleeveKey[] = ['global-equity', 'bonds', 'risky']
  const centsIn = (mix: typeof invested.lumpMix, k: SleeveKey) => mix.reduce((t, p) => t + (p.key === k ? p.cents : 0), 0)
  const parts = keys.map((k) => ({ k, held: held[k], lump: centsIn(invested.lumpMix, k), year: centsIn(invested.monthlyMix, k) * 12 }))
  const baseCents = parts.reduce((t, p) => t + p.held + p.lump + p.year, 0)
  const changeIn = (id: HypothesisId) =>
    parts.reduce((t, p) => {
      const e = EFFECT[id]
      const newBonds = p.k === 'bonds' && (rising || !long) ? e['short-bonds'] : e[p.k]
      return t + (p.held * e[p.k] + (p.lump + p.year / 2) * newBonds) / 100
    }, 0)
  const invests = baseCents > 0
  const investsMonthly = invested.monthlyCents > 0
  const hasBonds = parts.some((p) => p.k === 'bonds' && p.held + p.lump + p.year > 0)
  const picksBonds = hasBonds && (ownBonds || held.bonds > 0 || plan.generic === true)
  const hasRisky = parts.some((p) => p.k === 'risky' && p.held + p.lump + p.year > 0)
  const soon = ctx.objectives.some((o) => !o.completed && o.targetDate !== undefined && o.targetDate !== null && Date.parse(o.targetDate) - Date.parse(ctx.asOf) < 3 * 365 * 86_400_000)

  const ecb = fresh(market, 'ecb-dfr')
  const ipc = fresh(market, 'ine-ipc')
  const hicp = fresh(market, 'ea-hicp')
  const equities = ['spx', 'ndq', 'ibex', 'stoxx50'].map((k) => fresh(market, k)).filter((i): i is ContextIndicator => i !== null && i.changePct !== null && (i.changeDays ?? 0) >= 20 && (i.changeDays ?? 0) <= 50)
  const move = (i: ContextIndicator) => `${i.label}: ${signed(changeOf(i), 1)} % en ${i.changeDays} días.`
  const level = (i: ContextIndicator, name: string) => `${name}: ${pct(i.value as number)}${changeOf(i) !== 0 ? ` (${signed(changeOf(i))} puntos frente al dato anterior)` : ''}.`
  const up = equities.filter((i) => changeOf(i) >= EQUITY_SIGN_PCT)
  const down = equities.filter((i) => changeOf(i) <= -EQUITY_SIGN_PCT)
  const easing = [ipc, hicp].filter((i): i is ContextIndicator => changeOf(i) < 0)

  const none = 'Todavía no inviertes, así que no te tocaría. Sigue con el primer paso de tu plan.'
  const keep = investsMonthly ? 'Sigue con tu aportación de cada mes, igual que ahora.' : 'No cambies lo que ya tienes invertido.'
  const make = (id: HypothesisId, title: string, what: string, signal: HypothesisSignal, evidence: string[], actions: string[]): Hypothesis => {
    const change = changeIn(id)
    return { id, title, what, signal, evidence, changeCents: invests ? Math.round(change / 100) * 100 : null, changePct: invests ? Math.round((change / baseCents) * 100) : null, actions: invests ? actions : [none] }
  }

  const risk = planRisk(profile)
  // Se mide sobre lo que vive la caída entera, para que las aportaciones de medio año no la suavicen.
  const exposed = parts.reduce((t, p) => t + p.held + p.lump + p.year, 0)
  const fullDrop = exposed > 0 ? -parts.reduce((t, p) => t + ((p.held + p.lump + p.year) * EFFECT.crash[p.k]) / 100, 0) / exposed * 100 : 0
  const tolerance = risk ? TOLERANCE_PCT[risk] : null
  const tooMuch = tolerance !== null && fullDrop > tolerance

  const hypotheses: Hypothesis[] = [
    make(
      'rates-up',
      'Los tipos siguen subiendo',
      'La inflación no baja lo bastante y el BCE sube más. Suelen caer a la vez la bolsa y los bonos largos.',
      risingRates(market) ? 'signs' : 'none',
      [...(ecb ? [level(ecb, 'Tipo del BCE')] : []), ...(ipc ? [level(ipc, 'Inflación en España')] : [])],
      [
        keep,
        ...(picksBonds ? ['En bonos, los de corto plazo sufren mucho menos que los largos.'] : []),
        ...((ctx.debts ?? []).length > 0 ? ['Si alguna deuda es a tipo variable, su cuota subiría: mírala en Deudas antes de invertir más.'] : []),
        'Compara cada pocos meses lo que paga tu ahorro seguro: con tipos altos, cambiar de cuenta se nota.',
      ],
    ),
    make(
      'cooling',
      'La inflación se calma y los tipos bajan',
      'Los precios se frenan y el dinero se abarata. Suele venir bien a la bolsa y a los bonos.',
      easing.length > 0 ? 'signs' : 'none',
      easing.map((i) => level(i, i.key === 'ine-ipc' ? 'Inflación en España' : 'Inflación en la zona euro')),
      [keep, 'Las cuentas y los depósitos pagarían menos: no dejes ahí dinero que no necesites en años.'],
    ),
    make(
      'keeps-rising',
      'La bolsa sigue subiendo',
      'Las empresas siguen ganando más y los inversores siguen confiando.',
      up.length > 0 ? 'signs' : 'none',
      up.map(move),
      [keep, 'No metas más de lo previsto porque suba: es cuando más cuesta parar.', ...(hasRisky ? ['Si la parte arriesgada crece demasiado, tu plan te dirá cuánto recoger.'] : [])],
    ),
    make(
      'crash',
      'Una caída fuerte de la bolsa',
      `Una crisis, un susto o que se desinflen las grandes tecnológicas. Con una caída del 35 %, la bolsa tendría que subir un ${recovery(35)} % para volver a donde estaba, y otras veces ha tardado años.`,
      'always',
      [...down.map(move), 'Pasa cada cierto tiempo y no avisa: ningún dato de hoy dice cuándo.'],
      [
        ...(tooMuch ? ['Prepárate antes de que pase: sigue los pasos de tu plan para reducir lo que más se mueve.'] : []),
        'Si pasa, no vendas por miedo: vender abajo convierte la caída en una pérdida de verdad.',
        ...(investsMonthly ? ['Sigue aportando: compras más barato con el mismo dinero.'] : []),
        ...(soon ? ['Lo que necesites en menos de tres años, en ahorro seguro ya, antes de que pase.'] : []),
      ],
    ),
  ]

  const crash = hypotheses[3]
  const verdict: HypothesesView['verdict'] =
    !invests
      ? { ok: true, title: 'Ahora mismo no te jugarías nada', text: 'Tu plan todavía no invierte. Cuando lo haga, aquí verás cuánto se movería tu dinero en cada caso.' }
      : tolerance === null
        ? { ok: false, title: 'Me falta saber cómo llevas el riesgo', text: 'Responde «Tu perfil» y te digo si aguantarías la peor de las cuatro.' }
        : tooMuch
          ? { ok: false, title: 'La peor te dolería más de lo que dijiste', text: `Una caída fuerte se llevaría un ${Math.round(fullDrop)} % de lo invertido, y por tus respuestas no pondría en juego más de un ${tolerance} %. Tienes demasiado en lo que más se mueve: no añadas más ahí y sigue los pasos de tu plan para volver a tu mezcla.` }
          : { ok: true, title: 'Tu plan aguanta las cuatro', text: `Lo peor sería una caída fuerte: lo invertido bajaría unos ${eur(Math.abs(crash.changeCents ?? 0))}, y recuperarlo podría llevar años. Encaja con cómo llevas el riesgo${long ? ' y tienes años para esperar' : ''}, así que no cambiaría cuánto inviertes por lo que pase este mes.` }

  const changes: HypothesesView['changes'] = []
  if (rising && long && ecb && ipc)
    changes.push({ title: 'Bonos nuevos: de corto plazo', text: `Con el BCE subiendo tipos (${pct(ecb.value as number)}) y la inflación en el ${pct(ipc.value as number)}, los bonos largos son los que más perderían si siguen subiendo. Lo que ya tengas, no hace falta venderlo.` })
  const sight = fresh(market, 'es-deposit-sight')
  const letras = fresh(market, 'es-letras-1y')
  const deposit = fresh(market, 'es-deposit-1y')
  const still = Math.max(0, ctx.wealth.liquidCents - invested.lumpCents)
  // Las Letras se compran de 1.000 € en 1.000 €.
  const best = [letras && still >= 100_000 && { name: 'las Letras del Tesoro a 1 año', value: letras.value as number }, deposit && { name: 'un depósito a 1 año', value: deposit.value as number }].filter((x) => x !== null && x !== false).sort((a, b) => b.value - a.value)[0]
  if (best && sight && best.value > (sight.value as number) && still >= 10_000)
    changes.push({
      title: 'Lo que no inviertes, que no esté parado',
      text: `Tus ${eur(still)} en una cuenta normal ganarían unos ${formatCents(Math.round((still * (sight.value as number)) / 100))} al año (${pct(sight.value as number)} de media); al ${pct(best.value)} de ${best.name}, unos ${formatCents(Math.round((still * best.value) / 100))}.${changeOf(ecb) > 0 ? ' Con los tipos subiendo, mejor a 3 o 6 meses que a un año: así renuevas antes si pagan más.' : ''} El colchón, en una cuenta remunerada de la que puedas sacarlo el mismo día.`,
    })

  return { hypotheses, baseCents, verdict, changes, hasData: [ecb, ipc, hicp, ...equities].some((i) => i !== null) }
}
