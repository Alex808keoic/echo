/**
 * Impuestos sobre lo que ganan tus ahorros e inversiones en España (2026-12-24). Puro.
 *
 * Solo se paga por lo GANADO y solo al vender (o al cobrar los intereses). La escala es la de la base del ahorro del
 * IRPF, comprobada en la web de la Agencia Tributaria (manual de la Renta 2025) el 24/12/2026. Es una estimación con
 * la escala general: no conoce tus otras ganancias, tus pérdidas ni tu comunidad. No es asesoramiento fiscal.
 */
import { formatCents } from '../../money'
import type { ReconciledProfile } from '../profile/types'

export const TAX_CHECKED = '2026-12-24'
/** Tramos de la base del ahorro: hasta cuántos céntimos y a qué tipo (%). */
export const SAVINGS_BRACKETS: ReadonlyArray<{ upToCents: number; pct: number }> = [
  { upToCents: 600_000, pct: 19 },
  { upToCents: 5_000_000, pct: 21 },
  { upToCents: 20_000_000, pct: 23 },
  { upToCents: 30_000_000, pct: 27 },
  { upToCents: Infinity, pct: 30 },
]

/** Impuesto por una ganancia vendida toda el mismo año, tramo a tramo. */
export function savingsTaxCents(gainCents: number): number {
  let tax = 0
  let from = 0
  for (const { upToCents, pct } of SAVINGS_BRACKETS) {
    if (gainCents <= from) break
    tax += ((Math.min(gainCents, upToCents) - from) * pct) / 100
    from = upToCents
  }
  return Math.round(tax)
}

export interface NetValue {
  taxCents: number
  netCents: number
}

/** Lo que queda limpio si se vende todo: sin ganancia no se paga nada. */
export function netOfTax(valueCents: number, contributedCents: number): NetValue {
  const taxCents = savingsTaxCents(Math.max(0, valueCents - contributedCents))
  return { taxCents, netCents: valueCents - taxCents }
}

/** Mínimo personal del IRPF: hasta esta ganancia al año, quien no tiene otros ingresos suele acabar sin pagar. */
export const PERSONAL_MINIMUM_CENTS = 555_000
/** Rentas a partir de las cuales, si el hijo presenta su declaración, los padres pierden su mínimo por él. */
export const CHILD_RETURN_LIMIT_CENTS = 180_000

/** Quién paga según a nombre de quién está la cuenta. `null` si no hay nada especial que decir. */
export function whoPaysTax(profile: Pick<ReconciledProfile, 'adult' | 'investAccount'>): string | null {
  if (profile.adult !== false) return null
  if (profile.investAccount === 'parents')
    return 'Con la cuenta a nombre de tus padres, los impuestos los pagan ellos en su declaración. Y pasártelo a ti cuenta como una donación, que se declara aparte y cambia según la comunidad.'
  if (profile.investAccount === 'own')
    return `Con la cuenta a tu nombre, los impuestos son tuyos. Si no tienes otros ingresos y ganas menos de ${formatCents(PERSONAL_MINIMUM_CENTS)} en el año, lo normal es acabar sin pagar, aunque para recuperar lo que te retengan hay que hacer la declaración. Si la presentas con más de ${formatCents(CHILD_RETURN_LIMIT_CENTS)} de ganancias, tus padres pierden la rebaja que tienen por ti.`
  return 'Quién paga depende de a nombre de quién esté la cuenta: dinos cuál en «Tu perfil».'
}

export const TAX_NOTICE = 'Impuestos con la escala general del ahorro (del 19 % al 30 % de lo ganado), como si lo vendieras todo el mismo año. Es una estimación, no asesoramiento fiscal.'
