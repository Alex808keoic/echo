'use client'

/**
 * Conversación con AXIS, integrada en la pantalla AXIS.
 *
 * Mismos componentes, tipografía y colores que el resto de Finax: no es una
 * app de chat aparte. Muestra el hilo, un campo para escribir, los estados
 * reales de la consulta, un indicador discreto de si la respuesta la dio la
 * IA o el motor local, y las propuestas de memoria (Recordar / No recordar).
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { ChatMessage, MemoryProposal, UserMemory } from '@/lib/axis/chat/types'
import { canRetry } from '@/lib/axis/chat/history'
import { CHAT_LIMITS } from '@/lib/axis/chat/types'
import type { AxisNextStep } from '@/lib/axis/types'
import { describeFact, FREQUENCY_LABEL } from '@/lib/axis/profile/describe'
import { replacementFor } from '@/lib/axis/chat/memory'
import { evictionPreview } from '@/lib/axis/chat/memory-editor'
import { RECURRING_INCOME_CATEGORIES, type MemoryFact } from '@/lib/axis/profile/types'
import { buildEditedProposal, draftFor, noteOnlyProposal, offersNoteOnly, validationMessage, type ProposalDraft } from '@/lib/axis/chat/profile-proposal'
import { listObjectives } from '@/lib/db/objectives'
import { listUserMemories } from '@/lib/db/axis-memories'
import { useLiveQuery } from 'dexie-react-hooks'
import type { ChatStatus } from '@/hooks/use-axis-chat'
import type { ScreenKey } from './bottom-navigation'
import { FinancialCard } from './card'
import { AmountInput, ChipGroup } from './field'
import { Confirm } from './confirm'
import { useSheet } from './sheet'
import { ArrowUpRight, ChevronRight, CloseIcon, TrashIcon } from './icons'
import { AxisMark } from './axis-mark'
import { cn } from '@/lib/utils'
import type { ChatAction } from '@/lib/axis/chat/actions'
import { useCushionActions } from './cushion-actions'

type Navigate = (screen: ScreenKey) => void

interface AxisConversationProps {
  status: ChatStatus
  online: boolean
  messages: ChatMessage[]
  memories: UserMemory[]
  onSend: (text: string) => Promise<void>
  onRetry: () => Promise<void>
  onResolveProposal: (messageId: string, accept: boolean, edited?: MemoryProposal, confirmedEvictions?: readonly string[]) => Promise<unknown>
  onClear: () => Promise<void>
  onForget: (id: string) => Promise<void>
  onNavigate: Navigate
}

const SUGGESTIONS = ['¿Cómo ves mi situación este mes?', 'He gastado bastante este mes, ¿qué opinas?', '¿Crees que debería invertir parte de mi dinero?']

const STATUS_LABEL: Partial<Record<ChatStatus, string>> = {
  preparing: 'Preparando AXIS…',
  analyzing: 'Analizando tus datos…',
  consulting: 'Consultando tus movimientos…',
  responding: 'Respondiendo…',
  error: 'No he podido responder. Inténtalo de nuevo.',
}

const FALLBACK_LABEL: Record<NonNullable<ChatMessage['fallbackReason']>, string> = {
  unavailable: 'IA no disponible',
  offline: 'sin conexión',
  'rate-limited': 'sin cupo de IA por ahora',
  error: 'la IA no respondió',
  'no-data': 'sin datos suficientes',
}

function Paragraphs({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="whitespace-pre-line text-[13.5px] font-medium leading-snug text-grafito/85 text-pretty">
          {p}
        </p>
      ))}
    </div>
  )
}

function NextStepLink({ step, onNavigate }: { step: AxisNextStep; onNavigate: Navigate }) {
  return (
    <button
      type="button"
      onClick={() => step.to && onNavigate(step.to)}
      className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-bold text-axis-indigo transition-colors hover:underline"
    >
      {step.label}
      <ArrowUpRight className="h-3.5 w-3.5" />
    </button>
  )
}

/**
 * Tarjetas de acción de una respuesta (chat/actions.ts): las calcula Finax, no la IA.
 * Las que cambian datos abren la confirmación; las demás llevan a la pantalla.
 */
function ActionCards({ actions, onNavigate }: { actions: ChatAction[]; onNavigate: Navigate }) {
  const cushion = useCushionActions()
  const run = (a: ChatAction) => {
    if (a.kind === 'navigate') return onNavigate(a.to)
    if (a.kind === 'create-cushion') return cushion.createCushion(a.targetCents)
    return cushion.moveCushionFirst(a.objectiveId)
  }
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {actions.map((a, i) => (
        <button
          key={`${a.kind}-${i}`}
          type="button"
          onClick={() => run(a)}
          className={cn(
            'inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-semibold transition-[background-color,scale] duration-150 active:scale-[0.97]',
            a.kind === 'navigate' ? 'border border-axis-violet/25 bg-white text-axis-indigo hover:bg-axis-soft' : 'bg-finax-dark text-white hover:bg-finax-dark/90',
          )}
        >
          {a.label}
          {a.kind === 'navigate' && <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      ))}
    </div>
  )
}

type ResolveProposal = (accept: boolean, edited?: MemoryProposal, confirmedEvictions?: readonly string[]) => Promise<unknown>

function ProposalCard({ message, memories, onResolve }: { message: ChatMessage; memories: UserMemory[]; onResolve: ResolveProposal }) {
  const proposal = message.memoryProposal
  const [busy, setBusy] = useState(false)
  const objectives = useLiveQuery(listObjectives, [])
  // Dato editable (ingreso recurrente o liquidez mínima): importe y, en ingresos, categoría.
  const editable = proposal ? draftFor(proposal) : null
  const [draft, setDraft] = useState<ProposalDraft | null>(editable?.draft ?? null)
  // Sin categoría hay que elegirla: la tarjeta abre directamente los controles.
  const [editing, setEditing] = useState(Boolean(proposal?.incompleteFact))
  // Los avisos de validación solo aparecen cuando el usuario ya ha tocado importe o categoría.
  const [touched, setTouched] = useState(false)
  // Memorias que AXIS olvidaría al llegar al tope: se enseñan y se confirman antes de guardar.
  const [evicting, setEvicting] = useState<UserMemory[] | null>(null)
  // Qué se estaba guardando cuando hubo que confirmar olvidos: «Recordar y olvidar» repite esa misma elección.
  const [pendingChoice, setPendingChoice] = useState<'remember' | 'note'>('remember')
  if (!proposal) return null
  if (proposal.status !== 'pending') {
    return (
      <p className="mt-2 text-[11.5px] font-semibold text-muted-foreground">
        {proposal.status === 'accepted' ? 'Guardado en mi memoria.' : 'No lo he guardado.'}
      </p>
    )
  }
  const { status: _status, ...original } = proposal
  void _status
  const describe = (fact: MemoryFact) => describeFact(fact, (id) => objectives?.find((o) => o.id === id)?.name)
  // Lo que se guardaría: la propuesta con lo revisado en la tarjeta, validado con las reglas del perfil.
  const built = draft ? buildEditedProposal(original, draft) : ({ ok: true, proposal: original } as const)
  const final = built.ok ? built.proposal : null
  const error = validationMessage(built, touched)
  const edit = (next: ProposalDraft) => {
    setDraft(next)
    setTouched(true)
  }
  // Lo mismo que hará `applyProposal` al aceptar: si sustituye un dato, se enseña antes de confirmar.
  const replaces = final ? replacementFor(final, memories).replacedFacts : []
  // «Guardar solo como nota»: el texto, sin el dato estructurado (ni el candidato sin categoría).
  const note = noteOnlyProposal(original)
  const resolve = async (choice: 'remember' | 'note' | 'reject', confirmed: readonly string[] = []) => {
    const accept = choice !== 'reject'
    const toSave = choice === 'note' ? note : accept && final ? final : original
    setBusy(true)
    try {
      // Llegar al tope olvidaría alguna memoria: primero se pregunta, con las memorias guardadas AHORA.
      const evicted = accept ? evictionPreview(await listUserMemories(), toSave) : []
      if (accept && evicted.some((m) => !confirmed.includes(m.id))) {
        setPendingChoice(choice === 'note' ? 'note' : 'remember')
        setEvicting(evicted)
        return
      }
      const result = await onResolve(accept, choice === 'note' ? note : accept && final && draft ? final : undefined, confirmed)
      // La lista cambió entre la confirmación y el guardado: se vuelve a preguntar con los datos actuales.
      setEvicting(result === 'needs-confirmation' ? evictionPreview(await listUserMemories(), toSave) : null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-3 rounded-2xl border border-axis-violet/15 bg-axis-soft p-3.5">
      <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-axis-indigo">Memoria</p>
      <p className="mt-1 text-[13px] font-medium leading-snug text-grafito/85 text-pretty">
        He entendido que {lowerFirst((final ?? original).content)} ¿Quieres que lo recuerde para futuras conversaciones?
      </p>
      {editable && draft && editing && (
        <div className="mt-2 space-y-2 rounded-xl bg-white/70 px-3 py-2.5">
          {editable.kind === 'recurringIncome' && (
            <div>
              <p className="mb-1.5 text-[12px] font-semibold text-grafito/80">
                {draft.category ? 'Tipo de ingreso' : '¿Qué tipo de ingreso es?'}
              </p>
              <ChipGroup options={RECURRING_INCOME_CATEGORIES} value={draft.category} onChange={(category) => edit({ ...draft, category })} />
              <p className="mb-1.5 mt-2.5 text-[12px] font-semibold text-grafito/80">Cada cuánto</p>
              <ChipGroup
                options={['Cada semana', 'Cada mes']}
                value={draft.frequency === 'weekly' ? 'Cada semana' : 'Cada mes'}
                onChange={(label) => edit({ ...draft, frequency: label === 'Cada semana' ? 'weekly' : 'monthly' })}
              />
            </div>
          )}
          <label className="block">
            <span className="mb-1 block text-[12px] font-semibold text-grafito/80">
              {editable.kind === 'recurringIncome' ? `Importe ${FREQUENCY_LABEL[draft.frequency ?? 'monthly']}` : 'Mínimo líquido'}
            </span>
            <AmountInput value={draft.amount} onChange={(e) => edit({ ...draft, amount: e.target.value })} className="py-2 text-[16px]" />
          </label>
          {error && <p className="text-[12px] font-medium text-negative">{error}</p>}
        </div>
      )}
      {replaces.length > 0 ? (
        <div className="mt-2 space-y-1 rounded-xl bg-white/70 px-3 py-2 text-[12px] font-medium leading-snug text-grafito/80">
          {replaces.map((previous, i) => (
            <p key={i}>
              Antes: <span className="font-semibold text-grafito/70 line-through decoration-grafito/30">{describe(previous)}</span>
            </p>
          ))}
          <p>
            Ahora: <span className="font-bold text-axis-indigo">{final?.fact ? describe(final.fact) : 'sin dato estructurado'}</span>
          </p>
        </div>
      ) : (
        final?.fact &&
        !editing && (
          <p className="mt-2 rounded-xl bg-white/70 px-3 py-2 text-[12px] font-medium leading-snug text-grafito/80">
            <span className="font-bold text-axis-indigo">{describe(final.fact)}</span>
            {' · '}Lo tendré en cuenta al decidir qué te recomiendo.
          </p>
        )
      )}
      {editable && !editing && (
        <button type="button" onClick={() => setEditing(true)} className="tap mt-2 text-[12px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
          Corregir el dato
        </button>
      )}
      {evicting && evicting.length > 0 ? (
        <div className="mt-3 rounded-xl border border-negative/20 bg-white/80 px-3 py-2.5">
          <p className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
            AXIS guarda como máximo {CHAT_LIMITS.MAX_MEMORIES} memorias. Para recordar esto, olvidaré:
          </p>
          <ul className="mt-1 space-y-0.5">
            {evicting.map((m) => (
              <li key={m.id} className="text-[12px] font-semibold text-grafito">«{m.fact ? describe(m.fact) : m.content}»</li>
            ))}
          </ul>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => setEvicting(null)} className="rounded-full border border-border bg-white px-3 py-2 text-[12.5px] font-semibold text-grafito transition-all hover:bg-muted disabled:opacity-50">
              Cancelar
            </button>
            <button type="button" disabled={busy} onClick={() => resolve(pendingChoice, evicting.map((m) => m.id))} className="rounded-full bg-negative px-3 py-2 text-[12.5px] font-semibold text-white transition-all hover:bg-negative/90 disabled:opacity-50">
              Recordar y olvidar
            </button>
          </div>
        </div>
      ) : (
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => resolve('reject')}
          className="rounded-full border border-border bg-white px-3 py-2 text-[12.5px] font-semibold text-grafito transition-all hover:bg-muted disabled:opacity-50"
        >
          No recordar
        </button>
        <button
          type="button"
          disabled={busy || !final}
          onClick={() => resolve('remember')}
          className="rounded-full bg-gradient-to-r from-axis-indigo via-axis-violet to-axis-blue px-3 py-2 text-[12.5px] font-semibold text-white transition-all hover:brightness-[1.05] disabled:opacity-50"
        >
          {replaces.length > 0 ? 'Recordar y sustituir' : 'Recordar'}
        </button>
        {offersNoteOnly(original) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => resolve('note')}
            className="col-span-2 rounded-full border border-axis-violet/25 bg-white px-3 py-2 text-[12.5px] font-semibold text-axis-indigo transition-all hover:bg-axis-soft disabled:opacity-50"
          >
            Guardar solo como nota
          </button>
        )}
      </div>
      )}
    </div>
  )
}

function lowerFirst(text: string): string {
  const t = text.trim().replace(/\.$/, '')
  return t ? `${t.charAt(0).toLowerCase()}${t.slice(1)}.` : t
}

function Message({ message, memories, onResolve, onNavigate }: { message: ChatMessage; memories: UserMemory[]; onResolve: ResolveProposal; onNavigate: Navigate }) {
  if (message.role === 'user') {
    return (
      <li className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-[13.5px] font-medium leading-snug text-grafito text-pretty">
          {message.text}
        </p>
      </li>
    )
  }
  const ai = message.engine?.isAI === true
  return (
    <li className="flex gap-2.5">
      <AxisMark size={28} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <Paragraphs text={message.text} />
        {message.nextStep && <NextStepLink step={message.nextStep} onNavigate={onNavigate} />}
        {message.actions && message.actions.length > 0 && <ActionCards actions={message.actions} onNavigate={onNavigate} />}
        <ProposalCard message={message} memories={memories} onResolve={onResolve} />
        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground/80">
          <span className={cn('rounded-full px-1.5 py-0.5', ai ? 'bg-axis-soft text-axis-indigo' : 'bg-muted')}>{ai ? 'IA' : 'Motor local'}</span>
          {message.fallbackReason && <span className="normal-case tracking-normal">· {FALLBACK_LABEL[message.fallbackReason]}</span>}
        </p>
      </div>
    </li>
  )
}

function MemoriesList({ memories, onForget, onNavigate }: { memories: UserMemory[]; onForget: (id: string) => Promise<void>; onNavigate: Navigate }) {
  const [open, setOpen] = useState(false)
  const objectives = useLiveQuery(listObjectives, [])
  const { open: openSheet, close } = useSheet()
  const seeAll = (
    <button type="button" onClick={() => onNavigate('memoria')} className="tap mt-2 px-1 text-[12px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
      Ver todo · Lo que AXIS sabe de ti
    </button>
  )
  if (memories.length === 0) return <div>{seeAll}</div>
  const confirmForget = (m: UserMemory) =>
    openSheet('¿Eliminar esta memoria?', <Confirm message={`AXIS dejará de usar este dato como memoria: «${m.content}».`} confirmLabel="Eliminar" destructive onCancel={close} onConfirm={async () => { await onForget(m.id); close() }} />)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-1 text-left text-[12px] font-semibold text-muted-foreground"
      >
        <span className="flex-1">
          Lo que recuerdo · {memories.length} {memories.length === 1 ? 'nota' : 'notas'}
        </span>
        <ChevronRight className={cn('h-4 w-4 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5">
          {memories.map((m) => (
            <li key={m.id} className="flex items-start gap-2 rounded-2xl border border-border bg-card px-3.5 py-2.5">
              <span className="flex-1 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
                {m.content}
                {m.fact && (
                  <span className="mt-0.5 block text-[11.5px] font-semibold text-axis-indigo">
                    {describeFact(m.fact, (id) => objectives?.find((o) => o.id === id)?.name)}
                  </span>
                )}
              </span>
              <button
                type="button"
                aria-label="Olvidar"
                onClick={() => confirmForget(m)}
                className="tap shrink-0 rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-negative"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {seeAll}
    </div>
  )
}

export function AxisConversation({ status, online, messages, memories, onSend, onRetry, onResolveProposal, onClear, onForget, onNavigate }: AxisConversationProps) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const working = status === 'analyzing' || status === 'consulting' || status === 'responding'
  const disabled = status === 'preparing' || working

  useEffect(() => {
    if (messages.length > 0) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [messages.length, status])

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    const text = draft.trim()
    if (!text || disabled) return
    setDraft('')
    await onSend(text)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Conversación</p>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void onClear()}
            disabled={working}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-muted-foreground transition-colors hover:text-negative disabled:opacity-50"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            Borrar
          </button>
        )}
      </div>

      <FinancialCard>
        {messages.length === 0 ? (
          <div>
            <p className="text-[13.5px] font-medium leading-snug text-grafito/85 text-pretty">
              Pregúntame sobre tu situación, tus objetivos o una decisión que estés valorando. Respondo con tus datos y recuerdo lo que
              me pidas recordar.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={disabled}
                  onClick={() => void onSend(s)}
                  className="min-h-10 rounded-full bg-muted px-3.5 py-2 text-left text-[12.5px] font-semibold text-muted-foreground transition-all hover:bg-graylight/70 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="space-y-4">
            {messages.map((m) => (
              <Message key={m.id} message={m} memories={memories} onResolve={(accept, edited, confirmed) => onResolveProposal(m.id, accept, edited, confirmed)} onNavigate={onNavigate} />
            ))}
          </ul>
        )}

        {!working && online && canRetry(messages) && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void onRetry()}
            className="mt-3 min-h-10 rounded-full border border-axis-violet/25 bg-white px-4 py-2 text-[12.5px] font-semibold text-axis-indigo transition-all hover:bg-axis-soft disabled:opacity-50"
          >
            Reintentar con IA
          </button>
        )}

        {(STATUS_LABEL[status] || !online) && (
          <p
            className={cn(
              'mt-3 flex items-center gap-2 text-[12px] font-semibold',
              status === 'error' ? 'text-negative' : 'text-muted-foreground',
            )}
            aria-live="polite"
          >
            {/* AXIS pensando: su símbolo gira despacio, como en la app AXIS. */}
            {working && <AxisMark size={18} className="axis-spin" />}
            {STATUS_LABEL[status] ?? (!online ? 'Sin conexión: responderé con el motor local.' : null)}
            {!online && STATUS_LABEL[status] && ' · Sin conexión'}
          </p>
        )}
        <div ref={endRef} />
      </FinancialCard>

      <form onSubmit={submit} className="sticky bottom-0 -mx-1 flex items-end gap-2 bg-background/95 px-1 pb-1 pt-2 backdrop-blur">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, CHAT_LIMITS.MAX_MESSAGE_CHARS))}
          onKeyDown={onKeyDown}
          rows={1}
          disabled={status === 'preparing'}
          placeholder="Escribe a AXIS…"
          aria-label="Mensaje para AXIS"
          className="max-h-32 min-h-[46px] w-full resize-none rounded-2xl border border-border bg-card px-4 py-3 text-[16px] font-semibold text-grafito placeholder:font-medium placeholder:text-muted-foreground/70 focus:border-axis-violet focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          aria-label="Enviar"
          disabled={disabled || draft.trim().length === 0}
          className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-axis-indigo via-axis-violet to-axis-blue text-white shadow-[0_10px_24px_-8px_rgba(99,102,241,0.65)] transition-all active:scale-[0.98] disabled:opacity-40"
        >
          <ArrowUpRight className="h-5 w-5" />
        </button>
      </form>

      <MemoriesList memories={memories} onForget={onForget} onNavigate={onNavigate} />
    </section>
  )
}
