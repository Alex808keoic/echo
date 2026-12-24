'use client'

/**
 * Conversación con AXIS.
 *
 * - Historial y memorias viven en Dexie (persisten entre recargas; se
 *   borran con «Borrar todos los datos»).
 * - Cada consulta construye el contexto completo en el dispositivo
 *   (FinancialContext actual + mercado + memoria + ventana de conversación)
 *   y lo envía al endpoint seguro. Nada se persiste en el servidor.
 * - Ante cualquier fallo, sin conexión o sin cupo, responde el motor local
 *   y el mensaje queda marcado como tal. No se finge actividad: las fases
 *   reflejan trabajo real.
 * - Las propuestas de memoria solo se guardan si el usuario acepta.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useOwner } from '@/lib/access/owner'
import { buildFinancialContext } from '@/lib/axis/context'
import { buildChatFinancialHistory } from '@/lib/axis/chat/financial-history'
import { browserChatTransport } from '@/lib/axis/chat/browser-transport'
import { createChatEngine, type ChatPhase } from '@/lib/axis/chat/engine'
import { detectCalc, isCalcRequest, runCalc, runDetected, type CalcDeps } from '@/lib/axis/chat/calc'
import { runChatTool, type ChatToolResult } from '@/lib/axis/chat/tools'
import { equityReturnFrom } from '@/lib/axis/plan/equity-return'
import { inflationFrom } from '@/lib/axis/plan/inflation'
import type { Movement } from '@/lib/types'
import { appendMessage, canRetry, updateMessage, windowForModel } from '@/lib/axis/chat/history'
import { redactSecrets } from '@/lib/axis/chat/secrets'
import { CHAT_LIMITS, type ChatMessage, type ConversationState, type MemoryProposal, type UserMemory } from '@/lib/axis/chat/types'
import type { MarketContext } from '@/lib/axis/types'
import { clearConversation, getConversation, putConversation } from '@/lib/db/axis-conversation'
import { deleteUserMemory, listUserMemories, resolveMemoryProposal } from '@/lib/db/axis-memories'
import { getAxisMemory } from '@/lib/db/axis-memory'
import { newId } from '@/lib/db/db'
import type { FinancialOverview } from './use-financial-overview'

/**
 * preparing  cargando historial y memoria locales
 * idle       listo para una consulta
 * analyzing  construyendo el contexto y comprobando disponibilidad
 * responding llamada al proveedor en curso
 * error      la última consulta no pudo completarse ni con el motor local
 */
export type ChatStatus = 'preparing' | 'idle' | 'analyzing' | 'consulting' | 'responding' | 'error'

/** Las cuentas claras del mensaje, hechas antes de preguntar a la IA. Si algo falla, el chat sigue sin ellas. */
function calcsFor(text: string, before: ConversationState, deps: CalcDeps): ChatToolResult[] {
  try {
    const previous = before.messages.filter((m) => m.role === 'user').at(-1)?.text
    const lastReply = before.messages.filter((m) => m.role === 'axis').at(-1)?.text
    return detectCalc(text, previous, deps.generic, deps.snapshot.objectives.map((o) => o.name), { lastReply, movements: deps.snapshot.movements, asOf: deps.asOf }).map((r) => runDetected(r, deps))
  } catch {
    return []
  }
}

export function useAxisChat(overview: FinancialOverview | undefined, market: MarketContext | null) {
  const stored = useLiveQuery(getConversation, [])
  const memories = useLiveQuery(listUserMemories, [], [] as UserMemory[])
  const [status, setStatus] = useState<ChatStatus>('preparing')
  const [online, setOnline] = useState(true)
  // Estado local espejo del persistido, para actualizar la UI sin esperar a Dexie.
  const [conversation, setConversation] = useState<ConversationState | null>(null)
  const busy = useRef(false)
  const owner = useOwner()
  // Un motor por montaje: la disponibilidad de la IA se comprueba una vez y se recuerda.
  // Movimientos actuales para las consultas del modelo (parte 4c): el motor se crea una vez y lee siempre los últimos.
  const movementsRef = useRef<Movement[]>([])
  movementsRef.current = overview?.movements ?? []
  // Lo que necesitan las cuentas (chat/calc.ts): los datos de esta pregunta, solo en el dispositivo.
  const calcRef = useRef<CalcDeps | null>(null)
  const [engine] = useState(() =>
    createChatEngine({
      transport: browserChatTransport,
      isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
      onPhase: (phase: ChatPhase) => setStatus(phase),
      // La consulta se ejecuta aquí, sobre los datos locales: solo el resultado resumido sale del dispositivo.
      runTool: (request) => {
        if (!isCalcRequest(request)) return runChatTool(request, movementsRef.current)
        if (!calcRef.current) throw new Error('sin datos para hacer la cuenta')
        return runCalc(request, calcRef.current)
      },
    }),
  )

  useEffect(() => {
    if (stored === undefined) return
    setConversation((current) => current ?? stored)
    setStatus((s) => (s === 'preparing' ? 'idle' : s))
  }, [stored])

  useEffect(() => {
    if (typeof navigator === 'undefined') return
    setOnline(navigator.onLine !== false)
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const persist = useCallback(async (next: ConversationState) => {
    setConversation(next)
    await putConversation(next)
  }, [])

  const send = useCallback(
    async (rawText: string, base: ConversationState | null = conversation) => {
      // Un secreto detectable (clave, IBAN, tarjeta…) se redacta ANTES de persistir y de enviar; sin secretos, el texto no cambia.
      const text = redactSecrets(rawText.replace(/\s+/g, ' ').trim()).text.slice(0, CHAT_LIMITS.MAX_MESSAGE_CHARS)
      if (!text || !overview || !base || busy.current) return
      busy.current = true
      const userMessage: ChatMessage = { id: newId(), role: 'user', text, createdAt: Date.now() }
      // El mensaje del usuario se guarda antes de la consulta: se conserva aunque falle.
      const withUser = appendMessage(base, userMessage)
      await persist(withUser)
      setStatus('analyzing')
      try {
        // Objetivos con el progreso calculado (`axisSnapshot`), no el `currentCents` guardado.
        const context = buildFinancialContext(overview.axisSnapshot)
        const memory = (await getAxisMemory()) ?? undefined
        // Histórico compacto de movimientos reales, calculado aquí (nunca por el modelo).
        const history = buildChatFinancialHistory(overview.movements, context.asOf)
        const deps: CalcDeps = { snapshot: overview.axisSnapshot, ...(memory ? { memory } : {}), asOf: context.asOf, inflation: inflationFrom(market), equityReturn: equityReturnFrom(market), generic: !owner }
        calcRef.current = deps
        const toolResults = calcsFor(text, base, deps)
        const reply = await engine.ask({ context, market, memory, conversation: windowForModel(withUser), message: text, history, generic: !owner, ...(toolResults.length > 0 ? { toolResults } : {}) })
        const axisMessage: ChatMessage = {
          id: newId(),
          role: 'axis',
          text: reply.text,
          createdAt: Date.now(),
          engine: reply.engine,
          ...(reply.fallbackReason ? { fallbackReason: reply.fallbackReason } : {}),
          ...(reply.nextStep ? { nextStep: reply.nextStep } : {}),
          ...(reply.memoryProposal ? { memoryProposal: { ...reply.memoryProposal, status: 'pending' as const } } : {}),
          ...(reply.actions ? { actions: reply.actions } : {}),
        }
        await persist(appendMessage(withUser, axisMessage))
        setStatus('idle')
      } catch {
        setStatus('error')
      } finally {
        busy.current = false
      }
    },
    [overview, conversation, market, persist, engine, owner],
  )

  /** Repite la última pregunta si no la contestó la IA: quita ese intento y la vuelve a enviar, sin duplicarla. */
  const retry = useCallback(async () => {
    if (!conversation || !canRetry(conversation.messages)) return
    const question = conversation.messages[conversation.messages.length - 2]
    await send(question.text, { ...conversation, messages: conversation.messages.slice(0, -2) })
  }, [conversation, send])

  const resolveProposal = useCallback(
    async (messageId: string, accept: boolean, edited?: MemoryProposal, confirmedEvictions: readonly string[] = []) => {
      if (!conversation) return
      const message = conversation.messages.find((m) => m.id === messageId)
      const pending = message?.memoryProposal
      if (!pending || pending.status !== 'pending') return
      // Lo que el usuario revisó en la tarjeta (importe o categoría corregidos) es lo que se guarda y lo que queda en el mensaje.
      const { status: _pending, ...original } = pending
      void _pending
      const proposal = accept && edited ? edited : original
      const status = await resolveMemoryProposal(proposal, accept, Date.now(), confirmedEvictions)
      // Guardar habría olvidado una memoria sin confirmar (p. ej. cambió la lista): no se escribe y la propuesta sigue pendiente.
      if (status === 'needs-confirmation') return status
      await persist(updateMessage(conversation, messageId, (m) => ({ ...m, memoryProposal: { ...proposal, status } })))
      return status
    },
    [conversation, persist],
  )

  const clear = useCallback(async () => {
    if (busy.current) return
    await clearConversation()
    setConversation({ summary: null, messages: [] })
    setStatus('idle')
  }, [])

  const forget = useCallback((id: string) => deleteUserMemory(id), [])

  const messages = useMemo(() => conversation?.messages ?? [], [conversation])

  return { status, online, messages, memories: memories ?? [], send, retry, resolveProposal, clear, forget }
}
