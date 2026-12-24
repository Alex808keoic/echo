/**
 * «Tu plan a 10 años»: qué hacer con tu dinero en cada etapa de los próximos diez años. Es el plan de siempre
 * (`buildAllocationPlan`) repetido mes a mes durante 120 meses, cambiando ingresos y gastos en cada etapa
 * (`decade-stages.ts`), con sus mismas reglas y en el mismo orden:
 *
 *   deudas caras (tras 1 mes de colchón) → colchón → lo que se gastará pronto → invertir el % de tu perfil → ahorro seguro
 *
 * Dos cosas que un plan de un mes no puede ver:
 *   - Lo que hará falta al empezar una etapa (fianza, un colchón mayor) se aparta a ahorro seguro desde
 *     `TO_SAFE_MONTHS` meses antes. Si el ahorro no llega, sale poco a poco de lo invertido, nunca de golpe.
 *   - Si en una etapa gastas más de lo que ingresas, también se aparta antes; sale primero del ahorro seguro, luego
 *     de lo invertido y el colchón al final. Lo que falte se cuenta como deuda y se devuelve antes que nada.
 *
 * Todo en EUROS DE HOY: los sueldos y gastos se dejan quietos y a la rentabilidad se le resta la inflación (el
 * objetivo del BCE, 2 %: la de este mes no sirve para diez años) y una comisión baja. «Si va mal / bien» son los
 * percentiles 10 y 90 de `PATHS` recorridos simulados con semilla fija: el mismo dato da siempre el mismo resultado.
 * Sin impuestos. Pura y determinista; no usa la IA. Del mercado, solo una previsión más
 * prudente si la bolsa está cara (`equity-return.ts`).
 */
import type { ChoiceContext } from '../guide/choose'
import { SCENARIO_ASSUMPTIONS, type GrowthAssumption, type ScenarioResult } from '../guide/scenarios'
import type { AxisDecision } from '../types'
import { DEBT_CHEAP_PCT, DEBT_EXPENSIVE_PCT } from '../../finance/debts'
import { LONG_GOAL_MONTHS, TO_SAFE_MONTHS } from '../../finance/objectives'
import {
  cushionMonthsFor, CUSHION_MONTHS, DEBT_STARTER_CUSHION_MONTHS, investableGoal, isCushionObjective, LONG_TERM_PCT, LONG_TERM_PCT_NO_OBJECTIVES,
  monthsUntil, planInvestment, planRisk, SHORT_TERM_MONTHS, type AllocationPlan,
} from './allocation'
import { cautious } from './equity-return'
import { INFLATION_ASSUMPTION_PCT } from './inflation'
import { expectedMixReturnPct, mixWeights, type SleeveKey } from './mix'
import { LOW_FEE_PCT } from './returns'
import { addMonths, DECADE_MONTHS, defaultStages, futureStages, monthDiff, type DecadeSettings, type DecadeStage, type StageKind } from './decade-stages'

export const PATHS = 400
/** Si con el ahorro de la etapa nueva el colchón mayor se llena en estos meses, no hace falta prepararlo antes. */
const CUSHION_CATCH_UP_MONTHS = 12

export type DecadeBlocker = 'no-data' | 'fix-first' | 'no-profile'

/** Lo que se hace con el dinero un mes (o de media, en un tramo). */
export interface MonthFlow {
  debtCents: number
  cushionCents: number
  /** A ahorro seguro, para algo con fecha (objetivos, fianza, colchón mayor). */
  reserveCents: number
  investCents: number
  /** El resto, a ahorro seguro sin fecha. */
  safeCents: number
  /** Sacado de lo ahorrado porque gastas más de lo que ingresas. */
  withdrawnCents: number
  /** Pasado de lo invertido a ahorro seguro. */
  soldCents: number
}
const FLOW_KEYS = ['debtCents', 'cushionCents', 'reserveCents', 'investCents', 'safeCents', 'withdrawnCents', 'soldCents'] as const

export interface DecadeSegment extends MonthFlow {
  from: string
  months: number
}

export interface DecadePhase {
  id: string
  kind: 'now' | StageKind
  label: string
  from: string
  /** Último mes, incluido. */
  to: string
  months: number
  ageFrom: number | null
  incomeCents: number
  spendingCents: number
  upfrontCents: number
  cushionTargetCents: number
  /** Tramos con el mismo reparto, en orden. */
  segments: DecadeSegment[]
  /** De media al mes en toda la etapa. */
  average: MonthFlow
  /** Mezcla al final de la etapa (`null`: con tu plazo no se invierte). */
  weights: Record<SleeveKey, number> | null
  longHorizon: boolean
  /** Lo que faltaba al empezar para pagar el gasto de entrada y tener el colchón que hacía falta preparar. */
  missingCents: number
  /** Dinero que ya tienes y toca invertir al principio (solo en la primera), repartido en `spreadMonths`. */
  lump: { cents: number; spreadMonths: number } | null
  /** Objetivos cuya fecha cae en esta etapa: ese dinero se gasta. */
  goals: Array<{ name: string; at: string; cents: number }>
  /** Patrimonio al acabar la etapa, en euros de hoy. */
  end: ScenarioResult
  investedEndCents: number
}

export interface DecadeYear {
  from: string
  to: string
  age: number | null
  investCents: number
  safeCents: number
  outCents: number
  endCents: number
}

export interface DecadePlan {
  status: 'ready'
  phases: DecadePhase[]
  years: DecadeYear[]
  /** Mes a mes, de 0 a 120. */
  series: ScenarioResult[]
  startCents: number
  endCents: number
  investedEndCents: number
  /** Primer mes en que te quedarías sin dinero, si pasa en el caso normal. */
  runsOutAt: string | null
  /** Objetivos con fecha que no llegan enteros. */
  goalsShort: Array<{ name: string; missingCents: number }>
  assumedStages: boolean
  /** Tus datos para elegir el producto de cada etapa. */
  choice?: ChoiceContext
  hasDebts: boolean
  /** Con tu plazo de menos de 2 años no se invierte hasta esta fecha. */
  waitUntil: string | null
}
export type DecadeResult = DecadePlan | { status: 'blocked'; blocker: DecadeBlocker }

const growth = (key: string) => SCENARIO_ASSUMPTIONS[key] as GrowthAssumption
const EQUITY = growth('fondo-indexado')
const BONDS = growth('fondo-renta-fija')
const RISKY = growth('acciones')
const INFLATION_LOG = Math.log(1 + INFLATION_ASSUMPTION_PCT / 100) / 12
const drift = (a: GrowthAssumption, fee = LOW_FEE_PCT) => Math.log(1 + (a.mu - fee) / 100) / 12 - INFLATION_LOG
const vol = (a: GrowthAssumption) => a.sigma / 100 / Math.sqrt(12)
const SAFE_GROWTH = Math.exp(drift(growth('cuenta-deposito'), 0))
const OTHER_GROWTH = Math.exp(-INFLATION_LOG)

/** Generador con semilla (mulberry32) y normales por Box-Muller. */
function normals(seed: number): () => number {
  let a = seed
  const uniform = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // Cada sorteo da dos valores: se guarda el segundo.
  let spare: number | null = null
  return () => {
    if (spare !== null) {
      const v = spare
      spare = null
      return v
    }
    const r = Math.sqrt(-2 * Math.log(1 - uniform()))
    const angle = 2 * Math.PI * uniform()
    spare = r * Math.sin(angle)
    return r * Math.cos(angle)
  }
}

interface Obligation {
  /** Mes (desde hoy) en que hace falta. */
  at: number
  cents: number
  /** Desde cuándo se aparta. */
  opens: number
  kind: 'goal' | 'upfront' | 'cushion' | 'deficit'
  /** Si el ahorro no llega, puede salir de lo invertido. */
  sellable: boolean
  name: string
}

interface Period {
  start: number
  incomeCents: number
  spendingCents: number
  cushionCents: number
}

interface Model {
  periods: Period[]
  obligations: Obligation[]
  start: { cushion: number; reserve: number; safe: number; lump: number; equity: number; bonds: number; risky: number; other: number }
  spreadMonths: number
  debts: Array<{ balance: number; aprPct: number; payment: number; expensive: boolean }>
  debtLumpCents: number
  farGoals: Array<{ monthlyCents: number; until: number }>
  undatedGoalsCents: number
  pct: { withGoals: number; without: number }
  weightsAt: (t: number) => Record<SleeveKey, number> | null
  /** Lo máximo que dijiste que puedes invertir al mes, hasta que cambie tu vida (la siguiente etapa). */
  cap: { cents: number; until: number }
  /** Crecimiento mensual de cada parte, en euros de hoy. */
  drift: { equity: number; bonds: number; risky: number }
}

interface Run {
  totals: number[]
  invested: number[]
  flows: MonthFlow[]
  missing: Map<Obligation, number>
  brokeAt: number | null
}

/** Vencimientos ordenados con la suma de lo que hace falta hasta cada uno. */
type Due = Array<{ at: number; sum: number }>
/** Lo que no depende del recorrido: se calcula una vez para los `PATHS` recorridos. */
interface MonthRules {
  period: Period
  weights: Record<SleeveKey, number> | null
  rebalance: boolean
  due: Obligation[]
  open: Due
  openSellable: Due
  openGoals: Due
  fixedCents: number
  farMonthlyCents: number
}

function rulesOf(model: Model): MonthRules[] {
  const dues = (list: Obligation[]): Due => {
    let sum = 0
    return list.map((o) => ({ at: o.at, sum: (sum += o.cents) }))
  }
  return Array.from({ length: DECADE_MONTHS }, (_, t) => {
    const weights = model.weightsAt(t)
    const open = model.obligations.filter((o) => o.at > t && o.opens <= t).sort((a, b) => a.at - b.at)
    return {
      period: model.periods.findLast((p) => p.start <= t)!,
      weights,
      rebalance: weights !== null && (t % 12 === 11 || model.weightsAt(t - 1)?.bonds !== weights.bonds),
      due: model.obligations.filter((o) => o.at === t),
      open: dues(open),
      openSellable: dues(open.filter((o) => o.sellable)),
      openGoals: dues(open.filter((o) => o.kind === 'goal')),
      fixedCents: open.filter((o) => !o.sellable).reduce((s, o) => s + o.cents, 0),
      farMonthlyCents: model.farGoals.reduce((s, g) => s + (t < g.until ? g.monthlyCents : 0), 0),
    }
  })
}

/** Lo que hay que apartar este mes: lo que exige el vencimiento más apretado, contando los anteriores. */
function paceCents(due: Due, have: number, t: number): number {
  let max = 0
  for (const o of due) max = Math.max(max, (o.sum - have) / (o.at - t))
  return max
}

const VOL = { equity: vol(EQUITY), bonds: vol(BONDS), risky: vol(RISKY) }

function simulateDecade(model: Model, rules: readonly MonthRules[], shock: () => number): Run {
  let { cushion, reserve, safe, lump, equity, bonds, risky, other } = model.start
  const lumpPerMonth = model.spreadMonths > 0 ? lump / model.spreadMonths : 0
  const debts = model.debts.map((d) => ({ ...d }))
  let undated = model.undatedGoalsCents
  let brokeAt: number | null = null
  /** Lo que ha faltado para vivir: alguien te lo ha tenido que dejar. */
  let owed = 0
  const missing = new Map<Obligation, number>()
  const flows: MonthFlow[] = []
  const wealth = () => cushion + reserve + safe + lump + equity + bonds + risky + other - owed - debts.reduce((t, d) => t + d.balance, 0)
  const totals = [wealth()]
  const invested = [equity + bonds + risky]

  /** Vende de lo invertido, en proporción; lo arriesgado, lo último. Devuelve lo conseguido. */
  const sell = (cents: number): number => {
    const main = equity + bonds
    const fromMain = Math.min(cents, main)
    if (main > 0) {
      const keep = 1 - fromMain / main
      equity *= keep
      bonds *= keep
    }
    const fromRisky = Math.min(cents - fromMain, risky)
    risky -= fromRisky
    return fromMain + fromRisky
  }
  const takeSafe = (cents: number): number => {
    const a = Math.min(cents, safe)
    safe -= a
    const b = Math.min(cents - a, lump)
    lump -= b
    return a + b
  }

  for (let t = 0; t < DECADE_MONTHS; t++) {
    const flow: MonthFlow = { debtCents: 0, cushionCents: 0, reserveCents: 0, investCents: 0, safeCents: 0, withdrawnCents: 0, soldCents: 0 }
    const rule = rules[t]
    const { period, weights } = rule

    // 1. Un mes de rentabilidad.
    equity *= Math.exp(model.drift.equity + VOL.equity * shock())
    bonds *= Math.exp(model.drift.bonds + VOL.bonds * shock())
    risky *= Math.exp(model.drift.risky + VOL.risky * shock())
    other *= OTHER_GROWTH
    cushion *= SAFE_GROWTH
    reserve *= SAFE_GROWTH
    safe *= SAFE_GROWTH
    for (const d of debts) {
      d.balance = Math.max(0, d.balance * (1 + d.aprPct / 1200) * OTHER_GROWTH - d.payment)
    }

    // 2. Lo que vence este mes.
    for (const o of rule.due) {
      let got = Math.min(reserve, o.cents)
      reserve -= got
      got += takeSafe(o.cents - got)
      if (o.sellable && got < o.cents) got += sell(o.cents - got)
      if (o.kind === 'cushion') cushion += got
      // Lo que faltará este mes: pasa a estar disponible y se gasta justo después.
      if (o.kind === 'deficit') safe += got
      else if (o.cents - got > 100) missing.set(o, o.cents - got)
    }

    // 3. Lo que tienes para invertir de una vez, repartido en meses.
    const invest = (cents: number) => {
      if (!weights || cents <= 0) return
      equity += (cents * weights['global-equity']) / 100
      bonds += (cents * weights.bonds) / 100
    }
    if (lump > 0 && weights) {
      const part = Math.min(lump, lumpPerMonth)
      lump -= part
      invest(part)
    }

    // 4. Lo del mes.
    let left = period.incomeCents - period.spendingCents
    if (t === 0 && model.debtLumpCents > 0) {
      let pay = takeSafe(model.debtLumpCents)
      for (const d of debts) {
        if (!d.expensive) continue
        const part = Math.min(pay, d.balance)
        d.balance -= part
        pay -= part
      }
      safe += pay
    }
    if (left < 0) {
      let need = -left
      flow.withdrawnCents = need
      need -= takeSafe(need)
      if (need > 0) need -= sell(need)
      const fromCushion = Math.min(need, cushion)
      cushion -= fromCushion
      need -= fromCushion
      const fromReserve = Math.min(need, reserve)
      reserve -= fromReserve
      need -= fromReserve
      if (need > 100 && brokeAt === null) brokeAt = t
      owed += need
      left = 0
    }
    const repaid = Math.min(left, owed)
    owed -= repaid
    left -= repaid
    flow.debtCents = repaid
    const expensive = debts.filter((d) => d.expensive && d.balance > 0)
    const cushionGoal = expensive.length > 0 ? Math.min(period.cushionCents, period.spendingCents * DEBT_STARTER_CUSHION_MONTHS) : period.cushionCents
    const toCushion = Math.min(left, Math.max(0, cushionGoal - cushion))
    cushion += toCushion
    left -= toCushion
    flow.cushionCents = toCushion
    for (const d of expensive) {
      const pay = Math.min(left, d.balance)
      d.balance -= pay
      left -= pay
      flow.debtCents += pay
    }
    if (expensive.length === 0 || left > 0) {
      // Lo que se gastará pronto. Si el ahorro no llega, lo que permite vender sale de lo ya ahorrado.
      const goalsNeed = paceCents(rule.openGoals, reserve, t)
      const saved = Math.min(left, paceCents(rule.open, reserve, t))
      const mustSell = Math.max(0, paceCents(rule.openSellable, Math.max(0, reserve - rule.fixedCents), t) - saved)
      const fromSafe = takeSafe(mustSell)
      const sold = sell(mustSell - fromSafe)
      reserve += saved + fromSafe + sold
      left -= saved
      flow.reserveCents = saved
      flow.soldCents = sold

      // Invertir, con los porcentajes de tu plan.
      const far = weights ? Math.min(left, rule.farMonthlyCents) : 0
      // Un objetivo que ya tiene su dinero apartado no está pendiente (como en «Tu plan»).
      const goalsPending = undated > 0 || goalsNeed >= 1 || rule.farMonthlyCents > 0
      const long = weights ? ((left - far) * (goalsPending ? model.pct.withGoals : model.pct.without)) / 100 : 0
      const toInvest = t < model.cap.until ? Math.min(far + long, model.cap.cents) : far + long
      invest(toInvest)
      flow.investCents = toInvest
      left -= toInvest
      safe += left
      undated = Math.max(0, undated - left)
      flow.safeCents = left
    }

    // 5. Una vez al año, o al cambiar de mezcla, vuelve a sus pesos.
    if (weights && rule.rebalance) {
      const main = equity + bonds
      const total = weights['global-equity'] + weights.bonds
      equity = (main * weights['global-equity']) / total
      bonds = (main * weights.bonds) / total
    }
    flows.push(flow)
    totals.push(wealth())
    invested.push(equity + bonds + risky)
  }
  return { totals, invested, flows, missing, brokeAt }
}

const whole = (cents: number) => Math.round(cents / 100) * 100
const averageFlow = (flows: readonly MonthFlow[]): MonthFlow => {
  const out = {} as MonthFlow
  for (const k of FLOW_KEYS) out[k] = flows.length === 0 ? 0 : whole(flows.reduce((s, f) => s + f[k], 0) / flows.length)
  return out
}

/** Une los meses con el mismo tipo de reparto y una inversión parecida (±10 %); un mes suelto (el del cambio) se junta con el siguiente. */
function segmentsOf(flows: readonly MonthFlow[], from: string): DecadeSegment[] {
  // Por debajo de 1 € al mes es ruido de redondeo, no un reparto distinto.
  const pattern = (f: MonthFlow) => FLOW_KEYS.map((k) => (f[k] >= 100 ? 1 : 0)).join('')
  const groups: Array<{ key: string; start: number; end: number }> = []
  flows.forEach((f, i) => {
    const last = groups.at(-1)
    const key = pattern(f)
    const similar = last !== undefined && last.key === key && Math.abs(f.investCents - flows[last.end - 1].investCents) <= Math.max(200, f.investCents * 0.1)
    if (last && (similar || last.end - last.start === 1)) {
      last.end = i + 1
      last.key = key
    } else groups.push({ key, start: i, end: i + 1 })
  })
  const tail = groups.at(-1)
  if (groups.length > 1 && tail && tail.end - tail.start === 1) {
    groups.pop()
    groups.at(-1)!.end = tail.end
  }
  return groups.map((g) => ({ from: addMonths(from, g.start), months: g.end - g.start, ...averageFlow(flows.slice(g.start, g.end)) }))
}

function modelOf(plan: AllocationPlan, decision: AxisDecision, stages: readonly DecadeStage[], extraMonthlyCents: number): Model {
  const ctx = decision.context
  const profile = decision.profile.fields
  const month = ctx.asOf.slice(0, 7)
  const monthly = plan.monthly!
  const risk = planRisk(profile)!

  /* ---- etapas y colchón de cada una ---- */
  const raise = plan.steps.find((s) => s.kind === 'raise-cushion')
  const cushionNow = Math.max(plan.cushion?.targetCents ?? monthly.spendingCents * cushionMonthsFor(profile), raise?.kind === 'raise-cushion' ? raise.suggestedCents : 0)
  const periods: Period[] = [{ start: 0, incomeCents: monthly.savingsCents + monthly.spendingCents + extraMonthlyCents, spendingCents: monthly.spendingCents, cushionCents: cushionNow }]
  const obligations: Obligation[] = []
  for (const s of stages) {
    // Con un sueldo, o estudiando en casa, 3 meses de gasto; en las que añades tú, los que te tocan ahora.
    const months = s.kind === 'other' ? cushionMonthsFor(profile) : CUSHION_MONTHS.regular + (profile.dependents === true ? CUSHION_MONTHS.dependentsExtra : 0)
    const prev = periods.at(-1)!
    const cushionCents = Math.max(profile.minLiquidityCents ?? 0, s.spendingCents * months)
    const start = monthDiff(month, s.from)
    const opens = Math.max(0, start - TO_SAFE_MONTHS)
    if (s.upfrontCents > 0) obligations.push({ at: start, cents: s.upfrontCents, opens, kind: 'upfront', sellable: true, name: s.label })
    const extra = cushionCents - prev.cushionCents
    if (extra > 0 && (s.kind === 'independent' || (s.incomeCents - s.spendingCents) * CUSHION_CATCH_UP_MONTHS < extra))
      obligations.push({ at: start, cents: extra, opens, kind: 'cushion', sellable: true, name: s.label })
    const deficit = s.spendingCents - s.incomeCents
    if (deficit > 0) {
      const next = stages[stages.indexOf(s) + 1]
      const until = next ? monthDiff(month, next.from) : DECADE_MONTHS
      for (let at = start; at < until; at++) obligations.push({ at, cents: deficit, opens: Math.max(0, at - TO_SAFE_MONTHS), kind: 'deficit', sellable: true, name: s.label })
    }
    periods.push({ start, incomeCents: s.incomeCents, spendingCents: s.spendingCents, cushionCents })
  }

  /* ---- objetivos ---- */
  const goals = (plan.objectivesAfterCushion ?? ctx.objectives).filter((o) => !isCushionObjective(o) && o.status !== 'achieved')
  const cashOf = (o: (typeof goals)[number]) => Math.max(0, o.currentCents - (o.investedCents ?? 0) - (o.safeCents ?? 0))
  const farGoals: Model['farGoals'] = []
  let undatedGoalsCents = 0
  let reservedCash = 0
  let reservedSafe = 0
  for (const o of goals) {
    const left = o.monthsLeft
    const spent = o.keepGrowing !== true && left !== undefined && left > 0
    if (spent && left < DECADE_MONTHS) {
      const near = left <= LONG_GOAL_MONTHS
      const at = Math.max(1, Math.round(left))
      obligations.push({ at, cents: o.targetCents, opens: near ? 0 : at - TO_SAFE_MONTHS, kind: 'goal', sellable: !near, name: o.name })
      if (near) ((reservedCash += cashOf(o)), (reservedSafe += o.safeCents ?? 0))
    }
    if (o.completed) continue
    if (left !== undefined && left > 0 && investableGoal(o, profile.horizon))
      farGoals.push({ monthlyCents: Math.ceil(o.remainingCents / left / 100) * 100, until: Math.floor(spent ? left - TO_SAFE_MONTHS : left) })
    else if (left === undefined) undatedGoalsCents += o.remainingCents
  }

  /* ---- lo que tienes hoy, colocado como dice tu plan ---- */
  const held = { equity: 0, bonds: 0, risky: 0, safe: 0, other: 0 }
  for (const p of ctx.investments.positions) {
    const key = p.assetType === 'global-equity' ? 'equity' : p.assetType === 'bonds' || p.assetType === 'risky' || p.assetType === 'safe' ? p.assetType : 'other'
    held[key] += Math.max(0, p.valueCents)
  }
  let liquid = Math.max(0, ctx.wealth.liquidCents)
  const take = (cents: number) => {
    const got = Math.min(liquid, Math.max(0, cents))
    liquid -= got
    return got
  }
  const investment = planInvestment(plan)
  const cushion = take(cushionNow)
  const reserveFromSafe = Math.min(held.safe, reservedSafe)
  const reserve = take(reservedCash) + reserveFromSafe
  const lump = take(investment.lumpCents)

  /* ---- deudas ---- */
  const horizonNow = profile.horizon!
  const expected = horizonNow === 'short' ? null : expectedMixReturnPct(mixWeights(risk, horizonNow, false))
  const payFirst = expected === null ? DEBT_EXPENSIVE_PCT : Math.min(DEBT_EXPENSIVE_PCT, Math.max(DEBT_CHEAP_PCT, expected))
  const debts = (ctx.debts ?? [])
    .filter((d) => d.balanceCents > 0)
    .map((d) => ({ balance: d.balanceCents, aprPct: d.aprPct, payment: d.monthlyPaymentCents, expensive: d.aprPct >= payFirst }))
    .sort((a, b) => b.aprPct - a.aprPct)
  const payDebt = plan.steps.find((s) => s.kind === 'pay-debt')

  /* ---- mezcla: la de tu plazo de ahora; pasado ese plazo, lo que siga invertido es a largo ---- */
  const adulthood = profile.age && profile.age.years < 18 ? monthsUntil(ctx.asOf, profile.age.adulthoodDate) : null
  const longFrom = horizonNow === 'long' ? 0 : horizonNow === 'short' ? SHORT_TERM_MONTHS : (adulthood ?? LONG_GOAL_MONTHS)
  const longWeights = mixWeights(risk, 'long', false)
  const nowWeights = horizonNow === 'short' ? null : mixWeights(risk, horizonNow, false)

  return {
    periods, obligations, spreadMonths: investment.spreadMonths, debts, farGoals, undatedGoalsCents,
    debtLumpCents: payDebt?.kind === 'pay-debt' ? payDebt.lumpSumCents : 0,
    start: { cushion, reserve, lump, safe: held.safe - reserveFromSafe + liquid, equity: held.equity, bonds: held.bonds, risky: held.risky, other: held.other },
    pct: { withGoals: LONG_TERM_PCT[risk], without: LONG_TERM_PCT_NO_OBJECTIVES[risk] },
    drift: { equity: drift(cautious(EQUITY, plan.equityReturn)), bonds: drift(BONDS), risky: drift(cautious(RISKY, plan.equityReturn)) },
    weightsAt: (t) => (t >= longFrom ? longWeights : nowWeights),
    cap: { cents: profile.investCapCents ?? Infinity, until: periods[1]?.start ?? DECADE_MONTHS },
  }
}

/** Las etapas que se usan: las tuyas o, si no has cambiado ninguna, las propuestas. */
export function stagesFor(plan: AllocationPlan, decision: AxisDecision, settings?: DecadeSettings): DecadeStage[] {
  const month = decision.context.asOf.slice(0, 7)
  if (settings?.stages) return futureStages(settings.stages, month)
  const m = plan.monthly
  return m ? defaultStages(decision.profile.fields, decision.context.asOf, { incomeCents: m.savingsCents + m.spendingCents, spendingCents: m.spendingCents }) : []
}

export function buildDecadePlan(plan: AllocationPlan, decision: AxisDecision, settings?: DecadeSettings): DecadeResult {
  const ctx = decision.context
  const profile = decision.profile.fields
  if (plan.blocker === 'negative-liquidity' || plan.blocker === 'overspending') return { status: 'blocked', blocker: 'fix-first' }
  if (!plan.monthly) return { status: 'blocked', blocker: 'no-data' }
  if (profile.riskAttitude === undefined || profile.horizon === undefined) return { status: 'blocked', blocker: 'no-profile' }

  const stages = stagesFor(plan, decision, settings)
  const month = ctx.asOf.slice(0, 7)
  const model = modelOf(plan, decision, stages, settings?.extraMonthlyCents ?? 0)
  const rules = rulesOf(model)
  const normal = simulateDecade(model, rules, () => 0)
  const random = normals(20261223)
  const paths = Array.from({ length: PATHS }, () => simulateDecade(model, rules, random).totals)
  const series: ScenarioResult[] = normal.totals.map((mid, i) => {
    const sorted = paths.map((p) => p[i]).sort((a, b) => a - b)
    return {
      years: i / 12,
      badCents: whole(Math.min(mid, sorted[Math.floor(PATHS * 0.1)])),
      midCents: whole(mid),
      goodCents: whole(Math.max(mid, sorted[Math.floor(PATHS * 0.9)])),
    }
  })

  const ageAt = (t: number): number | null => {
    if (!profile.birthDate) return null
    return Math.floor(monthDiff(profile.birthDate.slice(0, 7), addMonths(month, t)) / 12)
  }
  const phases = model.periods.map((p, i): DecadePhase => {
    const stage = i === 0 ? null : stages[i - 1]
    const end = model.periods[i + 1]?.start ?? DECADE_MONTHS
    const flows = normal.flows.slice(p.start, end)
    return {
      id: stage?.id ?? 'now',
      kind: stage?.kind ?? 'now',
      label: stage?.label ?? 'Ahora',
      from: addMonths(month, p.start),
      to: addMonths(month, end - 1),
      months: end - p.start,
      ageFrom: ageAt(p.start),
      incomeCents: p.incomeCents,
      spendingCents: p.spendingCents,
      upfrontCents: stage?.upfrontCents ?? 0,
      cushionTargetCents: p.cushionCents,
      segments: segmentsOf(flows, addMonths(month, p.start)),
      average: averageFlow(flows),
      weights: model.weightsAt(end - 1),
      longHorizon: model.weightsAt(end - 1)?.bonds === mixWeights(planRisk(profile)!, 'long', false).bonds,
      missingCents: whole([...normal.missing].reduce((s, [o, cents]) => s + (o.kind !== 'goal' && o.at === p.start && i > 0 ? cents : 0), 0)),
      lump: i === 0 && model.start.lump >= 100 && model.weightsAt(0) ? { cents: whole(model.start.lump), spreadMonths: model.spreadMonths } : null,
      goals: model.obligations.filter((o) => o.kind === 'goal' && o.at >= p.start && o.at < end).map((o) => ({ name: o.name, at: addMonths(month, o.at), cents: whole(o.cents) })),
      end: series[end],
      investedEndCents: whole(normal.invested[end]),
    }
  })
  const years = Array.from({ length: DECADE_MONTHS / 12 }, (_, y): DecadeYear => {
    const f = averageFlow(normal.flows.slice(y * 12, y * 12 + 12))
    return {
      from: addMonths(month, y * 12),
      to: addMonths(month, y * 12 + 11),
      age: ageAt(y * 12),
      investCents: f.investCents,
      safeCents: f.cushionCents + f.reserveCents + f.safeCents + f.debtCents,
      outCents: f.withdrawnCents + f.soldCents,
      endCents: series[y * 12 + 12].midCents,
    }
  })
  return {
    status: 'ready',
    ...(plan.choice ? { choice: plan.choice } : {}),
    phases,
    years,
    series,
    startCents: series[0].midCents,
    endCents: series[DECADE_MONTHS].midCents,
    investedEndCents: whole(normal.invested[DECADE_MONTHS]),
    runsOutAt: normal.brokeAt === null ? null : addMonths(month, normal.brokeAt),
    goalsShort: [...normal.missing].flatMap(([o, cents]) => (o.kind === 'goal' ? [{ name: o.name, missingCents: whole(cents) }] : [])),
    assumedStages: settings?.stages === undefined && stages.length > 0,
    hasDebts: model.debts.length > 0,
    waitUntil: profile.horizon === 'short' ? addMonths(month, SHORT_TERM_MONTHS) : null,
  }
}
