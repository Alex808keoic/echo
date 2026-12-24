/**
 * Prompt conversacional de AXIS.
 *
 * El modelo NO recibe solo el mensaje del usuario: recibe un contexto
 * estructurado en cuatro niveles que nunca se mezclan:
 *
 *   DATOS ACTUALES        verdad objetiva calculada por Finax (+ señales, + mercado)
 *   MEMORIA               lo que el usuario aceptó que AXIS recordara (+ conclusiones previas)
 *   CONVERSACIÓN ACTUAL   resumen de lo antiguo + últimos mensajes
 *   CONSULTA ACTUAL       el mensaje que acaba de escribir
 *
 * El prompt de sistema (`AXIS_CHAT_SYSTEM_PROMPT`, ensamblado por bloques en
 * lib/axis/prompts) es estable (cacheable); todo lo variable va en el mensaje
 * de usuario como JSON.
 */
import { detectSignals } from '../rules'
import { decide } from '../core/decision'
import { chatPlanOf, planForPrompt } from '../plan/chat'
import { coachingTone, TONE_GUIDE } from '../coaching'
import { chatGuideOf, guideForPrompt } from '../guide/chat'
import { chatSeasonOf, SEASON_QUESTION, seasonForCompactPrompt, seasonForPrompt } from './season'
import { chatPanoramaOf, panoramaForPrompt } from './market-panorama'
import { profileFromMemory, reconcileProfile } from '../profile/derive'
import { AXIS_CHAT_SYSTEM_PROMPT } from '../prompts'
import type { AIRequest } from '../ai/provider'
import type { FinancialContext, MarketContext, Signal } from '../types'
import { AXIS_CHAT_SCHEMA } from './schema'
import { historyForPrompt } from './financial-history'
import { reviewUserPlan, userPlanForPrompt } from './user-plan'
import { TOOL_REQUEST_SCHEMA, TOOLS_FOR_PROMPT } from './tools'
import type { ChatInput } from './types'

export { AXIS_CHAT_SYSTEM_PROMPT }

/**
 * ¿La conversación va del mercado? Solo entonces viajan «contexto_de_mercado» y
 * «como_van_las_inversiones» (~10.000 caracteres con datos reales): una pregunta
 * corriente pesaba 37.000 y Cloudflare tardaba demasiado y Groq no la admitía
 * (2026-10-25). Se mira el mensaje y los dos últimos de la conversación (para
 * «¿y el oro?»); si no va de mercado y hace falta, el modelo tiene `buscar_mercado`.
 */
export const MARKET_TOPIC =
  /(?<!\p{L})(mercados?|bolsas?|ibex|s&p|nasdaq|msci|[ií]ndices?|cotiza\p{L}*|precios?|sub(e|en|ido|ida|ir[aá]?|iendo)|baj(a|an|ado|ada|ar[aá]?|ando)|ca[ií]d[ao]s?|cae[nr]?|infla\p{L}*|ipc|eur[ií]bor|tipos de inter[eé]s|bce|fed|oro|plata|cobre|petr[oó]leo|brent|gas|materias primas|bitcoin|ether\p{L}*|cripto\p{L}*|vivienda|bonos?|letras|dep[oó]sitos?|rentabilidad\p{L}*|c[oó]mo (va|van|est[aá]n?)|noticias?|econom[ií]a|recesi[oó]n|crisis|guerra|aranceles?|d[oó]lar)(?!\p{L})/iu

function talksAboutMarket(message: string, conversation: ChatInput['conversation']): boolean {
  const text = [message, ...conversation.recent.slice(-2).map((m) => m.text)].join('\n')
  return MARKET_TOPIC.test(text) || SEASON_QUESTION.test(text)
}

/**
 * Mismo contexto mínimo que el análisis: sin la serie diaria (abulta y no
 * aporta a la conversación). `historyDays` sale de `quality`, que conserva el
 * valor real aunque el transporte ya no envíe `flows.history`.
 */
function minimalContext(ctx: FinancialContext) {
  // `closedMonths` es dato interno de las previsiones: el modelo no lo recibe como cifra.
  const { history: _history, closedMonths: _closed, ...flows } = ctx.flows
  void _history
  void _closed
  return { ...ctx, flows: { ...flows, historyDays: ctx.quality.historyDays } }
}

function withoutAssetIndicators(market: MarketContext): MarketContext {
  const { assetIndicators: _assets, ...rest } = market
  void _assets
  return rest
}

function signalSummary(signals: Signal[]) {
  return signals.map(({ id, priority, fact, interpretation }) => ({ id, priority, fact, interpretation }))
}

/** Esquema de la PRIMERA llamada con consultas (parte 4c): el de siempre más «consulta». */
export const AXIS_CHAT_TOOL_SCHEMA = {
  ...AXIS_CHAT_SCHEMA,
  properties: { ...AXIS_CHAT_SCHEMA.properties, consulta: TOOL_REQUEST_SCHEMA },
  required: [...AXIS_CHAT_SCHEMA.required, 'consulta'],
} as const

/**
 * `tools`: la primera llamada puede pedir UNA consulta (parte 4c). Con
 * `toolResults` (segunda llamada) nunca: van los resultados y el esquema de siempre.
 */
export function buildChatRequest(input: ChatInput, { tools = false }: { tools?: boolean } = {}): AIRequest {
  const { context, market, memory, conversation, message, history, toolResults } = input
  const offerTools = tools && !toolResults
  const signals = detectSignals(context, market ?? null, reconcileProfile(profileFromMemory(memory), context))
  // La misma decisión que el análisis y la validación: de ella salen el plan y el tono.
  const decision = decide({ context, market: market ?? null, memory })
  const guide = chatGuideOf(message, decision, market, input.generic)
  const chatPlan = chatPlanOf(decision, market, input.generic)
  // Si propone su propio plan, su revisión parte por parte (la hace Finax, no el modelo).
  const userPlan = reviewUserPlan(message, decision, chatPlan.plan)
  const marketTopic = talksAboutMarket(message, conversation)
  const panorama = marketTopic ? chatPanoramaOf(market) : null
  const season = marketTopic ? chatSeasonOf(market) : null
  const epoca = season ? { epoca_actual: seasonForPrompt(season, input.generic) } : {}
  const payload = {
    datos_actuales: {
      contexto_financiero: minimalContext(context),
      senales_detectadas_por_finax: signalSummary(signals),
      // Los indicadores de las familias van resumidos en «como_van_las_inversiones»: no se mandan dos veces.
      ...(market && marketTopic ? { contexto_de_mercado: withoutAssetIndicators(market) } : {}),
      // Cómo van las familias de inversión, calculado por Finax (solo si hay datos de bonos, materias, vivienda o cripto).
      ...(panorama ? { como_van_las_inversiones: panoramaForPrompt(panorama) } : {}),
      // En qué época estamos (reglas fijas de Finax) y qué pasó en otras parecidas.
      ...epoca,
      // Movimientos reales ya resumidos por Finax: para preguntas sobre meses anteriores o el mayor gasto.
      ...(history ? { historico_de_movimientos: historyForPrompt(history) } : {}),
      // Plan de reparto de Finax (fase 2d): recalculado aquí con los mismos datos; ningún dato nuevo.
      plan_de_reparto: planForPrompt(chatPlan),
      // Tono de coach decidido por Finax (coaching.ts), no por el modelo.
      tono_sugerido: TONE_GUIDE[coachingTone(decision).tone],
    },
    memoria: {
      memorias_del_usuario: memory?.userMemories ?? [],
      conclusiones_anteriores: memory?.previousConclusions ?? [],
    },
    conversacion_actual: {
      resumen_de_lo_anterior: conversation.summary,
      ultimos_mensajes: conversation.recent,
    },
    consulta_actual: message,
    // Guía para invertir: solo si el mensaje nombra tipos de producto (información general y encaje con su plan).
    ...(guide ? { guia_para_invertir: guideForPrompt(guide) } : {}),
    ...(userPlan ? { plan_que_propone: userPlanForPrompt(userPlan) } : {}),
    ...(offerTools ? { consultas_disponibles: TOOLS_FOR_PROMPT } : {}),
    ...(toolResults ? { resultados_de_consultas: toolResults.map((r) => ({ consulta: r.consulta, resultado: r.resultado })) } : {}),
  }
  // Versión reducida para el fallback al que la completa no le cabe (Groq gratuito, ~21.000 caracteres): sin
  // histórico, mercado, conversación antigua, conclusiones ni consultas, y la guía sin su historia. Con datos
  // reales la completa pesaba 28.000 y Groq se saltaba: respondía el motor local (2026-11-07).
  const compactGuide = guide ? guideForPrompt(guide) : null
  const compactPayload = {
    datos_actuales: {
      contexto_financiero: payload.datos_actuales.contexto_financiero,
      senales_detectadas_por_finax: payload.datos_actuales.senales_detectadas_por_finax,
      ...(season ? { epoca_actual: seasonForCompactPrompt(season, input.generic) } : {}),
      plan_de_reparto: payload.datos_actuales.plan_de_reparto,
      tono_sugerido: payload.datos_actuales.tono_sugerido,
    },
    memoria: { memorias_del_usuario: payload.memoria.memorias_del_usuario },
    conversacion_actual: { resumen_de_lo_anterior: conversation.summary, ultimos_mensajes: conversation.recent.slice(-2).map((m) => ({ ...m, text: m.text.length > 600 ? `${m.text.slice(0, 600)}…` : m.text })) },
    consulta_actual: message,
    ...(userPlan ? { plan_que_propone: userPlanForPrompt(userPlan) } : {}),
    ...(compactGuide
      ? { guia_para_invertir: { ...compactGuide, tipos: compactGuide.tipos.map(({ historia: _h, como_compararlo: _c, ...t }) => (void _h, void _c, t)) } }
      : {}),
    ...(toolResults ? { resultados_de_consultas: payload.resultados_de_consultas } : {}),
  }
  const intro = 'Responde a «consulta_actual» y devuelve el JSON de la respuesta.\n\n'
  return {
    system: AXIS_CHAT_SYSTEM_PROMPT,
    user: `${intro}${JSON.stringify(payload)}`,
    schema: (offerTools ? AXIS_CHAT_TOOL_SCHEMA : AXIS_CHAT_SCHEMA) as unknown as Record<string, unknown>,
    compact: { system: AXIS_CHAT_SYSTEM_PROMPT, user: `${intro}${JSON.stringify(compactPayload)}`, schema: AXIS_CHAT_SCHEMA as unknown as Record<string, unknown> },
  }
}
