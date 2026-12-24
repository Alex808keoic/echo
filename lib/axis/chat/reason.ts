/**
 * El porqué de una opinión a secas (2026-12-24). La IA a veces contesta «yo no lo haría» y nada más, aunque se le pide
 * que lo explique. Si habla de invertir o de ahorrar, el dispositivo añade el motivo que ya sabe Finax: qué va antes en
 * su plan y, si nombra algo muy arriesgado, que lo es. Sin otra llamada a la IA. Ante la duda, no se toca nada.
 */
import { decide } from '../core/decision'
import { chatGuideOf } from '../guide/chat'
import { chatPlanOf, firstSentences } from '../plan/chat'
import { planProtectsMoney } from '../plan/allocation'
import { describeStep, durationText } from '../plan/describe'
import { formatCents } from '../../money'
import { hasOwnFigure } from './said-figures'
import type { ChatInput } from './types'

/** Más larga que esto, ya ha explicado algo. */
const MAX_BARE_CHARS = 170
/** «Yo no lo haría», «yo priorizaría…»: da su opinión. */
const STANCE = /(?<!\p{L})yo(?!\p{L})[^.!?]*\p{L}r[ií]a(?!\p{L})/iu
const ABOUT_MONEY = /(?<!\p{L})(?:inver[st]\p{L}*|inviert\p{L}*|bolsa|cripto\p{L}*|bitcoin|fondos?|etfs?|acciones|ahorr\p{L}*|colch[oó]n)(?!\p{L})/iu

export function withReason(reply: string, input: ChatInput): string {
  const text = reply.trimEnd()
  if (text.length > MAX_BARE_CHARS || text.endsWith('?') || !STANCE.test(text) || hasOwnFigure(text, input.message) || !ABOUT_MONEY.test(`${input.message}\n${text}`)) return reply
  const decision = decide({ context: input.context, market: input.market ?? null, memory: input.memory })
  const { plan } = chatPlanOf(decision, input.market, input.generic)
  const type = chatGuideOf(input.message, decision, input.market, input.generic)?.types[0]
  const why: string[] = []
  if (type?.risk === 'muy-alto') why.push(`«${type.name}» es de riesgo muy alto: puedes perder gran parte de lo que pongas.`)
  const step = planProtectsMoney(plan) ? plan.steps[0] : undefined
  if (step?.kind === 'fill-cushion' && !step.starter)
    why.push(`A tu colchón aún le faltan ${formatCents(step.remainingCents)}: ${step.months === 1 ? 'más o menos' : 'unos'} ${durationText(step.months)} a tu ritmo de ahorro. Sin él, un imprevisto te obligaría a sacar lo invertido, quizá en un mal momento.`)
  else if (step) {
    const { title, detail } = describeStep(step, plan, input.context.objectives)
    why.push(`Lo primero de tu plan: ${title.replace(/^Primero, /, '').replace(/^\p{Lu}/u, (c) => c.toLowerCase())}. ${firstSentences(detail ?? '', 200)}`.trimEnd())
  }
  return why.length > 0 ? `${text}\n\n${why.join(' ')}` : reply
}
