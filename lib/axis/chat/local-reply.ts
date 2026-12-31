/**
 * Respuesta local de la conversación (sin IA).
 *
 * Cuando la IA no está disponible, falla, no hay conexión o no hay cupo,
 * AXIS no finge: responde con el motor local de reglas y lo dice. No
 * interpreta la pregunta (no hay modelo de lenguaje): ofrece la lectura
 * determinista de los datos actuales. Nunca usa la memoria como dato; solo
 * aplica el perfil que el usuario declaró (`profileFromMemory`), como el análisis.
 */
import { analyzeLocally, LOCAL_RULES_ENGINE_INFO } from '../local-engine'
import { profileFromMemory } from '../profile/derive'
import { decide } from '../core/decision'
import { chatPlanOf, planLocalReply, PLAN_QUESTION } from '../plan/chat'
import { chatSeasonOf, SEASON_QUESTION, seasonLocalReply } from './season'
import { reviewUserPlan, userPlanLocalReply } from './user-plan'
import { calcLocalReply, explains } from './calc'
import { coachingTone, TONE_OPENER } from '../coaching'
import { chatGuideOf, guideLocalReply } from '../guide/chat'
import { moneyCardsFor } from '../guide/money-cards'
import type { ChatInput, ChatReply, FallbackReason } from './types'

const REASON_INTRO: Record<FallbackReason, string> = {
  unavailable: 'Ahora mismo no tengo IA disponible, así que no puedo razonar sobre tu pregunta ni usar lo que me has contado.',
  offline: 'Sin conexión no puedo razonar sobre tu pregunta ni usar lo que me has contado.',
  'rate-limited': 'He agotado por ahora el cupo de consultas con IA; no puedo razonar sobre tu pregunta ni usar lo que me has contado.',
  error: 'No he podido completar la consulta con IA; no puedo razonar sobre tu pregunta ni usar lo que me has contado.',
  'no-data': 'Todavía no tengo datos suficientes para razonar sobre tu situación.',
}

export function composeLocalReply(input: ChatInput, reason: FallbackReason, now: Date = new Date()): ChatReply {
  const result = analyzeLocally({ context: input.context, market: input.market ?? null, profile: profileFromMemory(input.memory) }, now)
  const base = { confidence: 'baja' as const, memoryProposal: null, engine: LOCAL_RULES_ENGINE_INFO, fallbackReason: reason, generatedAt: now.toISOString() }

  if (result.status === 'no-analysis') {
    const needs = result.needs.map((n) => n.label.toLowerCase()).join(', ')
    return {
      ...base,
      text: `${REASON_INTRO['no-data']} ${result.message}${needs ? `\n\nPara empezar necesito: ${needs}.` : ''}`,
      nextStep: result.nextStep,
    }
  }

  const decision = decide({ context: input.context, market: input.market ?? null, memory: input.memory })
  // Ha propuesto su propio plan: se revisa parte por parte, con las mismas reglas que usa la IA.
  const userPlan = reviewUserPlan(input.message, decision, chatPlanOf(decision, input.market, input.generic).plan)
  if (userPlan) return { ...base, text: `Ahora no puedo usar la IA, pero esto sí lo sé calcular. ${userPlanLocalReply(userPlan)}`, nextStep: { label: 'Ver tu plan', to: 'plan' } }

  // Una cuenta clara («¿me compro unas zapatillas de 120 €?»): ya la ha hecho Finax en el dispositivo.
  const calcs = (input.toolResults ?? []).filter(explains)
  if (calcs.length > 0) return { ...base, text: `Ahora no puedo usar la IA, pero esto sí lo sé calcular.\n\n${calcLocalReply(calcs)}`, nextStep: { label: 'Ver tu plan', to: 'plan' } }

  // Cómo está el mundo o la economía: la época, que también sale de reglas fijas.
  const season = SEASON_QUESTION.test(input.message) ? chatSeasonOf(input.market) : null
  if (season) return { ...base, text: `Ahora no puedo usar la IA, pero esto sí lo sé. ${seasonLocalReply(season, input.generic)}` }

  // Dinero del día a día: la ficha contesta sola. Un aviso (estafas, apuestas) va antes que la guía y el plan.
  const [card] = moneyCardsFor(input.message)
  const cardReply = () => ({ ...base, text: `Ahora no puedo usar la IA para mirar tu caso, pero esto sí lo sé. ${card.text}` })
  if (card?.warning) return cardReply()

  // Preguntas sobre un tipo de producto: la guía para invertir y su encaje con el plan (antes que el plan).
  const guide = chatGuideOf(input.message, decision, input.market, input.generic)
  if (guide) return { ...base, text: `${REASON_INTRO[reason]}\n\n${guideLocalReply(guide)}`, nextStep: { label: 'Ver la guía para invertir', to: 'guia' } }

  // Con deudas propias, manda el plan, que ya sabe cuáles son.
  if (card && card.id !== 'deudas') return cardReply()

  // Preguntas sobre qué hacer con el dinero: el plan de reparto (determinista, como en «Tu plan»).
  if (PLAN_QUESTION.test(input.message)) {
    const plan = chatPlanOf(decide({ context: input.context, market: input.market ?? null, memory: input.memory }), input.market, input.generic)
    return { ...base, text: `${REASON_INTRO[reason]}\n\n${planLocalReply(plan)}`, nextStep: { label: 'Ver tu plan', to: 'plan' } }
  }

  const { headline, interpretation, recommendation, conclusion } = result.analysis
  // Tono de coach (coaching.ts): la misma decisión que usa el chat con IA.
  const opener = TONE_OPENER[coachingTone(decide({ context: input.context, market: input.market ?? null, memory: input.memory })).tone]
  const parts = [
    `${REASON_INTRO[reason]} Con mis reglas locales, esto es lo que veo hoy en tus datos:`,
    ...(opener ? [opener] : []),
    `${headline.replace(/[.!?]$/, '')}. ${interpretation.summary}`,
    recommendation ? `${recommendation.what} ${recommendation.why}` : conclusion.summary,
  ]
  return { ...base, text: parts.join('\n\n'), nextStep: recommendation?.nextStep ?? conclusion.nextStep }
}
