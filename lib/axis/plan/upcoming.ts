/**
 * «Ver venir los gastos» (2026-12-24). Puro y determinista; solo en el dispositivo.
 *
 *   spendingRoom      cuánto puedes gastar aún este mes sin bajar tu ahorro
 *   upcomingExpenses  lo que viene en los próximos 3 meses y no es de cada mes: tus fijos anuales y los meses en que
 *                     el año pasado gastaste bastante más de lo normal (Navidad, verano, vuelta al cole…)
 *
 * Una época solo lleva cifra si apuntaste ese mismo mes el año pasado: sin ese dato se avisa, pero no se inventa
 * cuánto. Nunca cambia los importes del plan.
 */
import { formatMonthYear, shiftedISO } from '../../dates'
import { formatCents } from '../../money'
import { nextOccurrence, pendingOccurrences } from '../../finance/recurring'
import { ownMovements } from '../../finance/summary'
import type { Movement, RecurringMovement } from '../../types'
import { monthKeyOf } from '../context'
import type { FinancialContext } from '../types'
import type { AllocationPlan } from './allocation'
import { isGift } from './gifts'

/** Cuántos meses se miran hacia delante. */
export const UPCOMING_MONTHS = 3
/** Una época cuenta si se salió de lo normal al menos en esto. */
export const SEASON_MIN_CENTS = 2_000
export const SEASON_MIN_PCT = 25
/** Meses normales con los que comparar, como poco. */
export const SEASON_MIN_BASE_MONTHS = 3

const eur = (cents: number) => formatCents(cents)
const euros = (cents: number) => Math.round(cents / 100) * 100
const monthName = (key: string) => formatMonthYear(key).split(' ')[0]
const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length === 0 ? 0 : s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Dinero que no es colchón ni está apartado para un objetivo. */
export function freeCents(plan: Pick<AllocationPlan, 'cushion'>, wealth: Pick<FinancialContext['wealth'], 'liquidCents' | 'reservedForObjectivesCents'>): number {
  return Math.max(0, wealth.liquidCents - Math.max(plan.cushion?.targetCents ?? 0, wealth.reservedForObjectivesCents))
}

/* -------------------------------- este mes -------------------------------- */

export interface SpendingRoom {
  /** Lo que gastas en un mes normal (`plan.monthly.spendingCents`). */
  usualCents: number
  spentCents: number
  /** Fijos de este mes que aún no están apuntados. */
  dueCents: number
  /** Lo que queda; negativo si ya te has pasado. */
  leftCents: number
  daysLeft: number
}

export function spendingRoom(input: { movements: readonly Movement[]; recurring?: readonly RecurringMovement[]; asOf: string; plan: Pick<AllocationPlan, 'monthly'> }): SpendingRoom | null {
  const { movements, recurring = [], asOf, plan } = input
  // Con una previsión (aún sin meses completos) no hay un gasto normal con el que comparar.
  if (!plan.monthly || plan.monthly.forecast || plan.monthly.spendingCents <= 0) return null
  const month = asOf.slice(0, 7)
  const lastDay = shiftedISO(`${monthKeyOf(asOf, 1)}-01`, -1)
  const spentCents = ownMovements(movements)
    .filter((m) => m.type === 'gasto' && m.puntual !== true && m.date.startsWith(month) && m.date <= asOf)
    .reduce((t, m) => t + m.amountCents, 0)
  const dueCents = recurring
    .filter((r) => r.type === 'gasto' && r.frequency === 'monthly')
    .reduce((t, r) => t + r.amountCents * pendingOccurrences(r, lastDay).filter((o) => o.startsWith(month)).length, 0)
  const usualCents = plan.monthly.spendingCents
  return { usualCents, spentCents, dueCents, leftCents: usualCents - spentCents - dueCents, daysLeft: Number(lastDay.slice(8)) - Number(asOf.slice(8)) + 1 }
}

export function roomText(r: SpendingRoom): string {
  const due = r.dueCents > 0 ? ` Ya descuento ${eur(r.dueCents)} de fijos que aún faltan.` : ''
  if (r.leftCents <= 0) return `Este mes llevas ${eur(r.spentCents)} y lo normal en ti son ${eur(r.usualCents)}: lo que gastes de más sale de tu ahorro.${due}`
  const week = r.daysLeft > 10 ? `, unos ${eur(euros((r.leftCents * 7) / r.daysLeft))} a la semana` : ''
  return `Llevas ${eur(r.spentCents)} de los ${eur(r.usualCents)} que gastas en un mes normal. Puedes gastar ${eur(r.leftCents)} más hasta fin de mes${week}, sin bajar tu ahorro.${due}`
}

/* ------------------------------- lo que viene ------------------------------- */

export interface UpcomingExpense {
  kind: 'fixed' | 'season'
  /** `YYYY-MM` */
  month: string
  cents: number
  text: string
}

export interface Upcoming {
  items: UpcomingExpense[]
  totalCents: number
  /** Lo que habría que apartar cada mes desde ya para llegar a todo. */
  perMonthCents: number
  /** Época cercana de la que no hay datos del año pasado: se avisa sin cifra. */
  hint: string | null
}

/** Épocas en que casi todo el mundo gasta más, para avisar cuando aún no hay un año de datos. */
const KNOWN_SEASONS: Readonly<Record<string, string>> = { '12': 'la Navidad', '01': 'Reyes y las rebajas', '07': 'el verano', '08': 'el verano', '09': 'la vuelta al cole' }

export function upcomingExpenses(input: { movements: readonly Movement[]; recurring?: readonly RecurringMovement[]; asOf: string; /** El plan ya pide apartar para regalos (`plan-gifts`): no se cuentan dos veces. */ giftsCovered?: boolean }): Upcoming | null {
  const { movements, recurring = [], asOf, giftsCovered = false } = input
  const months = Array.from({ length: UPCOMING_MONTHS }, (_, i) => monthKeyOf(asOf, i + 1))
  const items: UpcomingExpense[] = []

  const yearly = recurring.filter((r) => r.type === 'gasto' && r.frequency === 'yearly')
  for (const r of yearly) {
    const date = nextOccurrence(r)
    if (date >= asOf && date.slice(0, 7) <= months[months.length - 1]) items.push({ kind: 'fixed', month: date.slice(0, 7), cents: r.amountCents, text: `${r.name}: ${eur(r.amountCents)} en ${monthName(date.slice(0, 7))}.` })
  }

  const yearlyIds = new Set(yearly.map((r) => r.id))
  const spending = ownMovements(movements).filter((m) => m.type === 'gasto' && m.puntual !== true && !(m.recurringId && yearlyIds.has(m.recurringId)) && !(giftsCovered && isGift(m)))
  const totals = new Map<string, number>()
  const byCategory = new Map<string, Map<string, number>>()
  for (const m of spending) {
    const key = m.date.slice(0, 7)
    totals.set(key, (totals.get(key) ?? 0) + m.amountCents)
    const categories = byCategory.get(key) ?? new Map<string, number>()
    categories.set(m.category, (categories.get(m.category) ?? 0) + m.amountCents)
    byCategory.set(key, categories)
  }
  const first = movements.reduce((min, m) => (m.date < min ? m.date : min), '9999')
  /** Meses completos ya cerrados, con datos, del último año. */
  const closed = Array.from({ length: 12 }, (_, i) => monthKeyOf(asOf, -i - 1)).filter((k) => `${k}-01` >= first && totals.has(k))
  let hint: string | null = null
  for (const month of months) {
    const before = monthKeyOf(`${month}-01`, -12)
    if (!closed.includes(before)) {
      const season = KNOWN_SEASONS[month.slice(5)]
      if (season && !hint) hint = `Viene ${season}, y se suele gastar más. Aún no tengo cómo te fue el año pasado, así que no te doy una cifra: aparta algo por si acaso.`
      continue
    }
    const base = closed.filter((k) => k !== before)
    if (base.length < SEASON_MIN_BASE_MONTHS) continue
    const usual = median(base.map((k) => totals.get(k) ?? 0))
    const extra = euros((totals.get(before) ?? 0) - usual)
    if (extra < Math.max(SEASON_MIN_CENTS, (usual * SEASON_MIN_PCT) / 100)) continue
    const top = [...byCategory.get(before)!.entries()]
      .map(([category, cents]) => ({ category, extra: cents - median(base.map((k) => byCategory.get(k)?.get(category) ?? 0)) }))
      .sort((a, b) => b.extra - a.extra)[0]
    items.push({ kind: 'season', month, cents: extra, text: `En ${monthName(month)} puede que gastes unos ${eur(extra)} más de lo normal${top && top.extra > 0 ? `, sobre todo en ${top.category}` : ''}: es lo que pasó el año pasado.` })
  }
  if (items.length === 0 && !hint) return null
  items.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : b.cents - a.cents))
  const ahead = (key: string) => Math.max(1, months.indexOf(key) + 1)
  return { items, totalCents: items.reduce((t, i) => t + i.cents, 0), perMonthCents: items.reduce((t, i) => t + Math.ceil(i.cents / ahead(i.month) / 100) * 100, 0), hint }
}

/** Qué hacer con lo que viene, según el dinero que no tiene otro destino. */
export function upcomingAdvice(u: Upcoming, free: number): string | null {
  if (u.items.length === 0) return null
  return free >= u.totalCents ? `Suman ${eur(u.totalCents)} y los tienes libres: apártalos primero, antes de gastar o invertir el resto.` : `Suman ${eur(u.totalCents)}: si apartas unos ${eur(u.perMonthCents)} al mes desde ya, llegas sin tocar tu colchón.`
}
