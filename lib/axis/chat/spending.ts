/**
 * En qué gastas, para el chat (2026-12-24): qué categoría nombra una frase («las salidas» son Restaurantes), cuánto
 * gastas normalmente en ella y cómo va este mes comparado con los anteriores. Puro y solo en el dispositivo.
 */
import { formatCents } from '../../money'
import { inMonth, ownMovements } from '../../finance/summary'
import type { ExpenseCategory, Movement } from '../../types'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Palabras de cada categoría, ya sin tildes. Solo las que no se confunden con otra cosa («viaje» puede ser un objetivo). */
const WORDS: Partial<Record<ExpenseCategory, string>> = {
  Supermercado: 'super|supermercados?',
  Restaurantes: 'restaurantes?|salidas|comer fuera|cenar fuera|bares',
  Facturas: 'facturas',
  Transporte: 'transporte|gasolina',
  Suscripciones: 'suscripciones',
  Caprichos: 'caprichos',
  Ropa: 'ropa',
  Salud: 'salud|farmacia',
  Deporte: 'deporte',
  Viajes: 'viajes',
}
const CATEGORY_WORDS = Object.entries(WORDS).map(([category, words]) => [category as ExpenseCategory, new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u')] as const)

/** La categoría de gasto que nombra un texto; `null` si ninguna o si son varias. */
export function categoryIn(text: string): ExpenseCategory | null {
  const folded = fold(text)
  const found = CATEGORY_WORDS.filter(([, re]) => re.test(folded))
  return found.length === 1 ? found[0][0] : null
}

/** Meses anteriores con los que se compara. */
export const COMPARED_MONTHS = 3

export interface CategorySpend {
  /** Lo gastado en `month`. */
  cents: number
  /** Los meses anteriores con movimientos, del más antiguo al más reciente (sin lo puntual). */
  previous: Array<{ month: string; cents: number }>
  /** Media de esos meses; `null` sin al menos dos. */
  averageCents: number | null
}

export function categorySpend(movements: readonly Movement[], category: string, month: string): CategorySpend {
  const own = ownMovements(movements)
  const sum = (key: string, oneOffs: boolean) => inMonth(own, key).reduce((t, m) => t + (m.type === 'gasto' && m.category === category && (oneOffs || !m.puntual) ? m.amountCents : 0), 0)
  const months = [...new Set(movements.map((m) => m.date.slice(0, 7)))].filter((k) => k < month).sort().slice(-COMPARED_MONTHS)
  const previous = months.map((key) => ({ month: key, cents: sum(key, false) }))
  return { cents: sum(month, true), previous, averageCents: previous.length >= 2 ? Math.round(previous.reduce((t, p) => t + p.cents, 0) / previous.length) : null }
}

/** Cómo va una categoría frente a los meses anteriores, en palabras; vacío si no hay con qué comparar. */
export function compareWithBefore(s: CategorySpend): Record<string, unknown> {
  if (s.averageCents === null) return {}
  const diff = s.cents - s.averageCents
  const all = [...s.previous.map((p) => p.cents), s.cents]
  const rising = all.length > COMPARED_MONTHS && all.every((c, i) => i === 0 || c > all[i - 1])
  return {
    meses_anteriores: s.previous.map((p) => ({ mes: p.month, gasto: formatCents(p.cents) })),
    media_de_esos_meses: formatCents(s.averageCents),
    comparado_con_tu_media: diff === 0 ? 'Igual que tu media.' : `${formatCents(Math.abs(diff))} ${diff > 0 ? 'más' : 'menos'} que tu media.`,
    ...(rising ? { tendencia: `Lleva ${COMPARED_MONTHS} meses seguidos subiendo.` } : {}),
  }
}
