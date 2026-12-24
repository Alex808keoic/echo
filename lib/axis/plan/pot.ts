/**
 * Lo apartado para invertir (2026-12-12, revisión como asesor). Con aportaciones pequeñas el plan dice «aparta X € y
 * júntalos hasta llegar a 50 €» (`invest:together`), pero nadie llevaba la cuenta: cada mes volvía a empezar. Y quien
 * marcaba «invertir» como hecho sin apuntar la inversión dejaba a Finax creyendo que el dinero seguía quieto.
 *
 * Pura y determinista: lee los meses de «Tu decisión del mes» (`planChecks`) y las fechas de tus inversiones. Nunca
 * mueve dinero: es una cuenta para ti.
 */
import { EXTRAS_MIN_CENTS } from './allocation'

export interface PotMonth {
  /** `YYYY-MM` */
  key: string
  done: readonly string[]
  planned?: { investCents: number }
}

export interface InvestPot {
  /** Lo apartado desde la última inversión apuntada: la suma de lo previsto los meses en que marcaste «apartar». */
  cents: number
  /** Meses que suman. */
  months: string[]
  /** A partir de aquí toca invertirlo. */
  goalCents: number
  /** Meses en que marcaste que invertías (no «apartar») y no hay ninguna inversión apuntada desde entonces. */
  unrecorded: string[]
}

/** Pasos de «Tu decisión del mes» que son apartar para juntar. */
const isSetAside = (id: string) => id.endsWith(':together')
/** Pasos que son invertir de verdad (sin «apartar» ni «actualizar valores»). */
const isInvestNow = (id: string) => !isSetAside(id) && (/^(invest|goal-invest)(:|$)/.test(id) || id.startsWith('idle-now:'))

/** Un paso marcado que cuenta como invertir o apartar para invertir. */
export const isInvestCheck = (id: string): boolean => isSetAside(id) || isInvestNow(id)

export function investPot(months: readonly PotMonth[], positionDates: readonly string[], currentMonth: string): InvestPot {
  const lastInvested = positionDates.reduce((max, d) => (d > max ? d : max), '')
  const lastMonth = lastInvested.slice(0, 7)
  const sorted = [...months].filter((m) => m.key <= currentMonth).sort((a, b) => (a.key < b.key ? -1 : 1))
  const potMonths = sorted.filter((m) => m.key > lastMonth && m.done.some(isSetAside) && (m.planned?.investCents ?? 0) > 0)
  const unrecorded = sorted.filter((m) => m.key > lastMonth && m.done.some(isInvestNow)).map((m) => m.key)
  return {
    cents: potMonths.reduce((t, m) => t + (m.planned?.investCents ?? 0), 0),
    months: potMonths.map((m) => m.key),
    goalCents: EXTRAS_MIN_CENTS,
    unrecorded,
  }
}
