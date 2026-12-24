import { formatCents } from '../../money'
import 'fake-indexeddb/auto'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { AI_ENGINE_INFO } from '../ai-engine'
import { chatWithProvider } from '../ai/server/analyze'
import { AXIS_AI_LIMITS } from '../ai/server/limits'
import { contextForRequest } from '../ai/browser-transport'
import { browserChatTransport } from '../chat/browser-transport'
import { ChatTransportError, createChatEngine, type ChatPhase, type ChatTransport } from '../chat/engine'
import { appendMessage, compact, EMPTY_CONVERSATION, windowForModel } from '../chat/history'
import { composeLocalReply } from '../chat/local-reply'
import { applyProposal, isSavableProposal, memoriesForModel, trimMemories } from '../chat/memory'
import { AXIS_CHAT_SYSTEM_PROMPT, buildChatRequest } from '../chat/prompt'
import { looksLikeSecret } from '../chat/secrets'
import { CHAT_LIMITS, type ChatInput, type ChatMessage, type ChatReply, type ConversationState, type MemoryProposal, type UserMemory } from '../chat/types'
import { isChatPayload, isChatReply, parseChatReply } from '../chat/validate'
import { isFinancialContext } from '../ai/server/analyze'
import type { MarketAIProvider } from '../../ai/providers/types'
import { config, healthyMovements, NOW, objective, snapshot, TODAY } from './fixtures'
import { db } from '../../db/db'
import { listUserMemories, resolveMemoryProposal, saveAcceptedProposal } from '../../db/axis-memories'

/* --------------------------------- helpers -------------------------------- */

function context(opts: { demo?: boolean; empty?: boolean; initial?: number } = {}) {
  return buildFinancialContext(
    snapshot({
      config: config(opts.initial ?? 150_000, opts.demo ?? false),
      movements: opts.empty ? [] : healthyMovements(),
      objectives: opts.empty ? [] : [objective({ name: 'Viaje', targetCents: 100_000, currentCents: 30_000 })],
    }),
    TODAY,
  )
}

function input(message = '¿Cómo ves mi situación este mes?', overrides: Partial<ChatInput> = {}): ChatInput {
  return { context: context(), market: null, conversation: { summary: null, recent: [] }, message, ...overrides }
}

function memory(id: string, content: string, overrides: Partial<UserMemory> = {}): UserMemory {
  const t = Date.parse('2026-09-01T10:00:00Z')
  return { id, content, category: 'constraint', importance: 'high', confidence: 0.9, source: 'conversation', createdAt: t, updatedAt: t, ...overrides }
}

/** Una respuesta válida tal y como la devolvería el proveedor (sin engine/generatedAt). */
function validAIOutput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply: 'Este mes ahorras 1.300,00 € de 2.000,00 € de ingresos.\n\nYo no cambiaría nada todavía.',
    confidence: 'media',
    nextStep: null,
    memoryProposal: null,
    ...overrides,
  }
}

/** Lo que el servidor devuelve en `{ reply }`: la salida cruda ya validada por `parseChatReply` (con engine/generatedAt). */
function serverReply(overrides: Record<string, unknown> = {}): ChatReply {
  return parseChatReply({ ...validAIOutput(overrides), engine: { ...AI_ENGINE_INFO, label: 'IA de AXIS (groq:openai/gpt-oss-20b)' }, generatedAt: NOW.toISOString() })
}

function transport(overrides: Partial<ChatTransport> = {}): ChatTransport & { calls: number; last?: ChatInput } {
  const t = {
    calls: 0,
    last: undefined as ChatInput | undefined,
    isAvailable: async () => true,
    ask: async (i: ChatInput) => {
      t.calls++
      t.last = i
      return serverReply()
    },
    ...overrides,
  }
  return t
}

function msg(role: ChatMessage['role'], text: string, i: number): ChatMessage {
  return { id: `m${i}`, role, text, createdAt: Date.parse('2026-09-15T10:00:00Z') + i }
}

/* ------------------------------ 1. conversación --------------------------- */

describe('AXIS conversación · básica', () => {
  it('responde con la IA, valida la salida y marca el motor', async () => {
    const t = transport()
    const phases: ChatPhase[] = []
    const engine = createChatEngine({ transport: t, onPhase: (p) => phases.push(p) })
    const reply = await engine.ask(input())
    assert.equal(t.calls, 1)
    assert.equal(reply.engine.id, 'external-ai')
    assert.equal(reply.engine.isAI, true)
    assert.equal(reply.fallbackReason, undefined)
    assert.match(reply.text, /ahorras 1.300,00 €/)
    assert.equal(reply.confidence, 'media')
    assert.deepEqual(phases, ['analyzing', 'responding'], 'las fases reflejan trabajo real')
  })

  it('la disponibilidad se comprueba una vez por motor', async () => {
    let checks = 0
    const t = transport({
      isAvailable: async () => {
        checks++
        return true
      },
    })
    const engine = createChatEngine({ transport: t })
    await engine.ask(input())
    await engine.ask(input('¿Y mis objetivos?'))
    assert.equal(checks, 1)
    assert.equal(t.calls, 2)
  })
})

/* -------------------------- 2. contexto financiero ------------------------ */

describe('AXIS conversación · contexto', () => {
  it('envía los cuatro niveles separados y las cifras reales de Finax', () => {
    const memories = memoriesForModel([memory('m1', 'Quiere mantener 200 € de liquidez mínima.')])
    const req = buildChatRequest(
      input('¿Puedo invertir 100 €?', {
        memory: { userMemories: memories, previousConclusions: [{ generatedAt: '2026-09-01T00:00:00.000Z', summary: 'Lectura anterior' }] },
        conversation: { summary: 'Usuario: quiero ahorrar', recent: [{ role: 'user', text: 'Quiero ahorrar 1.000 €' }, { role: 'axis', text: '¿Para qué fecha?' }] },
      }),
    )
    const payload = JSON.parse(req.user.slice(req.user.indexOf('{'))) as Record<string, unknown>
    assert.deepEqual(Object.keys(payload), ['datos_actuales', 'memoria', 'conversacion_actual', 'consulta_actual'])
    const datos = payload.datos_actuales as { contexto_financiero: { wealth: { liquid: string }; flows: Record<string, unknown> }; senales_detectadas_por_finax: unknown[] }
    assert.equal(datos.contexto_financiero.wealth.liquid, formatCents(context().wealth.liquidCents))
    assert.equal('history' in datos.contexto_financiero.flows, false, 'la serie diaria no se envía')
    assert.ok(Array.isArray(datos.senales_detectadas_por_finax))
    const mem = payload.memoria as { memorias_del_usuario: unknown[]; conclusiones_anteriores: unknown[] }
    assert.equal(mem.memorias_del_usuario.length, 1)
    assert.equal(mem.conclusiones_anteriores.length, 1)
    const conv = payload.conversacion_actual as { resumen_de_lo_anterior: string; ultimos_mensajes: unknown[] }
    assert.equal(conv.resumen_de_lo_anterior, 'Usuario: quiero ahorrar')
    assert.equal(conv.ultimos_mensajes.length, 2)
    assert.equal(payload.consulta_actual, '¿Puedo invertir 100 €?')
    assert.equal(req.system, AXIS_CHAT_SYSTEM_PROMPT)
    assert.match(req.system, /NUNCA ejecutas operaciones/)
  })

  it('el motor entrega al transporte el contexto completo, no solo el mensaje', async () => {
    const t = transport()
    await createChatEngine({ transport: t }).ask(input('Hola', { memory: { userMemories: [] } }))
    assert.ok(t.last)
    assert.equal(t.last?.context.asOf, TODAY)
    assert.equal(t.last?.message, 'Hola')
    assert.ok(t.last?.conversation)
  })
})

/* --------------------------- 3–5. memoria (lógica) ------------------------ */

describe('AXIS conversación · memoria', () => {
  const proposal: MemoryProposal = { content: 'Quiere mantener 200 € de liquidez mínima.', category: 'constraint', importance: 'high', confidence: 0.9, replacesId: null }
  let seq = 0
  const newId = () => `id-${++seq}`

  it('aceptada → se crea con todos los campos', () => {
    const out = applyProposal([], proposal, 1_000, newId)
    assert.equal(out.action, 'created')
    const [m] = out.memories
    assert.equal(m.content, proposal.content)
    assert.equal(m.category, 'constraint')
    assert.equal(m.importance, 'high')
    assert.equal(m.confidence, 0.9)
    assert.equal(m.source, 'conversation')
    assert.equal(m.createdAt, 1_000)
    assert.equal(m.updatedAt, 1_000)
    assert.ok(m.id)
  })

  it('rechazada → la lista no cambia (nada se guarda sin aceptación)', async () => {
    if (!db.isOpen()) await db.open()
    await db.axisMemories.clear()
    await saveAcceptedProposal({ ...proposal, content: 'Prefiere no invertir dinero que pueda necesitar este año.' }, 1_000)
    const before = await listUserMemories()
    // Una propuesta que el modelo devuelve queda en la respuesta, no en la memoria.
    const reply = parseChatReply({ ...validAIOutput({ memoryProposal: proposal }), engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() })
    assert.ok(reply.memoryProposal)
    assert.deepEqual(await listUserMemories(), before, 'recibir la propuesta no guarda nada')
    // «No recordar» es el mismo camino que usa la conversación: tampoco guarda nada.
    assert.equal(await resolveMemoryProposal(reply.memoryProposal, false, 2_000), 'rejected')
    assert.deepEqual(await listUserMemories(), before, 'rechazarla no guarda nada')
    // Control: aceptarla sí la guarda (la prueba distingue los dos caminos).
    assert.equal(await resolveMemoryProposal(reply.memoryProposal, true, 3_000), 'accepted')
    assert.equal((await listUserMemories()).length, before.length + 1)
    await db.axisMemories.clear()
  })

  it('actualización → replacesId sustituye la memoria anterior sin duplicar', () => {
    const existing = [memory('a', 'Quiere mantener 200 € de liquidez mínima.')]
    const out = applyProposal(existing, { ...proposal, content: 'Ahora prefiere mantener 100 € de liquidez mínima.', replacesId: 'a' }, 2_000, newId)
    assert.equal(out.action, 'updated')
    assert.equal(out.memories.length, 1)
    assert.equal(out.memories[0].id, 'a')
    assert.match(out.memories[0].content, /100 €/)
    assert.equal(out.memories[0].createdAt, existing[0].createdAt)
    assert.equal(out.memories[0].updatedAt, 2_000)
  })

  it('contenido equivalente → no se duplica', () => {
    const existing = [memory('a', 'Quiere mantener 200 € de liquidez mínima.')]
    const out = applyProposal(existing, { ...proposal, content: '  quiere mantener 200 € de liquidez mínima ' }, 3_000, newId)
    assert.equal(out.action, 'unchanged')
    assert.equal(out.memories.length, 1)
  })

  it('el tope se respeta priorizando importancia y, a igual importancia, actualidad; nada sale en silencio', () => {
    const many = Array.from({ length: CHAT_LIMITS.MAX_MEMORIES + 5 }, (_, i) =>
      memory(`m${i}`, `Nota ${i}`, { importance: i < 3 ? 'low' : 'medium', updatedAt: i }),
    )
    const { kept, evicted } = trimMemories(many)
    assert.equal(kept.length, CHAT_LIMITS.MAX_MEMORIES)
    assert.equal(evicted.length, 5)
    assert.ok(!kept.some((m) => m.importance === 'low'), 'salen primero las menos importantes')
    assert.deepEqual(
      evicted.map((m) => m.id),
      ['m0', 'm1', 'm2', 'm3', 'm4'],
      'después de las low, salen las medium más antiguas',
    )
    assert.deepEqual(trimMemories(many), trimMemories(many), 'determinista')
  })

  it('con el tope lleno, la memoria recién aceptada siempre se conserva y se informa de la expulsada', () => {
    const full = Array.from({ length: CHAT_LIMITS.MAX_MEMORIES }, (_, i) => memory(`h${i}`, `Nota importante ${i}`, { importance: 'high', updatedAt: 100 + i }))
    const out = applyProposal(full, { ...proposal, content: 'Detalle menor que quiere recordar.', importance: 'low' }, 9_999, newId)
    assert.equal(out.action, 'created')
    if (out.action !== 'created') throw new Error('unreachable')
    assert.equal(out.memories.length, CHAT_LIMITS.MAX_MEMORIES)
    assert.ok(out.memories.some((m) => m.content === 'Detalle menor que quiere recordar.'), 'la aceptada no se pierde')
    assert.deepEqual(out.evicted.map((m) => m.id), ['h0'], 'sale la high más antigua, y se informa')
    const below = applyProposal(full.slice(0, 5), { ...proposal, content: 'Otra nota nueva.' }, 9_999, newId)
    if (below.action !== 'created') throw new Error('unreachable')
    assert.deepEqual(below.evicted, [], 'por debajo del tope no se expulsa nada')
  })

  it('la vista para el modelo lleva id, contenido, categoría, importancia y fecha (sin confianza ni timestamps)', () => {
    const [v] = memoriesForModel([memory('a', 'Nota')])
    assert.deepEqual(Object.keys(v), ['id', 'content', 'category', 'importance', 'fecha'])
    assert.equal(v.fecha, '2026-09-01')
  })
})

/* ------------------ 6. memoria contradictoria con FinancialContext -------- */

describe('AXIS conversación · memoria vs. datos', () => {
  it('el prompt fija la precedencia de datos_actuales y la respuesta local usa solo los datos', () => {
    assert.match(AXIS_CHAT_SYSTEM_PROMPT, /manda «datos_actuales»/)
    assert.match(AXIS_CHAT_SYSTEM_PROMPT, /NUNCA fuente de cifras actuales/)
    const ctx = context({ initial: 38_000 })
    const stale = memoriesForModel([memory('a', 'El usuario tiene 500 € de patrimonio.', { category: 'context' })])
    const i = input('¿Cuánto tengo?', { context: ctx, memory: { userMemories: stale } })
    const req = buildChatRequest(i)
    const payload = JSON.parse(req.user.slice(req.user.indexOf('{'))) as { datos_actuales: { contexto_financiero: { wealth: { total: string } } } }
    assert.equal(payload.datos_actuales.contexto_financiero.wealth.total, formatCents(ctx.wealth.totalCents))
    const local = composeLocalReply(i, 'unavailable', NOW)
    assert.doesNotMatch(local.text, /500/, 'el motor local nunca usa la memoria como dato')
  })
})

/* --------------------------- 9. multiturno e historial -------------------- */

describe('AXIS conversación · multiturno', () => {
  it('la ventana enviada conserva los turnos anteriores', async () => {
    let state: ConversationState = EMPTY_CONVERSATION
    state = appendMessage(state, msg('user', 'Quiero ahorrar 1.000 €.', 1))
    state = appendMessage(state, msg('axis', '¿Para qué fecha?', 2))
    state = appendMessage(state, msg('user', 'Para diciembre.', 3))
    const t = transport()
    await createChatEngine({ transport: t }).ask(input('¿Y cuánto tendría que ahorrar al mes?', { conversation: windowForModel(state) }))
    const recent = t.last?.conversation.recent ?? []
    assert.deepEqual(
      recent.map((m) => m.text),
      ['Quiero ahorrar 1.000 €.', '¿Para qué fecha?', 'Para diciembre.'],
    )
  })

  it('compacta lo antiguo en un resumen acotado y limita lo enviado al modelo', () => {
    let state: ConversationState = EMPTY_CONVERSATION
    for (let i = 1; i <= CHAT_LIMITS.MAX_STORED_MESSAGES + 6; i++) {
      state = appendMessage(state, msg(i % 2 ? 'user' : 'axis', `Mensaje número ${i} ${'x'.repeat(200)}`, i))
    }
    assert.equal(state.messages.length, CHAT_LIMITS.MAX_STORED_MESSAGES)
    assert.equal(state.messages[0].text.startsWith('Mensaje número 7'), true)
    assert.ok(state.summary)
    assert.match(state.summary ?? '', /Usuario: Mensaje número 1/)
    assert.match(state.summary ?? '', /AXIS: Mensaje número 6/)
    assert.ok((state.summary ?? '').length <= CHAT_LIMITS.MAX_SUMMARY_CHARS)
    assert.ok(state.summary?.includes('…'), 'cada mensaje resumido se recorta')
    const w = windowForModel(state)
    assert.equal(w.recent.length, CHAT_LIMITS.MAX_RECENT_FOR_MODEL)
    assert.deepEqual(Object.keys(w.recent[0]), ['role', 'text'], 'sin metadatos')
    assert.equal(compact(state), state, 'compactar de nuevo no cambia nada')
  })

  it('el resumen nunca supera el máximo aunque se acumulen muchas conversaciones', () => {
    let state: ConversationState = EMPTY_CONVERSATION
    for (let i = 1; i <= 200; i++) state = appendMessage(state, msg('user', `Mensaje ${i} ${'y'.repeat(300)}`, i))
    assert.ok((state.summary ?? '').length <= CHAT_LIMITS.MAX_SUMMARY_CHARS)
    assert.match(state.summary ?? '', /Mensaje 180/, 'conserva lo más reciente')
    assert.doesNotMatch(state.summary ?? '', /Mensaje 1 /, 'lo más antiguo sale')
  })
})

/* ----------------------- 10–11. fallback local y errores ------------------ */

describe('AXIS conversación · fallback local', () => {
  it('IA no disponible → motor local, sin llamada, sin fingir', async () => {
    const t = transport({ isAvailable: async () => false })
    const reasons: string[] = []
    const reply = await createChatEngine({ transport: t, onFallback: (r) => reasons.push(r) }).ask(input())
    assert.equal(t.calls, 0)
    assert.equal(reply.engine.id, 'local-rules')
    assert.equal(reply.engine.isAI, false)
    assert.equal(reply.fallbackReason, 'unavailable')
    assert.equal(reply.memoryProposal, null)
    assert.match(reply.text, /no tengo IA disponible/)
    assert.match(reply.text, /reglas locales/)
    assert.deepEqual(reasons, ['unavailable'])
  })

  it('sin conexión → motor local sin intentar la IA', async () => {
    const t = transport()
    const reply = await createChatEngine({ transport: t, isOffline: () => true }).ask(input())
    assert.equal(t.calls, 0)
    assert.equal(reply.fallbackReason, 'offline')
    assert.match(reply.text, /Sin conexión/)
  })

  it('error del proveedor (502) → motor local con motivo', async () => {
    const t = transport({
      ask: async () => {
        throw new ChatTransportError('error', 'axis api 502')
      },
    })
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.equal(reply.engine.id, 'local-rules')
    assert.equal(reply.fallbackReason, 'error')
  })

  it('sin cupo (429) → motivo rate-limited', async () => {
    const t = transport({
      ask: async () => {
        throw new ChatTransportError('rate-limited', 'axis api 429')
      },
    })
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.equal(reply.fallbackReason, 'rate-limited')
    assert.match(reply.text, /cupo/)
  })

  it('salida inválida del modelo → la rechaza el servidor (502) y el cliente responde en local', async () => {
    // Servidor: la salida cruda vacía no pasa parseChatReply → la ruta responde 502.
    const provider: MarketAIProvider = {
      id: 'mock',
      model: 'mock',
      completeWithUsage: async () => ({ output: { reply: '' }, usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } }),
      complete: async () => ({ reply: '' }),
    }
    await assert.rejects(() => chatWithProvider(provider, input()), /«reply» está vacío/)
    // Cliente: ese 502 llega como ChatTransportError y acaba en el motor local.
    const t = transport({
      ask: async () => {
        throw new ChatTransportError('error', 'axis api 502')
      },
    })
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.equal(reply.engine.id, 'local-rules')
    assert.equal(reply.fallbackReason, 'error')
  })

  it('un cuerpo 200 sin la forma de ChatReply → el transporte lanza y el motor responde en local', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ reply: { confidence: 'media' } }), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ available: true, mode: 'decision-first' }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    try {
      await assert.rejects(() => browserChatTransport.ask(input(), new AbortController().signal), (e: unknown) => e instanceof ChatTransportError && e.reason === 'error')
      const reply = await createChatEngine({ transport: browserChatTransport }).ask(input())
      assert.equal(reply.engine.id, 'local-rules')
      assert.equal(reply.fallbackReason, 'error')
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('timeout → motor local', async () => {
    const t = transport({
      ask: (_i, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    })
    const reply = await createChatEngine({ transport: t, timeoutMs: 20 }).ask(input())
    assert.equal(reply.engine.id, 'local-rules')
  })

  it('el motor y el transporte nunca exponen secretos ni URLs de proveedores', async () => {
    const t = transport()
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.doesNotMatch(JSON.stringify(reply), /GEMINI|GROQ|api_key|googleapis/i)
  })
})

/* ------------------------- 12. contexto excesivamente grande -------------- */

describe('AXIS conversación · límites de tamaño', () => {
  it('el servidor rechaza mensajes o ventanas fuera de límite', () => {
    const ok = { message: 'Hola', conversation: { summary: null, recent: [] } }
    assert.equal(isChatPayload(ok), true)
    assert.equal(isChatPayload({ ...ok, message: 'x'.repeat(CHAT_LIMITS.MAX_MESSAGE_CHARS + 1) }), false)
    assert.equal(isChatPayload({ ...ok, message: '   ' }), false)
    assert.equal(isChatPayload({ ...ok, conversation: { summary: 'x'.repeat(CHAT_LIMITS.MAX_SUMMARY_CHARS + 1), recent: [] } }), false)
    const tooMany = Array.from({ length: CHAT_LIMITS.MAX_RECENT_FOR_MODEL + 1 }, () => ({ role: 'user', text: 'a' }))
    assert.equal(isChatPayload({ ...ok, conversation: { summary: null, recent: tooMany } }), false)
    assert.equal(isChatPayload({ ...ok, conversation: { summary: null, recent: [{ role: 'system', text: 'a' }] } }), false)
  })

  it('un cuerpo demasiado grande (413) acaba en el motor local', async () => {
    const t = transport({
      ask: async () => {
        throw new ChatTransportError('error', 'axis api 413')
      },
    })
    const reply = await createChatEngine({ transport: t }).ask(input('x'.repeat(CHAT_LIMITS.MAX_MESSAGE_CHARS)))
    assert.equal(reply.engine.id, 'local-rules')
  })

  it('la respuesta del modelo se acota', () => {
    const reply = parseChatReply({ ...validAIOutput({ reply: 'a'.repeat(5_000) }), engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() })
    assert.equal(reply.text.length, CHAT_LIMITS.MAX_REPLY_CHARS)
  })
})

/* --------------------------- 13. sin datos financieros -------------------- */

describe('AXIS conversación · sin datos', () => {
  it('sin movimientos no se llama a la IA y AXIS explica qué necesita', async () => {
    const t = transport()
    const reply = await createChatEngine({ transport: t }).ask(input('¿Cómo voy?', { context: context({ empty: true }) }))
    assert.equal(t.calls, 0)
    assert.equal(reply.engine.id, 'local-rules')
    assert.equal(reply.fallbackReason, 'no-data')
    assert.match(reply.text, /no tengo datos suficientes/i)
    assert.match(reply.text, /Para empezar necesito/)
    assert.ok(reply.nextStep)
  })
})

/* -------------------------- 14. no guardar secretos ----------------------- */

describe('AXIS conversación · secretos', () => {
  it('detecta credenciales, claves, IBAN y tarjetas', () => {
    assert.equal(looksLikeSecret('Mi contraseña del banco es hola123'), true)
    assert.equal(looksLikeSecret('password: abc'), true)
    assert.equal(looksLikeSecret('la api key es AIzaSyD1234567890abcdefghijklmnop'), true)
    assert.equal(looksLikeSecret('token sk-abcdefghijklmnopqrstuvwxyz'), true)
    assert.equal(looksLikeSecret('mi cuenta ES91 2100 0418 4502 0005 1332'), true)
    assert.equal(looksLikeSecret('tarjeta 4111 1111 1111 1111'), true)
    assert.equal(looksLikeSecret('el PIN es 1234'), true)
    assert.equal(looksLikeSecret('Quiere mantener 200 € de liquidez mínima.'), false)
    assert.equal(looksLikeSecret('La clave es ahorrar 150 € al mes hasta diciembre.'), false)
  })

  it('una propuesta con secretos no es guardable y se descarta en la validación del servidor', () => {
    const bad: MemoryProposal = { content: 'Su contraseña del banco es hola123', category: 'context', importance: 'low', confidence: 0.9, replacesId: null }
    assert.equal(isSavableProposal(bad), false)
    const out = applyProposal([], bad, 1, () => 'x')
    assert.equal(out.action, 'rejected')
    assert.equal(out.memories.length, 0)
    const reply = parseChatReply({ ...validAIOutput({ memoryProposal: bad }), engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() })
    assert.equal(reply.memoryProposal, null, 'la respuesta llega sin la propuesta')
    assert.match(reply.text, /ahorras/)
  })

  it('propuestas mal formadas se descartan sin romper la respuesta', () => {
    const reply = parseChatReply({
      ...validAIOutput({ memoryProposal: { content: 'ok', category: 'nope' }, nextStep: { label: 'Ver objetivos', to: 'admin' } }),
      engine: AI_ENGINE_INFO,
      generatedAt: NOW.toISOString(),
    })
    assert.equal(reply.memoryProposal, null, 'contenido demasiado corto')
    assert.equal(reply.nextStep?.to, undefined, 'destino desconocido descartado')
    assert.equal(reply.nextStep?.label, 'Ver objetivos')
  })
})

/* --------------------------- transporte del navegador --------------------- */

describe('AXIS conversación · transporte del navegador', () => {
  it('el POST mode:chat no envía flows.history pero conserva el resto del contexto', async () => {
    const ctx = context()
    assert.ok(ctx.flows.history.length > 0, 'el contexto de prueba tiene serie diaria')
    const captured: { url?: string; init?: RequestInit } = {}
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      captured.url = String(url)
      captured.init = init
      return new Response(JSON.stringify({ reply: serverReply() }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      await browserChatTransport.ask(input('¿Cómo voy?', { context: ctx }), new AbortController().signal)
    } finally {
      globalThis.fetch = realFetch
    }
    assert.equal(captured.url, '/api/axis')
    const body = JSON.parse(String(captured.init?.body)) as { mode: string; message: string; conversation: unknown; context: typeof ctx }
    assert.equal(body.mode, 'chat')
    assert.equal(body.message, '¿Cómo voy?')
    assert.ok(body.conversation)
    assert.deepEqual(body.context.flows.history, [], 'la serie diaria no viaja')
    // Todo lo demás, íntegro y aceptado por la comprobación de forma del servidor.
    assert.equal(isFinancialContext(body.context), true)
    const { history: _sent, ...sentFlows } = body.context.flows
    const { history: _orig, ...origFlows } = ctx.flows
    void _sent
    void _orig
    assert.deepEqual(sentFlows, origFlows)
    assert.deepEqual(body.context.wealth, ctx.wealth)
    assert.deepEqual(body.context.objectives, ctx.objectives)
    assert.deepEqual(body.context.investments, ctx.investments)
    assert.deepEqual(body.context.quality, ctx.quality, 'quality (incl. historyDays) se conserva')
    assert.equal(body.context.asOf, ctx.asOf)
    assert.ok(String(captured.init?.body).length < JSON.stringify({ mode: 'chat', context: ctx }).length)
  })

  it('contextForRequest no muta el contexto original', () => {
    const ctx = context()
    const before = JSON.stringify(ctx)
    contextForRequest(ctx)
    assert.equal(JSON.stringify(ctx), before)
  })

  it('el prompt del chat toma historyDays de quality aunque flows.history llegue vacío', () => {
    const ctx = context()
    assert.ok(ctx.quality.historyDays > 0)
    const sent = contextForRequest(ctx)
    assert.equal(sent.flows.history.length, 0)
    const req = buildChatRequest(input('¿Cómo voy?', { context: sent }))
    const payload = JSON.parse(req.user.slice(req.user.indexOf('{'))) as {
      datos_actuales: { contexto_financiero: { flows: { historyDays: number; history?: unknown } } }
    }
    assert.equal(payload.datos_actuales.contexto_financiero.flows.historyDays, ctx.quality.historyDays)
    assert.equal('history' in payload.datos_actuales.contexto_financiero.flows, false)
  })
})

/* ------------------- contrato servidor → cliente (regresión) -------------- */

describe('AXIS conversación · contrato { reply: ChatReply }', () => {
  /** Cuerpo real de producción (POST /api/axis mode:chat, HTTP 200). */
  const PRODUCTION_BODY = {
    reply: {
      text: 'respuesta de prueba',
      confidence: 'media',
      nextStep: null,
      memoryProposal: null,
      engine: { id: 'external-ai', label: 'IA de AXIS (groq:openai/gpt-oss-20b)', isAI: true },
      generatedAt: '2026-09-18T16:11:05.342Z',
    },
  }

  async function withProductionFetch<T>(run: () => Promise<T>): Promise<{ result: T; posts: number }> {
    const realFetch = globalThis.fetch
    let posts = 0
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') posts++
      const body = init?.method === 'POST' ? PRODUCTION_BODY : { available: true, mode: 'decision-first' }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    try {
      return { result: await run(), posts }
    } finally {
      globalThis.fetch = realFetch
    }
  }

  it('el transporte devuelve el ChatReply del servidor tal cual (text, no reply)', async () => {
    const { result } = await withProductionFetch(() => browserChatTransport.ask(input(), new AbortController().signal))
    if ('toolRequest' in result) return assert.fail('el servidor devolvió una respuesta, no una consulta')
    assert.equal(isChatReply(result), true)
    assert.equal(result.text, 'respuesta de prueba')
    assert.equal(result.engine.isAI, true)
    assert.equal('reply' in result, false, 'el servidor ya convirtió «reply» en «text»')
  })

  it('ask() con el cuerpo real de producción devuelve la respuesta de la IA sin entrar en fallback', async () => {
    const fallbacks: string[] = []
    const phases: ChatPhase[] = []
    const { result: reply, posts } = await withProductionFetch(() =>
      createChatEngine({ transport: browserChatTransport, onFallback: (r) => fallbacks.push(r), onPhase: (p) => phases.push(p) }).ask(input()),
    )
    assert.equal(posts, 1)
    assert.deepEqual(fallbacks, [], 'no hay fallback')
    assert.deepEqual(phases, ['analyzing', 'responding'])
    assert.equal(reply.engine.isAI, true)
    assert.equal(reply.engine.id, 'external-ai')
    assert.equal(reply.fallbackReason, undefined)
    assert.equal(reply.text, 'respuesta de prueba')
    assert.equal(reply.confidence, 'media')
    assert.equal(reply.memoryProposal, null)
    assert.equal(reply.generatedAt, PRODUCTION_BODY.reply.generatedAt)
    assert.doesNotMatch(reply.text, /No he podido completar la consulta con IA|Motor local|reglas locales/)
  })

  it('el motor no vuelve a parsear: un ChatReply del transporte se entrega íntegro y los campos de Finax se fijan', async () => {
    const t = transport({ ask: async () => ({ ...serverReply(), fallbackReason: 'rate-limited' as const, engine: { id: 'local-rules', label: 'colado', isAI: false } }) })
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.equal(reply.fallbackReason, undefined, 'un fallbackReason que viniera por HTTP se descarta')
    assert.deepEqual(reply.engine, AI_ENGINE_INFO, 'engine lo fija Finax')
    assert.match(reply.text, /ahorras 1.300,00 €/)
  })
})

/* ------------------------------ servidor ---------------------------------- */

describe('AXIS conversación · servidor', () => {
  it('la salida cruda del proveedor ({ reply, confidence, nextStep, memoryProposal }) sigue parseándose y validándose en servidor', async () => {
    const provider: MarketAIProvider = {
      id: 'groq:openai/gpt-oss-20b',
      model: 'openai/gpt-oss-20b',
      completeWithUsage: async () => ({
        output: { reply: '  Con los datos disponibles,\tahorras 1.300,00 €.\n\n\n\nNada que cambiar.  ', confidence: 'alta', nextStep: { label: 'Ver objetivos', to: 'objetivos' }, memoryProposal: null },
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      }),
      complete: async () => ({}),
    }
    const reply = await chatWithProvider(provider, input())
    assert.equal(isChatReply(reply), true)
    assert.equal(reply.text, 'Con los datos disponibles, ahorras 1.300,00 €.\n\nNada que cambiar.', 'texto limpio y acotado por parseChatReply')
    assert.equal('reply' in reply, false, '«reply» del modelo pasa a ser «text»')
    assert.equal(reply.confidence, 'alta')
    assert.deepEqual(reply.nextStep, { label: 'Ver objetivos', to: 'objetivos' })
    assert.equal(reply.memoryProposal, null)
    assert.equal(reply.engine.id, 'external-ai')
    assert.equal(reply.engine.isAI, true)
    assert.match(reply.engine.label, /groq:openai\/gpt-oss-20b/)
    assert.ok(!Number.isNaN(Date.parse(reply.generatedAt)))
  })

  it('chatWithProvider usa el tope de salida, el esquema de chat y fija engine/generatedAt', async () => {
    const seen: { maxOutputTokens?: number; user?: string; schema?: Record<string, unknown> } = {}
    const provider: MarketAIProvider = {
      id: 'gemini:mock',
      model: 'mock',
      async completeWithUsage(request, options) {
        seen.maxOutputTokens = options.maxOutputTokens
        seen.user = request.user
        seen.schema = request.schema
        return {
          output: validAIOutput({
            memoryProposal: { content: 'Prefiere mantener 200 € de colchón.', category: 'constraint', importance: 'high', confidence: 0.8, replacesId: null },
            engine: { id: 'local-rules', label: 'falso', isAI: false },
            generatedAt: '1999-01-01T00:00:00.000Z',
          }),
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        }
      },
      complete: async () => ({}),
    }
    const reply = await chatWithProvider(provider, input('Quiero mantener 200 € de colchón.'))
    assert.equal(seen.maxOutputTokens, AXIS_AI_LIMITS.MAX_OUTPUT_TOKENS)
    assert.equal((seen.schema?.properties as Record<string, unknown>)?.memoryProposal !== undefined, true)
    assert.match(seen.user ?? '', /consulta_actual/)
    assert.equal(reply.engine.id, 'external-ai', 'engine lo fija el servidor, no el modelo')
    assert.match(reply.engine.label, /gemini:mock/)
    assert.notEqual(reply.generatedAt, '1999-01-01T00:00:00.000Z')
    assert.equal(reply.memoryProposal?.category, 'constraint')
  })

  it('una salida que no es objeto lanza (→ 502 → fallback local en el cliente)', async () => {
    const provider: MarketAIProvider = {
      id: 'mock',
      model: 'mock',
      completeWithUsage: async () => ({ output: 'texto', usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } }),
      complete: async () => 'texto',
    }
    await assert.rejects(() => chatWithProvider(provider, input()))
  })
})

describe('AXIS conversación · un reintento si la IA falla rápido (2026-10-25)', () => {
  const failingOnce = (reason: 'error' | 'rate-limited' | 'unavailable') => {
    let n = 0
    return transport({
      ask: async () => {
        n++
        if (n === 1) throw new ChatTransportError(reason, 'axis api 502')
        return serverReply()
      },
    })
  }

  it('un 502 rápido se reintenta y responde la IA', async () => {
    const reply = await createChatEngine({ transport: failingOnce('error') }).ask(input())
    assert.equal(reply.engine.isAI, true)
    assert.equal(reply.fallbackReason, undefined)
  })

  it('sin cupo o sin IA no se reintenta: responde el motor local', async () => {
    for (const reason of ['rate-limited', 'unavailable'] as const) {
      let calls = 0
      const t = transport({
        ask: async () => {
          calls++
          throw new ChatTransportError(reason, 'x')
        },
      })
      const reply = await createChatEngine({ transport: t }).ask(input())
      assert.equal(calls, 1, reason)
      assert.equal(reply.fallbackReason, reason)
    }
  })

  it('si el reintento también falla, motor local (dos llamadas, no más)', async () => {
    let calls = 0
    const t = transport({
      ask: async () => {
        calls++
        throw new ChatTransportError('error', 'axis api 502')
      },
    })
    const reply = await createChatEngine({ transport: t }).ask(input())
    assert.equal(calls, 2)
    assert.equal(reply.fallbackReason, 'error')
  })
})
