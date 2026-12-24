'use client'

import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FinancialOverview } from '@/hooks/use-financial-overview'
import { useAllocationPlan } from '@/hooks/use-allocation-plan'
import { useMarketContext } from '@/hooks/use-market-context'
import { getAxisMemory } from '@/lib/db/axis-memory'
import { withNoteChanges } from '@/lib/axis/plan/note-auto'
import { setNotePlanIgnored } from '@/lib/db/axis-memories'
import { applyNoteChanges } from '@/lib/db/note-impact'
import { writeErrorMessage } from '@/lib/db/storage-errors'
import type { UserMemory } from '@/lib/axis/chat/types'
import { inflationFrom } from '@/lib/axis/plan/inflation'
import {
  buildNoteChanges,
  describeChange,
  interpretNote,
  NOTE_CHOICE_LABEL,
  NOTE_KIND_LABEL,
  readingForChoice,
  type NoteBasis,
  type NoteChoice,
  type NoteReading,
} from '@/lib/axis/plan/note-impact'
import { equityReturnFrom } from '@/lib/axis/plan/equity-return'
import { previewNoteChanges, type PreviewRow } from '@/lib/axis/plan/note-preview'
import { activeInOrder } from '@/lib/finance/objectives'
import { centsToInputValue, formatCents, parseAmountToCents } from '@/lib/money'
import { todayISO } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { Button } from './button'
import { AmountInput, ChipGroup, Field, TextArea } from './field'
import { AxisMark } from './axis-mark'

const WHEN: ReadonlyArray<{ label: string; months: number }> = [
  { label: 'Este mes', months: 0 },
  { label: 'El mes que viene', months: 1 },
  { label: 'En 3 meses', months: 3 },
  { label: 'En 6 meses', months: 6 },
  { label: 'En un año', months: 12 },
]
const whenLabel = (months: number) => WHEN.find((w) => w.months === months)?.label ?? `En ${months} meses`

interface NoteImpactProps {
  overview: FinancialOverview
  /** Nota ya guardada en la memoria de AXIS; sin ella, el usuario la escribe aquí. */
  note?: UserMemory
  onDone: () => void
  /** Solo con una nota guardada: convertirla a mano en un dato (el formulario de siempre). */
  onConvertInstead?: () => void
}

/**
 * «Esto cambia tu plan así» (fase 4): una nota sin cifras se interpreta con reglas fijas, se enseña cómo
 * cambiaría el plan (antes y después, con las reglas de siempre) y solo «Aceptar» guarda algo.
 */
export function NoteImpact({ overview, note, onDone, onConvertInstead }: NoteImpactProps) {
  const planned = useAllocationPlan(overview)
  const memory = useLiveQuery(getAxisMemory, [], undefined)
  const { market } = useMarketContext(overview)
  const [draft, setDraft] = useState('')
  const [text, setText] = useState<string | null>(note?.content ?? null)
  const [choice, setChoice] = useState<NoteChoice | null>(null)
  // «No es esto»: el usuario prefiere elegir el tipo él mismo.
  const [picking, setPicking] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [amount, setAmount] = useState<string | null>(null)
  const [months, setMonths] = useState<number | null>(null)
  const [objectiveId, setObjectiveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [evicted, setEvicted] = useState<UserMemory[] | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const objectives = useMemo(() => activeInOrder(overview.objectives), [overview.objectives])
  const basis: NoteBasis | null = useMemo(() => {
    if (!planned) return null
    const m = planned.plan.monthly
    return {
      asOf: todayISO(),
      incomeCents: m ? m.savingsCents + m.spendingCents : null,
      spendingCents: m ? m.spendingCents : null,
      objectives: objectives.map((o) => ({ id: o.id, name: o.name })),
    }
  }, [planned, objectives])

  const reading: NoteReading | null = useMemo(() => {
    if (!basis || text === null) return null
    if (choice) return readingForChoice(choice, text, basis)
    return picking ? null : interpretNote(text, basis)
  }, [basis, text, choice, picking])

  const amountCents = amount !== null ? parseAmountToCents(amount) : (reading?.amountCents ?? null)
  const monthsAhead = months ?? reading?.monthsAhead ?? null
  const built = reading && basis ? buildNoteChanges(reading, { amountCents, monthsAhead, objectiveId }, basis) : null
  const preview = useMemo(() => {
    if (!built?.ok || memory === undefined) return null
    // El «antes» sin lo que AXIS ya cuenta de esta misma nota (si no, saldría dos veces).
    const others = overview.noteUses.filter((u) => u.noteId !== note?.id)
    const snapshot = withNoteChanges(overview.baseAxisSnapshot, others)
    const ownFact = note ? `note-${note.id}`.slice(0, 64) : null
    const base = memory && ownFact && memory.profileFacts ? { ...memory, profileFacts: memory.profileFacts.filter((f) => f.id !== ownFact) } : memory
    return previewNoteChanges({ snapshot, memory: base, changes: built.changes, asOf: todayISO(), inflation: inflationFrom(market), equityReturn: equityReturnFrom(market) })
  }, [built, memory, overview.baseAxisSnapshot, overview.noteUses, note?.id, market])

  if (!planned || memory === undefined) return <p className="text-[13px] font-medium text-muted-foreground">Cargando tu plan…</p>

  if (done) {
    return (
      <div className="space-y-4">
        <div className="space-y-2 rounded-2xl bg-finax-soft px-4 py-3.5">
          <p className="text-[14px] font-bold text-finax-dark">Hecho: tu plan ya cuenta con ello</p>
          <p className="text-[12.5px] font-medium leading-snug text-finax-dark/85 text-pretty">{done}</p>
        </div>
        <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
          La nota queda en «Lo que AXIS sabe de ti». Si lo apuntado no era exacto, cámbialo cuando sepas el importe real.
        </p>
        <Button fullWidth onClick={onDone}>
          Cerrar
        </Button>
      </div>
    )
  }

  // 1) Escribir la nota.
  if (text === null) {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim().length >= 8) setText(draft.trim())
        }}
      >
        <Field label="Cuéntame qué ha pasado" hint="Con tus palabras y sin cifras si no las sabes: «he tenido un imprevisto con el coche», «este mes me voy de viaje»…">
          <TextArea rows={3} value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} placeholder="Ej. Me han subido el sueldo" />
        </Field>
        <Button type="submit" fullWidth disabled={draft.trim().length < 8}>
          Ver cómo cambia mi plan
        </Button>
      </form>
    )
  }

  const ignore = async () => {
    if (note) await setNotePlanIgnored(note.id, true)
    onDone()
  }

  const accept = async (confirmed: readonly string[] = []) => {
    if (!built?.ok) return
    setBusy(true)
    setError(null)
    try {
      const result = await applyNoteChanges({ text, ...(note ? { noteId: note.id } : {}), changes: built.changes, confirmedEvictions: confirmed })
      if (result.status === 'applied') setDone(built.changes.length > 0 ? built.changes.map(describeChange).join('. ') + '.' : 'No cambia tus números: AXIS lo recordará como contexto.')
      else if (result.status === 'needs-confirmation') setEvicted(result.evicted)
      else setError(result.error)
    } catch (err) {
      console.error('Finax: la nota no se ha aplicado', err)
      setError(writeErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  // 2) AXIS no la entiende: el usuario elige qué tipo de cambio es.
  const choices = (Object.keys(NOTE_CHOICE_LABEL) as NoteChoice[]).filter((c) => c !== 'prioridad' || objectives.length > 0)
  const chooser = (
    <Field label="¿Qué tipo de cambio es?" group>
      <ChipGroup
        options={choices.map((c) => NOTE_CHOICE_LABEL[c])}
        value={choice ? NOTE_CHOICE_LABEL[choice] : null}
        onChange={(label) => {
          setChoice(choices.find((c) => NOTE_CHOICE_LABEL[c] === label) ?? null)
          setAmount(null)
          setMonths(null)
          setObjectiveId(null)
          setAdjusting(true)
        }}
      />
    </Field>
  )

  const needsAmount = reading?.amountLabel != null
  const needsObjective = reading?.actions.some((a) => a.kind === 'first-goal') ?? false
  const isGoal = reading?.actions.some((a) => a.kind === 'goal') ?? false
  const showForm = reading !== null && (adjusting || (needsAmount && reading.amountCents === null) || (needsObjective && !built?.ok))

  return (
    <div className="space-y-4">
      <p className="rounded-2xl bg-muted px-4 py-3 text-[13px] font-medium leading-snug text-grafito/85 text-pretty">
        Tu nota: <span className="font-semibold text-grafito">«{text}»</span>
      </p>

      {!reading ? (
        <>
          <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">No tengo claro qué cambia en tu dinero. Dímelo tú y te enseño cómo queda tu plan.</p>
          {chooser}
        </>
      ) : (
        <section aria-label="Lo que he entendido" className="space-y-2">
          <div className="flex items-start gap-2.5">
            <AxisMark size={18} className="mt-0.5 shrink-0" />
            <div className="min-w-0 space-y-1">
              <p className="text-[11.5px] font-bold uppercase tracking-wide text-axis-indigo">{NOTE_KIND_LABEL[reading.kind]}</p>
              <p className="text-[15px] font-bold leading-snug text-grafito text-pretty">{reading.title}</p>
              <p className="text-[12.5px] font-medium leading-snug text-grafito/80 text-pretty">{reading.meaning}</p>
              {reading.estimate && !reading.amountFromNote && amount === null && reading.amountCents !== null && (
                <p className="text-[12.5px] font-semibold leading-snug text-grafito text-pretty">
                  {estimateSentence(reading)} He puesto {formatCents(reading.amountCents)}; cámbialo en «Ajustar» si lo sabes.
                </p>
              )}
            </div>
          </div>
          {choice === null && (
            <button type="button" onClick={() => setPicking(true)} className="tap text-[12.5px] font-semibold text-muted-foreground underline-offset-2 hover:underline">
              No es esto
            </button>
          )}
          {choice !== null && chooser}
        </section>
      )}

      {showForm && reading && (
        <div className="space-y-3 rounded-2xl border border-border px-4 py-3.5">
          {needsAmount && (
            <Field label={reading.amountLabel ?? 'Importe'} hint={reading.estimate ? estimateSentence(reading) : 'Aproximado vale.'}>
              <AmountInput value={amount ?? (reading.amountCents !== null ? centsToInputValue(reading.amountCents) : '')} onChange={(e) => setAmount(e.target.value)} />
            </Field>
          )}
          {isGoal && (
            <Field label="¿Cuándo te hará falta?" group>
              <ChipGroup options={WHEN.map((w) => w.label)} value={monthsAhead !== null ? whenLabel(monthsAhead) : null} onChange={(label) => setMonths(WHEN.find((w) => w.label === label)?.months ?? 3)} />
            </Field>
          )}
          {needsObjective && (
            <Field label="¿Qué objetivo pasa a ser lo primero?" group>
              <ChipGroup
                options={objectives.map((o) => o.name)}
                value={(objectiveId ? objectives.find((o) => o.id === objectiveId)?.name : objectives.find((o) => reading.actions.some((a) => a.kind === 'first-goal' && a.objectiveId === o.id))?.name) ?? null}
                onChange={(name) => setObjectiveId(objectives.find((o) => o.name === name)?.id ?? null)}
              />
            </Field>
          )}
        </div>
      )}

      {built && !built.ok && reading && (showForm ? amount !== null || objectiveId !== null : false) && <p className="text-[12.5px] font-medium text-negative">{built.error}</p>}

      {built?.ok && preview && (
        <section aria-label="Esto cambia tu plan así" className="space-y-3 rounded-2xl border border-axis-indigo/25 bg-axis-soft/40 px-4 py-3.5">
          <p className="text-[15px] font-bold text-grafito">Esto cambia tu plan así</p>
          {built.changes.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-[12.5px] font-semibold leading-snug text-grafito/90 text-pretty">
              {built.changes.map((c, i) => (
                <li key={i}>{describeChange(c)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[12.5px] font-medium leading-snug text-grafito/80 text-pretty">No cambia tus números: AXIS lo recordará como contexto cuando converse contigo.</p>
          )}
          {built.changes.length > 0 && (
            <>
              <p className="text-[13px] font-semibold leading-snug text-grafito text-pretty">{preview.headline}</p>
              <Rows rows={preview.rows} />
              {preview.splitRows.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[12px] font-bold text-muted-foreground">Cómo debería repartirse tu dinero</p>
                  <Rows rows={preview.splitRows} />
                </div>
              )}
              {preview.notes.map((n) => (
                <p key={n} className="rounded-xl bg-white/70 px-3 py-2 text-[12.5px] font-semibold leading-snug text-grafito text-pretty">
                  {n}
                </p>
              ))}
            </>
          )}
        </section>
      )}

      {evicted && (
        <div role="alert" className="space-y-2 rounded-2xl bg-negative/8 px-4 py-3 text-[12.5px] font-medium leading-snug text-negative">
          <p>AXIS ya recuerda el máximo de cosas. Para guardar esta nota olvidaría:</p>
          <ul className="list-disc pl-4">
            {evicted.map((m) => (
              <li key={m.id}>«{m.content}»</li>
            ))}
          </ul>
          <Button variant="secondary" fullWidth disabled={busy} onClick={() => accept(evicted.map((m) => m.id))}>
            Olvidarlas y aceptar
          </Button>
        </div>
      )}
      {error && <p className="text-[12.5px] font-medium text-negative">{error}</p>}

      {reading && (
        <div className="space-y-2">
          <Button fullWidth disabled={busy || !built?.ok} onClick={() => accept()}>
            Aceptar
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" fullWidth disabled={busy || !(needsAmount || isGoal || needsObjective)} onClick={() => setAdjusting((v) => !v)}>
              {adjusting ? 'Listo' : 'Ajustar'}
            </Button>
            <Button variant="ghost" fullWidth disabled={busy} onClick={ignore}>
              Ignorar
            </Button>
          </div>
          <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
            {note ? 'Ignorar la deja como nota que no cuenta para el plan.' : 'Ignorar no guarda nada.'} Nada cambia hasta que aceptes.
          </p>
        </div>
      )}

      {onConvertInstead && (
        <button type="button" onClick={onConvertInstead} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
          Prefiero convertirla en un dato a mano
        </button>
      )}
    </div>
  )
}

function estimateSentence(reading: NoteReading): string {
  const e = reading.estimate
  if (!e) return ''
  const range = e.lowCents === e.highCents ? formatCents(e.lowCents) : `entre ${formatCents(e.lowCents)} y ${formatCents(e.highCents)}`
  if (e.basis === 'typical') return `Algo así suele costar ${range}.`
  return `Con lo que ${e.basis === 'income' ? 'ingresas' : 'gastas'} al mes, serían ${range}.`
}

const ARROW = { up: '↑', down: '↓', same: '=' } as const

function Rows({ rows }: { rows: PreviewRow[] }) {
  return (
    <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1.5 text-[12.5px]">
      <span />
      <span className="text-right font-semibold text-muted-foreground">Ahora</span>
      <span className="text-right font-semibold text-muted-foreground">Con el cambio</span>
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <span className="font-medium text-grafito/80">{r.label}</span>
          <span className="whitespace-nowrap text-right font-semibold tabular-nums text-grafito">{r.before}</span>
          <span className={cn('whitespace-nowrap text-right font-bold tabular-nums', r.tone === 'good' ? 'text-finax-dark' : r.tone === 'bad' ? 'text-negative' : r.direction === 'same' ? 'text-grafito' : 'text-axis-indigo')}>
            <span aria-hidden className="mr-1">
              {ARROW[r.direction]}
            </span>
            <span className="sr-only">{r.direction === 'up' ? 'sube a' : r.direction === 'down' ? 'baja a' : 'igual,'} </span>
            {r.after}
          </span>
        </div>
      ))}
    </div>
  )
}
