/**
 * Cuánto cabe esperar de la bolsa mundial cuando la de EE. UU. está cara (2026-12-24). Puro.
 *
 * El supuesto general es un 7 % al año (un 5 % por encima de la inflación). Si la bolsa de EE. UU. cuesta más de 20
 * veces sus beneficios (CAPE), para ella se cuenta solo con lo que dan esos beneficios: 100 / CAPE por encima de la
 * inflación. Pesa un 65 % en un fondo mundial; para el resto no hay un dato gratuito y se deja el 5 %.
 *
 * Solo baja, nunca sube. Solo cambia las PREVISIONES («cómo podría crecer», «tu plan a 10 años»), nunca cuánto ni en
 * qué inviertes. No predice mejor en general que un número fijo; evita prometer de más cuando está muy cara, que es
 * cuando el número fijo más se equivocó (`scripts/backtest/expected.ts`, docs/AXIS.md).
 */
import type { MarketContext } from '../../market/types'
import { SCENARIO_ASSUMPTIONS, type GrowthAssumption } from '../guide/scenarios'
import { INFLATION_ASSUMPTION_PCT } from './inflation'

export const US_SHARE = 0.65
export const GENERAL_EQUITY_PCT = (SCENARIO_ASSUMPTIONS['fondo-indexado'] as GrowthAssumption).mu

export interface EquityReturn {
  /** Rentabilidad anual de la bolsa para las previsiones, en %. */
  pct: number
  cape: number
}

/** `null`: sin dato vigente, o la bolsa no está cara; se usa el supuesto general. */
export function equityReturnFrom(market: Pick<MarketContext, 'keyIndicators' | 'assetIndicators'> | null | undefined): EquityReturn | null {
  const i = [...(market?.keyIndicators ?? []), ...(market?.assetIndicators ?? [])].find((x) => x.key === 'us-cape')
  if (!i || i.freshness !== 'fresh' || typeof i.value !== 'number' || !(i.value > 0 && i.value < 200)) return null
  const real = GENERAL_EQUITY_PCT - INFLATION_ASSUMPTION_PCT
  const us = Math.min(real, 100 / i.value)
  const pct = Math.round((US_SHARE * us + (1 - US_SHARE) * real + INFLATION_ASSUMPTION_PCT) * 10) / 10
  return pct < GENERAL_EQUITY_PCT ? { pct, cape: i.value } : null
}

/** El supuesto de un tipo de bolsa, sin pasar de lo que cabe esperar ahora. */
export const cautious = (a: GrowthAssumption, r: EquityReturn | null | undefined): GrowthAssumption => (r && r.pct < a.mu ? { ...a, mu: r.pct } : a)

const n = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 1 })
export const equityReturnNote = (r: EquityReturn): string =>
  `La bolsa de EE. UU. está cara (cuesta ${n(r.cape)} veces sus beneficios), así que cuento con un ${n(r.pct)} % al año para la bolsa, no con el ${n(GENERAL_EQUITY_PCT)} % de siempre. No cambia lo que inviertes.`
