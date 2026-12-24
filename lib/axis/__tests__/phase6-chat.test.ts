/** Fase 6 (2026-12-24): tercer proveedor, «Reintentar con IA» y preguntar cuando algo es ambiguo. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readAIServerConfig } from '../ai/server/analyze'
import { canRetry } from '../chat/history'
import type { ChatMessage } from '../chat/types'
import { AXIS_CHAT_SYSTEM_PROMPT } from '../prompts'

const ENV = { AXIS_AI_PROVIDER: 'cloudflare', AXIS_AI_FALLBACK_PROVIDER: 'groq', CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't', GROQ_API_KEY: 'g' }
const ids = (env: Record<string, string>) => readAIServerConfig(env).providers.map((p) => p.id)
const user = { id: 'u', role: 'user', text: 'hola', createdAt: 1 } as ChatMessage
const axis = (over: Partial<ChatMessage>) => ({ id: 'a', role: 'axis', text: 'x', createdAt: 2, ...over }) as ChatMessage

describe('fase 6', () => {
  it('Gemini es el tercero solo si hay clave, y nunca se repite', () => {
    assert.deepEqual(ids(ENV), ['cloudflare', 'groq'])
    assert.deepEqual(ids({ ...ENV, GEMINI_API_KEY: 'k' }), ['cloudflare', 'groq', 'gemini'])
    assert.deepEqual(ids({ ...ENV, AXIS_AI_FALLBACK_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' }), ['cloudflare', 'gemini'])
  })
  it('se puede reintentar un fallo pasajero, no una respuesta buena ni una propuesta ya decidida', () => {
    for (const fallbackReason of ['error', 'rate-limited', 'offline'] as const) assert.ok(canRetry([user, axis({ fallbackReason })]))
    assert.ok(!canRetry([user, axis({})]) && !canRetry([user, axis({ fallbackReason: 'no-data' })]) && !canRetry([user]) && !canRetry([]))
    assert.ok(!canRetry([user, axis({ fallbackReason: 'error', memoryProposal: { status: 'accepted' } as never })]))
  })
  it('las instrucciones piden aclarar lo ambiguo', () => assert.match(AXIS_CHAT_SYSTEM_PROMPT, /haz UNA pregunta corta/))
})
