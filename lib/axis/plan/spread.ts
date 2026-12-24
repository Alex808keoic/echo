/**
 * Dinero sin destino repartido en meses, con memoria (2026-12-23). Antes, cada mes se volvía a dividir lo que quedaba
 * entre 6 y no se acababa nunca. Pura: mira las inversiones que salieron de tu líquido y cuenta los meses que ya
 * cumpliste (al menos la mitad de lo que tocaba).
 */
import type { PositionContext } from '../types'

export interface IdleSpread {
  /** Meses que quedan, contando este si aún no has invertido lo suyo. */
  months: number
  perMonthCents: number
  /** Lo que ya has invertido este mes. */
  investedNowCents: number
  /** Lo de este mes ya está: el siguiente, el mes que viene. */
  doneThisMonth: boolean
}

const euros = (cents: number) => Math.floor(Math.max(0, cents) / 100) * 100
const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7))

export function idleSpread(positions: readonly PositionContext[], idleCents: number, extraMonthlyCents: number, asOf: string, spreadMonths: number): IdleSpread {
  const now = monthIndex(asOf)
  const byMonth = new Map<number, number>()
  for (const p of positions) {
    if (!p.investedOn || (p.assetType !== 'global-equity' && p.assetType !== 'bonds')) continue
    const ago = now - monthIndex(p.investedOn)
    if (ago >= 0 && ago < spreadMonths) byMonth.set(ago, (byMonth.get(ago) ?? 0) + Math.max(0, p.investedCents))
  }
  const investedNowCents = byMonth.get(0) ?? 0
  // Como estaba el dinero al empezar el mes: si no, lo invertido hoy cambiaría lo que tocaba hoy.
  const start = idleCents + Math.max(0, investedNowCents - extraMonthlyCents)
  let done = 0
  for (let k = spreadMonths - 1; k >= 1 && done === 0; k -= 1) {
    const due = start / (spreadMonths - k)
    if ([...byMonth].filter(([ago, cents]) => ago > 0 && cents >= due / 2).length >= k) done = k
  }
  const left = spreadMonths - done
  const due = euros(start / left)
  const doneThisMonth = investedNowCents > 0 && investedNowCents >= (due + extraMonthlyCents) * 0.9
  const months = doneThisMonth ? Math.max(1, left - 1) : left
  return { months, perMonthCents: doneThisMonth ? euros(idleCents / months) : due, investedNowCents, doneThisMonth }
}
