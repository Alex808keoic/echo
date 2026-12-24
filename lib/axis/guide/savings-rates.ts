/**
 * Cuentas de ahorro y tipos de interés (2026-12-24). Puro.
 *
 * El interés de una cuenta cambia cuando el BCE mueve los tipos: el 23/12/2026 los subió y una de las tres cuentas
 * del catálogo cambió el mismo día. Ninguna fuente gratuita publica las condiciones de cada banco, así que Finax
 * compara el tipo del BCE de hoy con el que había cuando se comprobaron: si es otro, AVISA. Nunca cambia el dato solo.
 */
import type { ContextIndicator, MarketContext } from '../../market/types'

export interface SavingsRates {
  /** Tipo de depósito del BCE (%). */
  ecbPct?: number
  /** Letras del Tesoro a 1 año (%). */
  letrasPct?: number
}

const pct = (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`

export function savingsRatesFrom(market: Pick<MarketContext, 'keyIndicators' | 'assetIndicators'> | null | undefined): SavingsRates | undefined {
  const all: ContextIndicator[] = [...(market?.keyIndicators ?? []), ...(market?.assetIndicators ?? [])]
  const value = (key: string) => {
    const i = all.find((x) => x.key === key)
    return i && i.freshness === 'fresh' && typeof i.value === 'number' && Number.isFinite(i.value) ? i.value : undefined
  }
  const ecbPct = value('ecb-dfr')
  const letrasPct = value('es-letras-1y')
  return ecbPct === undefined && letrasPct === undefined ? undefined : { ...(ecbPct !== undefined ? { ecbPct } : {}), ...(letrasPct !== undefined ? { letrasPct } : {}) }
}

/** Aviso si el BCE ha movido los tipos desde que se miraron las cuentas; `null` si siguen igual o no se sabe. */
export function rateChangeNote(rates: SavingsRates | undefined, checkedEcbPct: number): string | null {
  if (rates?.ecbPct === undefined || rates.ecbPct === checkedEcbPct) return null
  return `Ojo: el BCE ha ${rates.ecbPct > checkedEcbPct ? 'subido' : 'bajado'} los tipos desde que miré estas cuentas (del ${pct(checkedEcbPct)} al ${pct(rates.ecbPct)}), así que su interés puede haber cambiado. Míralo en su web antes de abrirla.`
}

/** La cuenta frente a las Letras a 1 año de hoy: cuál da más. `null` sin dato o si van iguales. */
export function letrasNote(rates: SavingsRates | undefined, taePct: number): string | null {
  if (rates?.letrasPct === undefined || Math.abs(rates.letrasPct - taePct) < 0.05) return null
  return rates.letrasPct > taePct
    ? `Ahora las Letras del Tesoro a 1 año dan más: alrededor del ${pct(rates.letrasPct)}. Si no vas a tocar el dinero en un año, compáralas.`
    : `Para comparar: las Letras del Tesoro a 1 año dan ahora alrededor del ${pct(rates.letrasPct)}, algo menos y sin poder tocar el dinero hasta el final.`
}
