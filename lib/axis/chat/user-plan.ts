/**
 * El plan que propone el usuario en el chat («50 € de imprevistos, 282 € de colchón, 650 € en un fondo y 100 € en
 * acciones»), comparado parte por parte con el suyo de Finax (2026-12-23: el chat contestó «tiene sentido» y ya).
 * Pura y determinista: el modelo solo lo cuenta y, sin IA, se enseña tal cual. Nada se guarda ni cambia el plan.
 */
import { formatCents } from '../../money'
import { extractFigures, type AllowedFigure } from '../core/figures'
import { productLine, stepPicks } from '../guide/picks'
import { planInvestment, planProtectsMoney, type AllocationPlan } from '../plan/allocation'
import { RISKY_MAX_PCT, RISKY_MIN_BASE_CENTS } from '../plan/mix'
import type { AxisDecision } from '../types'

export type UserPlanKind = 'cushion' | 'spend' | 'fund' | 'risky' | 'safe'
export interface UserPlanPart {
  kind: UserPlanKind
  cents: number
}
export interface UserPlanReview {
  parts: UserPlanPart[]
  /** Una frase por cosa que decir, en orden. */
  points: string[]
}

const eur = (cents: number) => formatCents(cents)
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const AMOUNT = /(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:€|euros?\b)/g
/** El orden importa: «fondo de emergencia» no es un fondo de inversión. */
const KINDS: ReadonlyArray<[UserPlanKind, RegExp]> = [
  ['cushion', /\bcolchon\b|\bemergencias?\b/],
  ['spend', /\bimprevist\w*|\binesperad\w*|\bgast(?:o|os|ar|armelos)\b|\bcaprichos?\b/],
  ['fund', /\bfondos?\b|\betfs?\b|\bindexad\w*|\brenta variable\b|\bbolsa mundial\b/],
  ['risky', /\bacciones\b|\baccion\b|\bempresas?\b|\bcripto\w*|\bbitcoin\b|\bsector(?:es)?\b/],
  ['safe', /\bbonos?\b|\bletras\b|\bdepositos?\b|\bcuenta (?:remunerada|de ahorro)\b|\bahorro seguro\b|\brenta fija\b/],
]
const firstKind = (text: string): UserPlanKind | null => {
  const hits = KINDS.map(([kind, re]) => ({ kind, at: text.search(re) })).filter((h) => h.at >= 0)
  if (hits.length === 0) return null
  const cushion = hits.find((h) => h.kind === 'cushion')
  const first = hits.reduce((a, b) => (b.at < a.at ? b : a))
  return cushion && cushion.at - first.at < 12 ? 'cushion' : first.kind
}

/** Las partes del plan: cada importe con lo primero que dice de él, en la misma frase. */
export function userPlanParts(message: string): UserPlanPart[] {
  const text = fold(message)
  const found = [...text.matchAll(AMOUNT)]
  const parts: UserPlanPart[] = []
  found.forEach((m, i) => {
    const end = m.index + m[0].length
    const after = text.slice(end, found[i + 1]?.index ?? text.length).split(/[.;\n]|\s[-–•]\s/)[0]
    const before = text.slice(i > 0 ? found[i - 1].index + found[i - 1][0].length : 0, m.index).split(/[.;,\n]|\s[-–•]\s/).pop() ?? ''
    // «En acciones, 100 €» o «colchón: 282 €»: lo dice antes del importe.
    const kind = /(?:^|\s)(?:en|para|de|colchon|emergencia)\b[^€]*$|:\s*$/.test(before) && firstKind(before) ? firstKind(before) : firstKind(after)
    const cents = Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
    if (kind && cents > 0 && !parts.some((p) => p.kind === kind && p.cents === cents)) parts.push({ kind, cents })
  })
  return parts
}

export function reviewUserPlan(message: string, decision: AxisDecision, plan: AllocationPlan): UserPlanReview | null {
  const parts = userPlanParts(message)
  const kinds = new Set(parts.map((p) => p.kind))
  if (kinds.size < 2 || !(kinds.has('fund') || kinds.has('risky') || kinds.has('safe')) || decision.level === 'none') return null
  const sum = (k: UserPlanKind) => parts.reduce((t, p) => t + (p.kind === k ? p.cents : 0), 0)
  const text = fold(message)
  const points: string[] = []

  const total = parts.reduce((t, p) => t + p.cents, 0)
  const liquid = decision.context.wealth.liquidCents
  if (total > liquid && total - liquid <= total / 100) points.push(`Tu plan suma ${eur(total)} y tienes ${eur(liquid)} líquidos: las cuentas salen casi exactas.`)
  else if (total > liquid) points.push(`Tu plan suma ${eur(total)} y hoy tienes ${eur(Math.max(0, liquid))} líquidos: te faltan ${eur(total - Math.max(0, liquid))}. Ajusta la parte de invertir, no el colchón.`)
  else points.push(`Tu plan suma ${eur(total)} y tienes ${eur(liquid)} líquidos: las cuentas salen${liquid - total > 0 ? ` y te quedan ${eur(liquid - total)}` : ''}.`)

  if (plan.cushion) {
    const target = plan.cushion.targetCents
    const own = sum('cushion')
    if (own >= target) points.push(`El colchón de ${eur(own)} está bien: Finax te pide ${eur(target)}.`)
    else if (own > 0) points.push(`El colchón de ${eur(own)} se queda corto: Finax te pide ${eur(target)}. Eso va antes que invertir.`)
    else points.push(`Falta el colchón: Finax te pide ${eur(target)}, y eso va antes que invertir.`)
  }
  if (sum('spend') > 0) points.push(`Los ${eur(sum('spend'))} para gastos, en la cuenta o en ahorro seguro: es dinero que vas a usar.`)

  const fund = sum('fund')
  const risky = sum('risky')
  const invested = planInvestment(plan)
  const invests = invested.monthlyCents > 0 || invested.lumpCents > 0
  if (fund + risky > 0 && !invests) points.push(planProtectsMoney(plan) ? 'Hoy tu plan de Finax no invierte: mira en «Tu plan» qué va antes.' : 'Finax todavía no sabe si te toca invertir: le faltan datos o tu perfil.')
  if (fund > 0 && invests) {
    const mix = invested.lumpMix.length > 0 ? invested.lumpMix : invested.monthlyMix
    const picks = plan.steps.map((s) => stepPicks(s, plan)).find((p) => p.length > 0) ?? []
    points.push(
      `Los ${eur(fund)} en fondos encajan con tu plan, con esta mezcla: ${mix.map((p) => `${p.pct} % en ${p.label.toLowerCase()}`).join(' y ')}.${picks.length > 0 ? ` Finax elegiría: ${picks.map((p) => productLine(p.pick)).join('; ')}.` : ''}`,
    )
    if (/\bsector(?:es)?\b/.test(text)) points.push('No hace falta repartir por sectores: un fondo mundial ya los lleva todos, y elegir dos o tres es apostar por ellos.')
  }
  if (risky > 0) {
    const share = Math.round((risky / (risky + fund + sum('safe'))) * 100)
    const planRisky = [...invested.lumpMix, ...invested.monthlyMix].some((p) => p.key === 'risky')
    points.push(
      planRisky
        ? `Los ${eur(risky)} en acciones son el ${share} % de lo que invertirías; el tope de tu plan es el ${RISKY_MAX_PCT} %.`
        : `Los ${eur(risky)} en acciones (el ${share} % de lo que invertirías) no están en tu plan: Finax solo pone parte arriesgada, y como mucho el ${RISKY_MAX_PCT} %, con experiencia, perfil dinámico y una base de unos ${eur(RISKY_MIN_BASE_CENTS)}. Si quieres probar igualmente, es decisión tuya: que sea dinero que puedas perder entero, y mejor menos.`,
    )
    if (fund > 0) points.push('El fondo no asegura lo que pongas en acciones: si la bolsa cae, lo normal es que bajen los dos a la vez.')
  }
  return { parts, points }
}

export const userPlanForPrompt = (r: UserPlanReview) => ({
  revision_de_finax: r.points,
  como_usarlo: 'El usuario ha propuesto su propio plan. Contéstale parte por parte con esta revisión, sin saltarte ningún aviso ni añadir cifras o productos: di qué está bien, qué cambiarías y por qué. No digas solo que «tiene sentido».',
})

export function userPlanFigures(r: UserPlanReview | null): AllowedFigure[] {
  return (r?.points ?? []).flatMap((t) =>
    extractFigures(t).flatMap((f): AllowedFigure[] => {
      const n = Number(f.key.slice(2))
      if (f.kind === 'money') return [{ key: f.key, kind: 'money', cents: Math.round(n * 100), text: f.raw.trim(), label: 'Revisión de tu plan', source: 'decision-text' }]
      if (f.kind === 'percent' || f.kind === 'count') return [{ key: f.key, kind: f.kind, value: n, text: f.raw.trim(), label: 'Revisión de tu plan', source: 'decision-text' }]
      return []
    }),
  )
}

export const userPlanLocalReply = (r: UserPlanReview): string => `He comparado tu plan con el de Finax, parte por parte:\n\n${r.points.map((p) => `- ${p}`).join('\n')}\n\nEs una orientación con reglas fijas: invertir puede hacerte perder dinero.`
