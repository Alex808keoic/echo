/**
 * Regalos y cumpleaños (2026-12-23): no son de cada mes, pero llegan todos los años y se comen el ahorro de golpe.
 * Pura: suma lo que TÚ has gastado en regalos en los últimos 12 meses (sin lo que adelantaste por otros) y lo
 * reparte en 12. Con menos de un año apuntado es un mínimo, y así se dice. Nunca cambia los importes del plan.
 */
import { shiftedISO } from '../../dates'
import { ownMovements } from '../../finance/summary'
import type { Movement } from '../../types'

export interface GiftSpend {
  cents: number
  count: number
  perMonthCents: number
  /** Hay menos de un año apuntado: la cifra real será mayor. */
  partialYear: boolean
}

const GIFT_TEXT = /\b(?:regal\w*|cumple\w*|navidad\w*|reyes|amigo invisible)\b/
/** Por debajo de esto no merece un paso. */
export const GIFTS_MIN_CENTS = 2_000

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Es un regalo: por su categoría o por lo que pone. */
export const isGift = (m: Pick<Movement, 'category' | 'motivo' | 'nota'>): boolean => m.category === 'Regalos' || GIFT_TEXT.test(fold(`${m.motivo ?? ''} ${m.nota ?? ''}`))

export function giftSpend(movements: readonly Movement[], asOf: string): GiftSpend | null {
  const from = shiftedISO(asOf, -365)
  const gifts = ownMovements(movements).filter(
    (m) => m.type === 'gasto' && m.date > from && m.date <= asOf && isGift(m),
  )
  const cents = gifts.reduce((t, m) => t + m.amountCents, 0)
  if (gifts.length < 2 || cents < GIFTS_MIN_CENTS) return null
  return { cents, count: gifts.length, perMonthCents: Math.ceil(cents / 1_200) * 100, partialYear: !movements.some((m) => m.date <= from) }
}
