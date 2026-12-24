/**
 * «Que aprenda de ti» (2026-12-24). Pura. Si el plan lleva `SKIP_MONTHS` meses cerrados seguidos pidiendo invertir y no
 * hay rastro de que lo hicieras, no sirve de nada repetirlo: se pregunta por qué y se propone algo realista.
 *
 * Rastro = marcaste invertir o apartar en «Tu decisión del mes», o hay una inversión con fecha de ese mes. Lo que
 * respondas de importe se guarda como dato del perfil (`investCap`) y el plan no vuelve a pedirte más; la respuesta se
 * apunta en el mes (`investAnswer`) para no volver a preguntar hasta que pasen otros `SKIP_MONTHS` meses.
 */
import { formatCents } from '../../money'
import type { MemoryProposal } from '../chat/types'
import { monthKeyOf } from '../context'
import { isInvestCheck } from './pot'

export const SKIP_MONTHS = 3

export const INVEST_ANSWERS = ['less', 'how', 'pause', 'forgot', 'did'] as const
export type InvestAnswer = (typeof INVEST_ANSWERS)[number]

export interface HabitMonth {
  /** `YYYY-MM` */
  key: string
  done: readonly string[]
  planned?: { investCents: number }
  investAnswer?: InvestAnswer
}

export interface SkippedInvesting {
  /** Meses seguidos sin rastro, del más antiguo al más reciente. */
  months: string[]
  /** Lo que pedía el plan el último de esos meses. */
  proposedCents: number
  /** Importes más realistas que ofrecer. */
  options: number[]
}

/** La mitad y la cuarta parte, redondeadas a algo fácil de recordar. */
export function realisticAmounts(proposedCents: number): number[] {
  const step = proposedCents >= 4_000 ? 500 : 100
  const amounts = [2, 4].map((d) => Math.round(proposedCents / d / step) * step)
  return [...new Set(amounts)].filter((c) => c >= 100 && c < proposedCents)
}

/** `investingNow`: el plan de hoy sigue pidiendo invertir cada mes; si no, no hay nada que preguntar. */
export function skippedInvesting(months: readonly HabitMonth[], positionDates: readonly string[], asOf: string, investingNow: boolean): SkippedInvesting | null {
  if (!investingNow) return null
  const byKey = new Map(months.map((m) => [m.key, m]))
  if (byKey.get(monthKeyOf(asOf, 0))?.investAnswer) return null
  const keys = Array.from({ length: SKIP_MONTHS }, (_, i) => monthKeyOf(asOf, i - SKIP_MONTHS))
  for (const key of keys) {
    const m = byKey.get(key)
    if (!m || (m.planned?.investCents ?? 0) <= 0 || m.investAnswer || m.done.some(isInvestCheck) || positionDates.some((d) => d.startsWith(key))) return null
  }
  // Ya ha invertido este mes: va por buen camino.
  if (positionDates.some((d) => d.startsWith(asOf.slice(0, 7))) || byKey.get(asOf.slice(0, 7))?.done.some(isInvestCheck)) return null
  const proposedCents = byKey.get(keys[keys.length - 1])!.planned!.investCents
  return { months: keys, proposedCents, options: realisticAmounts(proposedCents) }
}

/** Lo que se guarda al decir cuánto puedes de verdad; 0 = por ahora, nada. Sustituye al anterior. */
export function investCapProposal(cents: number): MemoryProposal {
  return {
    content: cents > 0 ? `Puede invertir de verdad como mucho ${formatCents(cents)} al mes.` : 'Por ahora prefiere no invertir.',
    category: 'preference',
    importance: 'high',
    confidence: 1,
    replacesId: null,
    fact: { kind: 'investCap', cents },
    origin: 'manual',
  }
}

export const INVEST_ANSWER_LABEL: Record<Exclude<InvestAnswer, 'less'>, string> = {
  how: 'No sé cómo o aún no tengo cuenta',
  forgot: 'Se me olvida',
  did: 'Sí lo hago, pero no lo apunto',
  pause: 'Prefiero no invertir por ahora',
}

/** Qué hacer con cada respuesta, en una o dos frases. */
export function answerAdvice(answer: InvestAnswer, minor: boolean): string {
  switch (answer) {
    case 'less':
      return 'Hecho: tu plan ya no te pedirá más que eso. Poco y todos los meses vale más que mucho y nunca.'
    case 'pause':
      return 'De acuerdo: tu plan no te pedirá invertir. Ese dinero, mejor en una cuenta que pague intereses. Puedes cambiarlo cuando quieras.'
    case 'how':
      return minor
        ? 'Lo primero es la cuenta, y la abren tus padres o tutores: díselo esta semana. Los pasos están en «Paso a paso». Hasta entonces, aparta el dinero para no gastarlo.'
        : 'Lo primero es abrir la cuenta: se hace desde el móvil en un rato. En «Paso a paso» tienes qué comprar y por qué. Hasta entonces, aparta el dinero para no gastarlo.'
    case 'forgot':
      return 'Hazlo el mismo día que cobras, antes de gastar nada. Si tu plataforma lo permite, programa la aportación y ya no dependerá de tu memoria.'
    case 'did':
      return 'Perfecto. Márcalo en «Tu decisión del mes» o apúntalo en Inversiones: así tu plan sabe que ese dinero ya está trabajando.'
  }
}
