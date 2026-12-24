/**
 * Route handler de AXIS (servidor).
 *
 *   GET  /api/axis                  → { available, mode }      ¿hay proveedor de IA? · 'legacy' | 'decision-first'
 *   POST /api/axis                  → { analysis }             análisis validado, o error sin detalles técnicos
 *   POST /api/axis  { mode:'chat' } → { reply }                respuesta conversacional validada
 *                                   → { toolRequest }          o UNA consulta a los datos (parte 4c): el
 *                                                              dispositivo la ejecuta y vuelve con { toolResults }
 *
 * Es el único punto donde se usa la clave del proveedor. Nunca devuelve
 * secretos ni trazas; el cliente hace fallback al motor local ante cualquier
 * respuesta que no sea 200. Antes de cada llamada se consume un cupo de la
 * instancia (`consumeInstanceSlot`); agotado el cupo, no se llama al proveedor.
 * El contexto recibido se procesa en la petición y no se persiste.
 */
import { NextResponse } from 'next/server'
import { analysisModeOf, analyzeWithProvider, chatTurnWithProvider, isFinancialContext, readAIServerConfig } from '@/lib/axis/ai/server/analyze'
import { languageModelFromConfig } from '@/lib/axis/language/server'
import { AXIS_AI_LIMITS, consumeInstanceSlot } from '@/lib/axis/ai/server/limits'
import { AIProviderError } from '@/lib/axis/ai/provider'
import { isChatPayload } from '@/lib/axis/chat/validate'
import { isChatFinancialHistory } from '@/lib/axis/chat/financial-history'
import { isChatToolResults, TOOL_LIMITS, type ChatToolResult } from '@/lib/axis/chat/tools'
import type { AxisMemory, MarketContext } from '@/lib/axis/types'
import { withAccess } from '@/lib/access/server'

export const runtime = 'nodejs'
/** El chat puede esperar a la IA hasta ~37 s (`CHAT_CHAIN_DEADLINE_MS`); la función necesita algo más. */
export const maxDuration = 60
export const dynamic = 'force-dynamic'

const NO_STORE = { 'cache-control': 'no-store' }

export async function GET() {
  const config = readAIServerConfig()
  return NextResponse.json({ available: languageModelFromConfig(config).available, mode: analysisModeOf(config) }, { headers: NO_STORE })
}

/**
 * Solo con acceso (D-036 de AXIS): sesión de Google y suscripción de Whop (Finax o el Pack), o la lista
 * blanca. Sin acceso responde 401/403 sin llamar a la IA; el cliente sigue con el motor local. El GET
 * (¿hay IA?) no gasta nada y queda abierto.
 */
export async function POST(request: Request) {
  // Los productos exactos, solo para la cuenta del dueño: lo decide el servidor, nunca lo que mande el navegador.
  return withAccess(request, (verdict) => answer(request, !verdict.owner))
}

async function answer(request: Request, generic: boolean): Promise<Response> {
  const config = readAIServerConfig()
  const model = languageModelFromConfig(config)
  if (!model.available) return NextResponse.json({ error: 'ai-unavailable' }, { status: 503, headers: NO_STORE })

  let text: string
  try {
    text = await request.text()
  } catch {
    return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
  }
  if (text.length > AXIS_AI_LIMITS.MAX_CONTEXT_CHARS) return NextResponse.json({ error: 'too-large' }, { status: 413, headers: NO_STORE })
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
  }
  const rec = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}

  const context = rec.context
  if (!isFinancialContext(context)) return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
  const memory = typeof rec.memory === 'object' && rec.memory !== null ? (rec.memory as AxisMemory) : undefined
  const market = typeof rec.market === 'object' && rec.market !== null ? (rec.market as MarketContext) : null
  const chat = rec.mode === 'chat' ? (isChatPayload(rec) ? rec : null) : null
  if (rec.mode === 'chat' && !chat) return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
  const mode = analysisModeOf(config)
  // Decision First: sin datos no hay decisión que expresar; no se consume cupo ni se llama al modelo.
  if (!chat && mode === 'decision-first' && context.quality.level === 'none') {
    return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
  }

  // Límite de la instancia: se consume ANTES de llamar; si no hay cupo, no hay llamada.
  const slot = consumeInstanceSlot()
  if (!slot.allowed) {
    // Sin traza, un 429 propio es indistinguible de uno del proveedor. El motivo no lleva datos del usuario.
    console.warn('[axis] sin cupo de la instancia:', slot.reason)
    return NextResponse.json({ error: 'rate-limited' }, { status: 429, headers: NO_STORE })
  }

  try {
    if (chat) {
      // Histórico compacto: solo si tiene la forma y los límites esperados; si no, el chat sigue sin él.
      const history = isChatFinancialHistory(rec.history) ? rec.history : undefined
      // Resultado de la consulta que pidió el modelo (parte 4c): solo si tiene la forma y los límites esperados.
      if (rec.toolResults !== undefined && !isChatToolResults(rec.toolResults)) return NextResponse.json({ error: 'bad-request' }, { status: 400, headers: NO_STORE })
      const toolResults = rec.toolResults as ChatToolResult[] | undefined
      // Cuántas consultas le quedan al modelo: nunca más del tope, lo mande quien lo mande.
      const toolsLeft = typeof rec.toolsLeft === 'number' && Number.isInteger(rec.toolsLeft) ? Math.min(Math.max(0, rec.toolsLeft), TOOL_LIMITS.MAX_ROUNDS) : undefined
      const turn = await chatTurnWithProvider(model, { context, market, memory, conversation: chat.conversation, message: chat.message, history, generic, ...(toolResults ? { toolResults } : {}), ...(toolsLeft !== undefined ? { toolsLeft } : {}) }, request.signal)
      return NextResponse.json(turn, { headers: NO_STORE })
    }
    const analysis = await analyzeWithProvider(model, context, memory, request.signal, market, mode)
    return NextResponse.json({ analysis }, { headers: NO_STORE })
  } catch (error) {
    // Clasificación sin detalles: el cliente solo necesita saber que debe usar el motor local.
    const status = error instanceof AIProviderError && error.kind === 'rate-limit' ? 429 : 502
    console.warn('[axis] fallback al motor local:', error instanceof Error ? error.message : 'error desconocido')
    return NextResponse.json({ error: 'ai-failed', failure: failureOf(error) }, { status, headers: NO_STORE })
  }
}

/**
 * Tipo de fallo para diagnosticar desde fuera, sin datos del usuario ni del
 * proveedor: la clase de error y, si la respuesta no pasó las comprobaciones,
 * qué invariantes falló (nombres fijos, p. ej. «figures»).
 */
function failureOf(error: unknown): string {
  if (!(error instanceof AIProviderError)) return error instanceof Error && error.name === 'AbortError' ? 'aborted' : 'unknown'
  const m = /\(([a-z0-9_, -]+)\)(?: \[(.*)\])?$/i.exec(error.message)
  return m && error.kind === 'malformed' ? `malformed: ${m[1]}${m[2] ? ` [${m[2]}]` : ''}`.slice(0, 400) : error.kind
}
