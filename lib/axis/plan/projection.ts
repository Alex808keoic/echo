/**
 * «Cómo podría crecer tu patrimonio»: proyección ILUSTRATIVA a varios años con
 * lo que tienes hoy y lo que el plan te propone aportar cada mes. No es una
 * previsión: usa los mismos supuestos generales que la Guía (guide/scenarios.ts),
 * sin comisiones ni impuestos; aparte, lo «limpio» (`net…`, 2026-12-24): con una
 * comisión baja y los impuestos de venderlo todo.
 *
 * Modelo: cada aportación crece con el supuesto de su tipo durante el tiempo
 * que le queda; «si va mal / normal / bien» son los percentiles 10 / 50 / 90 de
 * cada tipo, aplicados a la vez a todo (como si todo fuera mal o bien a la vez:
 * un abanico prudente). El dinero líquido no crece (cuenta corriente al 0 %).
 * «En euros de hoy» descuenta la inflación de referencia (plan/inflation.ts).
 * Comparación: lo mismo, pero todo quieto en la cuenta.
 */
import { SCENARIO_ASSUMPTIONS, type GrowthAssumption } from '../guide/scenarios'
import type { FinancialContext } from '../types'
import type { PositionAssetType } from '../../types'
import type { AllocationPlan } from './allocation'
import { cautious, type EquityReturn } from './equity-return'
import { todayValueCents, type InflationRef } from './inflation'
import type { SleeveKey } from './mix'
import { netOfTax } from './tax'

export const PROJECTION_YEARS = [5, 10, 20] as const
export type ProjectionYears = (typeof PROJECTION_YEARS)[number]

const Z90 = 1.2816
const growth = (key: string) => SCENARIO_ASSUMPTIONS[key] as GrowthAssumption
/** Supuesto de cada tipo: el de su producto de referencia en la Guía. «other» y el líquido no crecen. */
const ASSUMPTION: Record<PositionAssetType | 'liquid', GrowthAssumption> = {
  'global-equity': growth('fondo-indexado'),
  bonds: growth('fondo-renta-fija'),
  risky: growth('acciones'),
  safe: growth('cuenta-deposito'),
  other: { kind: 'growth', mu: 0, sigma: 0, badYearPct: 0 },
  liquid: { kind: 'growth', mu: 0, sigma: 0, badYearPct: 0 },
}

function grow(cents: number, a: GrowthAssumption, years: number, z: number): number {
  if (cents <= 0 || years <= 0) return Math.max(0, cents)
  return cents * Math.exp(Math.log(1 + a.mu / 100) * years + z * (a.sigma / 100) * Math.sqrt(years))
}

/** Valor dentro de `years` años de lo que hay hoy más una aportación mensual constante. */
function future(todayCents: number, monthlyCents: number, a: GrowthAssumption, years: number, z: number): number {
  let total = grow(todayCents, a, years, z)
  for (let m = 1; m <= years * 12; m++) total += grow(monthlyCents, a, years - m / 12, z)
  return total
}

export interface Projection {
  years: number
  /** Lo que tendrías (nominal) si va mal / normal / bien. */
  badCents: number
  midCents: number
  goodCents: number
  /** El escenario normal en euros de hoy. */
  midTodayCents: number
  /** Lo que habrías puesto tú: lo de hoy más todas las aportaciones. */
  contributedCents: number
  /** Comparación: todo quieto en la cuenta (nominal = lo aportado) y su valor en euros de hoy. */
  stillTodayCents: number
  /** El escenario normal, limpio: con una comisión de `NET_FEE_PCT` al año y los impuestos si lo vendieras todo. */
  netCents: number
  /** Los impuestos de esa venta (`plan/tax.ts`). */
  taxCents: number
}

/** Comisión baja de referencia para lo «limpio»: la misma que en «Tu plan a 10 años». */
export const NET_FEE_PCT = 0.2
/** Solo lo que va en fondos paga comisión de gestión. */
const WITH_FEE: ReadonlySet<PositionAssetType | 'liquid'> = new Set(['global-equity', 'bonds', 'risky'])
const lessFee = (a: GrowthAssumption): GrowthAssumption => ({ ...a, mu: a.mu - NET_FEE_PCT })

const euros = (cents: number) => Math.round(cents / 100) * 100

/**
 * Proyección del plan. `null` si el plan no reparte (bloqueado o sin ahorro):
 * sin un ritmo de ahorro no hay nada que proyectar. `safeRatePct`: lo que
 * paga hoy el ahorro seguro (el tipo del BCE, si está vigente); sin él, el
 * supuesto de la Guía.
 */
export function projectWealth(plan: AllocationPlan, ctx: Pick<FinancialContext, 'wealth' | 'investments'>, years: number, inflation: InflationRef, safeRatePct?: number): Projection | null {
  const base = { ...ASSUMPTION, 'global-equity': cautious(ASSUMPTION['global-equity'], plan.equityReturn), risky: cautious(ASSUMPTION.risky, plan.equityReturn) }
  const assumption: Record<PositionAssetType | 'liquid', GrowthAssumption> =
    safeRatePct !== undefined && Number.isFinite(safeRatePct) && safeRatePct >= 0 && safeRatePct < 15
      ? { ...base, safe: { kind: 'growth', mu: safeRatePct, sigma: 0, badYearPct: 0 } }
      : base
  if (plan.status !== 'ready' || !plan.monthly) return null
  const today: Record<PositionAssetType | 'liquid', number> = { 'global-equity': 0, bonds: 0, risky: 0, safe: 0, other: 0, liquid: Math.max(0, ctx.wealth.liquidCents) }
  for (const p of ctx.investments.positions) today[p.assetType ?? 'other'] += Math.max(0, p.valueCents)
  const monthly: Record<PositionAssetType | 'liquid', number> = { 'global-equity': 0, bonds: 0, risky: 0, safe: 0, other: 0, liquid: 0 }
  // Lo que se invierte cada mes: el largo plazo y el ahorro de los objetivos lejanos.
  let invested = 0
  for (const s of plan.steps) if (s.kind === 'invest-long-term' || s.kind === 'invest-for-goals') for (const p of s.mix) ((monthly[p.key] += p.cents), (invested += p.cents))
  // Lo que el plan manda a ahorro seguro también crece (2026-11-11: con todo en objetivos cercanos, «si va mal»,
  // «normal» y «si va bien» salían igual que dejarlo quieto, aunque el plan proponía ahorro seguro).
  for (const s of plan.steps) {
    if (s.kind === 'short-term-objectives') ((monthly.safe += s.monthlyCents), (invested += s.monthlyCents))
    const toSafe = s.kind === 'goal-cash-to-safe' ? s.cents : s.kind === 'idle-money' && s.safe ? s.idleCents : 0
    const moved = Math.min(toSafe, today.liquid)
    today.liquid -= moved
    today.safe += moved
    // Lo que el plan propone invertir de una vez (dinero sin destino y lo apartado para objetivos lejanos) crece con
    // su mezcla (2026-12-12: se quedaba en la cuenta al 0 % y «a tus 18» salía como si no invirtieras nada).
    if ((s.kind === 'idle-money' && !s.safe) || s.kind === 'invest-goal-money')
      for (const p of s.mix) {
        const lump = Math.min(Math.max(0, p.cents), today.liquid)
        today.liquid -= lump
        today[p.key] += lump
      }
  }
  monthly.liquid = Math.max(0, plan.monthly.savingsCents - invested)

  const keys = Object.keys(today) as Array<PositionAssetType | 'liquid'>
  const at = (z: number) => keys.reduce((t, k) => t + future(today[k], monthly[k], assumption[k], years, z), 0)
  const contributed = keys.reduce((t, k) => t + today[k] + monthly[k] * years * 12, 0)
  const mid = at(0)
  // Lo que ya habías ganado antes de hoy también paga al vender; una pérdida, la compensa.
  const latent = ctx.investments.positions.reduce((t, p) => t + p.valueCents - p.investedCents, 0)
  const afterFee = keys.reduce((t, k) => t + future(today[k], monthly[k], WITH_FEE.has(k) ? lessFee(assumption[k]) : assumption[k], years, 0), 0)
  const net = netOfTax(afterFee, contributed - latent)
  return {
    years,
    badCents: euros(at(-Z90)),
    midCents: euros(mid),
    goodCents: euros(at(Z90)),
    midTodayCents: euros(todayValueCents(mid, years, inflation)),
    contributedCents: euros(contributed),
    stillTodayCents: euros(todayValueCents(contributed, years, inflation)),
    netCents: euros(net.netCents),
    taxCents: euros(net.taxCents),
  }
}

/** «¿Y si invierto X?»: lo mismo para una cantidad suelta o mensual, repartida con `weights` (suman 100). */
export function projectInvestment(input: { lumpCents: number; monthlyCents: number; years: number; weights: Record<SleeveKey, number>; inflation: InflationRef; equityReturn?: EquityReturn | null }): Projection {
  const { lumpCents, monthlyCents, years, weights, inflation, equityReturn } = input
  const keys = (Object.keys(weights) as SleeveKey[]).filter((k) => weights[k] > 0)
  const assumptionOf = (k: SleeveKey) => (k === 'bonds' ? ASSUMPTION.bonds : cautious(ASSUMPTION[k], equityReturn))
  const at = (z: number, net = false) =>
    keys.reduce((t, k) => t + future((lumpCents * weights[k]) / 100, (monthlyCents * weights[k]) / 100, net ? lessFee(assumptionOf(k)) : assumptionOf(k), years, z), 0)
  const contributed = lumpCents + monthlyCents * Math.round(years * 12)
  const mid = at(0)
  const net = netOfTax(at(0, true), contributed)
  return {
    years,
    badCents: euros(at(-Z90)),
    midCents: euros(mid),
    goodCents: euros(at(Z90)),
    midTodayCents: euros(todayValueCents(mid, years, inflation)),
    contributedCents: euros(contributed),
    stillTodayCents: euros(todayValueCents(contributed, years, inflation)),
    netCents: euros(net.netCents),
    taxCents: euros(net.taxCents),
  }
}
