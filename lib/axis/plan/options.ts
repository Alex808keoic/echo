/**
 * Opciones del plan que salen del mercado, las mismas en todas las pantallas
 * (auditoría 2026-12-09, A6): tras una caída fuerte de la bolsa, «Tu plan»
 * adelantaba dinero parado y las tarjetas del chat o la guía del chat, que
 * construían el plan sin `equityMove`, proponían otra cosa. Todo lo que
 * construye el plan actual del usuario a partir de un mercado pasa por aquí.
 */
import type { MarketContext } from '../../market/types'
import type { PlanOptions } from './allocation'
import { savingsRatesFrom } from '../guide/savings-rates'
import { equityReturnFrom } from './equity-return'
import { risingRates } from './hypotheses'
import { inflationFrom } from './inflation'

export function marketPlanOptions(market: MarketContext | null | undefined): Pick<PlanOptions, 'inflation' | 'equityMove' | 'risingRates' | 'equityReturn' | 'savingsRates'> {
  return { inflation: inflationFrom(market), equityMove: market?.equityMove ?? null, risingRates: risingRates(market), equityReturn: equityReturnFrom(market), savingsRates: savingsRatesFrom(market) }
}
