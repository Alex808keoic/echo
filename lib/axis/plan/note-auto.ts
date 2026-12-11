/**
 * Notas que cuentan solas (2026-12-11, a petición del usuario). Antes, una nota sin cifras solo contaba si el
 * usuario la convertía a mano en «Esto cambia tu plan así». Ahora AXIS la interpreta con las mismas reglas fijas
 * (`interpretNote`) y decide qué hacer con ella:
 *
 *   applied   cambia tus números: el plan la usa con el importe de la nota o el estimado. No escribe nada en tus
 *             datos: solo cambia la copia con la que se calcula AXIS (`withNoteChanges`).
 *   matches   dice lo mismo que tus datos o tu perfil: ya cuenta.
 *   suggests  choca con una respuesta tuya de «Tu perfil»: tu respuesta manda; el plan te pide revisarla.
 *   context   no cambia números por naturaleza (ingresos que aún no cobras, querer que el dinero crezca): AXIS la
 *             tiene en cuenta al hablar contigo.
 *   unread    no la entiende (o no sabe el importe): sigue pidiendo que la aclares.
 *
 * Prudencia de asesor: lo puntual solo cuenta si la nota es de los últimos `ONE_OFF_NOTE_DAYS` días y no hay un
 * movimiento parecido apuntado (si no, se contaría dos veces); un gasto que viene con la fecha ya pasada, o que ya
 * es un objetivo tuyo, no cuenta; un mínimo de liquidez solo con la cifra escrita en la nota. Pura y determinista.
 */
import type { Movement, Objective } from '../../types'
import { pendingPlanNotes } from '../chat/memory'
import type { UserMemory } from '../chat/types'
import { buildFinancialContext, type FinancialSnapshot } from '../context'
import { profileFactsOf } from '../profile/derive'
import type { MemoryFact } from '../profile/types'
import { usualMonthlyExpense, usualMonthlyIncome } from '../rules/shared'
import type { ProfileFactEntry } from '../types'
import { buildNoteChanges, describeChange, interpretNote, type NoteBasis, type NoteChange } from './note-impact'
import { orderWithChanges } from './note-preview'

export type NoteUseStatus = 'applied' | 'matches' | 'suggests' | 'context' | 'unread'

export interface NoteUse {
  noteId: string
  status: NoteUseStatus
  /** Lo que AXIS ha entendido, en pocas palabras (`null` si no la entiende). */
  title: string | null
  /** Qué hace con ella, en una frase para «Lo que AXIS sabe de ti» y para el plan. */
  summary: string
  /** El importe es una estimación de AXIS (la nota no traía cifra). */
  estimated: boolean
  /** Lo que se aplica a la copia de tus datos (solo en `applied`). */
  changes: NoteChange[]
  /** En `suggests`: lo que dice la nota frente a lo que respondiste. */
  suggestion?: { fact: MemoryFact; text: string }
  createdAt: number
  updatedAt: number
}

/** Lo puntual (un imprevisto, un dinero extra) solo cuenta si la nota es reciente. */
export const ONE_OFF_NOTE_DAYS = 60
const DAY_MS = 86_400_000

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()
const sameFact = (a: MemoryFact, b: MemoryFact) => JSON.stringify(a) === JSON.stringify(b)
const lower = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`

/** Lo que respondiste en «Tu perfil» (el dato más reciente de cada tipo). */
function explicitFacts(memories: readonly UserMemory[]): Map<MemoryFact['kind'], MemoryFact> {
  const latest = new Map<MemoryFact['kind'], ProfileFactEntry>()
  for (const e of profileFactsOf([...memories])) {
    const prev = latest.get(e.fact.kind)
    if (!prev || e.updatedAt > prev.updatedAt) latest.set(e.fact.kind, e)
  }
  return new Map([...latest].map(([k, e]) => [k, e.fact]))
}

/** ¿Ya hay apuntado un movimiento parecido desde unos días antes de la nota? Entonces no se cuenta dos veces. */
function alreadyRecorded(c: Extract<NoteChange, { kind: 'expense' | 'income' }>, movements: readonly Movement[]): boolean {
  const type = c.kind === 'expense' ? 'gasto' : 'ingreso'
  const from = isoDay(Date.parse(c.date) - 7 * DAY_MS)
  return movements.some((m) => m.type === type && m.date >= from && m.amountCents >= c.cents / 2 && m.amountCents <= c.cents * 2)
}

function factText(fact: MemoryFact): string {
  return describeChange({ kind: 'fact', fact }).replace(/^Tu perfil: /, '')
}

export interface NotesInput {
  memories: readonly UserMemory[]
  /** Tus datos, para estimar importes y no contar dos veces. Sin ellos, solo se leen los datos de perfil. */
  snapshot?: FinancialSnapshot
  now: number
}

/** Qué hace AXIS con cada nota que todavía no has convertido ni descartado. */
export function readNotesForPlan({ memories, snapshot, now }: NotesInput): NoteUse[] {
  const notes = pendingPlanNotes([...memories]).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  if (notes.length === 0) return []
  const today = isoDay(now)
  const explicit = explicitFacts(memories)
  // Lo habitual de cada mes, solo si alguna nota lo necesita para estimar (es lo más caro de calcular).
  let usual: { incomeCents: number | null; spendingCents: number | null } | undefined
  const usualOf = () => {
    if (!usual) {
      const months = snapshot ? buildFinancialContext(snapshot, today).flows.closedMonths : undefined
      usual = { incomeCents: usualMonthlyIncome(months), spendingCents: usualMonthlyExpense(months) }
    }
    return usual
  }
  const activeGoals = (snapshot?.objectives ?? []).filter((o) => o.achievedAt === undefined)
  const goalNames = new Set(activeGoals.map((o) => fold(o.name)))

  return notes.map((note): NoteUse => {
    const base = { noteId: note.id, createdAt: note.createdAt, updatedAt: note.updatedAt, estimated: false, changes: [] as NoteChange[] }
    const unread = (title: string | null, summary: string): NoteUse => ({ ...base, status: 'unread', title, summary })
    const written = isoDay(note.createdAt)
    const basisOf = (withUsual: boolean): NoteBasis => ({
      asOf: written,
      incomeCents: withUsual ? usualOf().incomeCents : null,
      spendingCents: withUsual ? usualOf().spendingCents : null,
      objectives: activeGoals.map((o) => ({ id: o.id, name: o.name })),
    })
    let basis = basisOf(false)
    let reading = interpretNote(note.content, basis)
    if (!reading) return unread(null, 'AXIS no sabe qué cambia esta nota: dile qué es o márcala como que no cuenta.')
    if (reading.actions.length === 0) return { ...base, status: 'context', title: reading.title, summary: reading.meaning }
    // Con importe: se vuelve a leer con lo habitual de cada mes, que es de donde salen algunas estimaciones.
    if (reading.amountLabel !== null && snapshot) {
      basis = basisOf(true)
      reading = interpretNote(note.content, basis) ?? reading
    }
    const amountCents = reading.amountCents
    if (reading.amountLabel !== null && amountCents === null) return unread(reading.title, `AXIS entiende «${reading.title.toLowerCase()}», pero no cuánto: dile el importe.`)
    const built = buildNoteChanges(reading, { amountCents, monthsAhead: reading.monthsAhead }, basis)
    if (!built.ok) return unread(reading.title, built.error)

    const kept: NoteChange[] = []
    let matched = false
    let suggestion: NoteUse['suggestion']
    for (const c of built.changes) {
      if (c.kind === 'fact') {
        if (c.fact.kind === 'minLiquidity' && !reading.amountFromNote) continue
        const answered = explicit.get(c.fact.kind)
        if (!answered) kept.push(c)
        else if (sameFact(answered, c.fact)) matched = true
        else suggestion = { fact: c.fact, text: `Una nota dice que ${factText(c.fact)}; en «Tu perfil» pusiste que ${factText(answered)}` }
        continue
      }
      if (c.kind === 'expense' || c.kind === 'income') {
        const old = Date.parse(today) - Date.parse(c.date) > ONE_OFF_NOTE_DAYS * DAY_MS
        if (old || alreadyRecorded(c, snapshot?.movements ?? [])) matched = true
        else kept.push(c)
        continue
      }
      if (c.kind === 'goal') {
        if (c.targetDate < today || goalNames.has(fold(c.name))) matched = true
        else kept.push(c)
        continue
      }
      kept.push(c)
    }
    const estimated = kept.some((c) => c.kind !== 'fact' && c.kind !== 'first-goal') && !reading.amountFromNote
    if (suggestion) return { ...base, status: 'suggests', title: reading.title, summary: `${suggestion.text}. Tu respuesta manda: revísala si ha cambiado.`, changes: kept, estimated, suggestion }
    if (kept.length > 0) {
      const what = kept.map((c) => describeChange(c).replace(/, con fecha de hoy$/, '')).join('. ')
      return { ...base, status: 'applied', title: reading.title, summary: `Cuenta en tu plan: ${lower(what)}.${estimated ? ' Es un importe estimado: si sabes el real, ajústalo.' : ''}`, changes: kept, estimated }
    }
    return { ...base, status: 'matches', title: reading.title, summary: matched ? 'Ya cuenta: coincide con tus datos o con tu perfil.' : reading.meaning }
  })
}

/** Una copia de tus datos con lo que cambian las notas que cuentan (`applied` y `suggests`, sin los datos de perfil). */
export function withNoteChanges(snapshot: FinancialSnapshot, uses: readonly NoteUse[]): FinancialSnapshot {
  const counted = uses.filter((u) => u.changes.length > 0)
  if (counted.length === 0) return snapshot
  const extra: Movement[] = []
  const adjustments = [...(snapshot.planAdjustments ?? [])]
  let objectives = snapshot.objectives
  for (const u of counted) {
    u.changes.forEach((c, i) => {
      const common = { id: `note-${u.noteId}-${i}`, date: (c as { date?: string }).date ?? '', puntual: true as const, createdAt: u.createdAt, updatedAt: u.updatedAt }
      if (c.kind === 'expense') extra.push({ ...common, type: 'gasto', amountCents: c.cents, category: c.category, motivo: c.motivo })
      if (c.kind === 'income') extra.push({ ...common, type: 'ingreso', amountCents: c.cents, category: 'Otros', motivo: c.motivo })
      if (c.kind === 'monthly') adjustments.push(c.adjustment)
    })
    if (u.changes.some((c) => c.kind === 'goal' || c.kind === 'first-goal'))
      objectives = orderWithChanges(objectives, u.changes, (c): Objective => ({ id: `note-${u.noteId}-goal`, name: c.name, targetCents: c.cents, targetDate: c.targetDate, currentCents: 0, createdAt: u.createdAt, updatedAt: u.updatedAt }))
  }
  return { ...snapshot, movements: extra.length > 0 ? [...snapshot.movements, ...extra] : snapshot.movements, objectives, ...(adjustments.length > 0 ? { planAdjustments: adjustments } : {}) }
}

/** Datos de perfil que aportan las notas que cuentan (solo donde no respondiste nada en «Tu perfil»). */
export function noteProfileFacts(uses: readonly NoteUse[]): ProfileFactEntry[] {
  return uses.flatMap((u) => u.changes.flatMap((c) => (c.kind === 'fact' ? [{ id: `note-${u.noteId}`.slice(0, 64), updatedAt: u.updatedAt, fact: c.fact }] : [])))
}

/** Resumen para el plan: notas que no entiende, las que chocan con tu perfil y las que cuentan con importe estimado. */
export function noteCounts(uses: readonly NoteUse[]): { unread: number; suggestions: Array<{ noteId: string; text: string }>; estimated: number } {
  return {
    unread: uses.filter((u) => u.status === 'unread').length,
    suggestions: uses.flatMap((u) => (u.suggestion ? [{ noteId: u.noteId, text: u.suggestion.text }] : [])),
    estimated: uses.filter((u) => u.status === 'applied' && u.estimated).length,
  }
}

export const NOTE_USE_LABEL: Record<NoteUseStatus, string> = {
  applied: 'Cuenta en tu plan',
  matches: 'Ya cuenta',
  suggests: 'Revisa tu perfil',
  context: 'No cambia tus números',
  unread: 'AXIS no la entiende',
}
