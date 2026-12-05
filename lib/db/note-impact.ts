/**
 * «Aceptar» en «Esto cambia tu plan así» (fase 4): guarda los cambios de una nota sin cifras por las vías de
 * siempre, en UNA transacción (o todo o nada):
 *
 *   gasto o ingreso puntual  → un movimiento puntual con fecha de hoy
 *   gasto que viene          → un objetivo (los cercanos, los primeros del reparto detrás del colchón)
 *   «pasa a ser lo primero»  → el orden del reparto
 *   dato de perfil           → una memoria con su dato (sustituye a la del mismo tipo)
 *   cambio de cada mes       → el ajuste se guarda en la nota (`planChange.adjustment`)
 *
 * La nota se guarda siempre en la memoria de AXIS con lo que cambió (`planChange`). Nunca expulsa memorias en
 * silencio: si llegar al tope obliga a olvidar alguna, no escribe nada y devuelve cuáles (`needs-confirmation`).
 * El cálculo es el de `previewNoteChanges`: lo que se ve en la vista previa es lo que queda.
 */
import { applyProposals } from '../axis/chat/memory'
import { manualProposal } from '../axis/chat/memory-editor'
import type { MemoryProposal, NotePlanChange, UserMemory } from '../axis/chat/types'
import { PROFILE_QUESTIONS } from '../axis/profile/questionnaire'
import type { MemoryFact } from '../axis/profile/types'
import { changesSummary, type NoteChange } from '../axis/plan/note-impact'
import { orderWithChanges } from '../axis/plan/note-preview'
import { centsToInputValue } from '../money'
import { requiresMotivo, type Movement } from '../types'
import { db, newId } from './db'

export type NoteApplyResult = { status: 'applied'; noteId: string | null } | { status: 'needs-confirmation'; evicted: UserMemory[] } | { status: 'rejected'; error: string }

const sameFact = (a: MemoryFact, b: MemoryFact) => JSON.stringify(a) === JSON.stringify(b)

/** La memoria de un dato de perfil, con el mismo texto que pondría «Tu perfil». */
export function factProposal(fact: MemoryFact): MemoryProposal | null {
  if (fact.kind === 'minLiquidity') {
    const built = manualProposal({ kind: 'minLiquidity', amount: centsToInputValue(fact.cents) })
    return built.ok ? built.proposal : null
  }
  const question = PROFILE_QUESTIONS.find((q) => q.id === fact.kind)
  const option = question?.options.find((o) => sameFact(o.fact, fact))
  if (!question || !option) return null
  return {
    content: option.content,
    category: question.id === 'horizon' || question.id === 'riskAttitude' || question.id === 'lossCapacity' ? 'preference' : 'context',
    importance: 'high',
    confidence: 1,
    replacesId: null,
    fact,
    origin: 'manual',
  }
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Guarda los cambios aceptados y la nota. `noteId`: la nota ya guardada de la que salen (se le añade lo que
 * cambió); sin él, `text` se guarda como nota nueva. Sin cambios («No cambia mis números»), la nota se guarda
 * marcada como «No cuenta para el plan».
 */
export async function applyNoteChanges(input: { text: string; noteId?: string; changes: readonly NoteChange[]; now?: number; confirmedEvictions?: readonly string[] }): Promise<NoteApplyResult> {
  const now = input.now ?? Date.now()
  const { changes } = input
  const factProposals: MemoryProposal[] = []
  for (const c of changes) {
    if (c.kind !== 'fact') continue
    const p = factProposal(c.fact)
    if (!p) return { status: 'rejected', error: 'Ese dato de tu perfil no se puede guardar así.' }
    factProposals.push(p)
  }
  const adjustment = changes.find((c): c is Extract<NoteChange, { kind: 'monthly' }> => c.kind === 'monthly')?.adjustment
  const planChange: NotePlanChange | undefined = changes.length > 0 ? { summary: changesSummary(changes), appliedAt: now, ...(adjustment ? { adjustment } : {}) } : undefined
  const noteProposal = input.noteId ? null : manualProposal({ kind: 'note', text: input.text })
  if (noteProposal && !noteProposal.ok) return { status: 'rejected', error: noteProposal.error }

  return db.transaction('rw', [db.movements, db.objectives, db.axisMemories], async () => {
    // 1) Memorias primero: si el tope obliga a olvidar alguna sin confirmar, no se escribe nada.
    const current = await db.axisMemories.toArray()
    const existingNote = input.noteId ? current.find((m) => m.id === input.noteId) : undefined
    if (input.noteId && (!existingNote || existingNote.fact !== undefined)) return { status: 'rejected' as const, error: 'La nota ya no existe.' }
    const proposals = [...factProposals, ...(noteProposal?.ok ? [noteProposal.proposal] : [])]
    let memories = current
    if (proposals.length > 0) {
      const outcome = applyProposals(current, proposals, now, newId)
      if (outcome.action === 'rejected') return { status: 'rejected' as const, error: 'No se ha podido guardar en la memoria de AXIS.' }
      const confirmed = input.confirmedEvictions ?? []
      if (outcome.evicted.some((m) => !confirmed.includes(m.id))) return { status: 'needs-confirmation' as const, evicted: outcome.evicted }
      memories = outcome.memories
    }
    // La nota: la que ya existía o la recién creada (texto igual y sin dato).
    const noteContent = noteProposal?.ok ? fold(noteProposal.proposal.content) : null
    const note = existingNote ? memories.find((m) => m.id === existingNote.id) : memories.find((m) => m.fact === undefined && fold(m.content) === noteContent)
    if (note) {
      const { planIgnored: _ignored, planChange: _previous, ...rest } = note
      void _ignored
      void _previous
      const updated: UserMemory = { ...rest, updatedAt: now, ...(planChange ? { planChange } : { planIgnored: true as const }) }
      memories = memories.map((m) => (m.id === note.id ? updated : m))
    }
    const keep = new Set(memories.map((m) => m.id))
    await Promise.all(current.filter((m) => !keep.has(m.id)).map((m) => db.axisMemories.delete(m.id)))
    await db.axisMemories.bulkPut(memories)

    // 2) Movimientos puntuales.
    for (const c of changes) {
      if (c.kind !== 'expense' && c.kind !== 'income') continue
      const category = c.kind === 'expense' ? c.category : 'Otros'
      const movement: Movement = {
        id: newId(),
        type: c.kind === 'expense' ? 'gasto' : 'ingreso',
        amountCents: c.cents,
        date: c.date,
        category,
        ...(requiresMotivo(category) ? { motivo: c.motivo } : { nota: c.motivo }),
        puntual: true,
        createdAt: now,
        updatedAt: now,
      }
      await db.movements.add(movement)
    }

    // 3) Objetivos: el nuevo y el orden del reparto, como en la vista previa.
    if (changes.some((c) => c.kind === 'goal' || c.kind === 'first-goal')) {
      const all = await db.objectives.toArray()
      const created: string[] = []
      const ordered = orderWithChanges(all, changes, (c) => {
        const id = newId()
        created.push(id)
        return { id, name: c.name, targetCents: c.cents, targetDate: c.targetDate, currentCents: 0, createdAt: now, updatedAt: now }
      })
      for (const o of ordered) {
        if (created.includes(o.id)) await db.objectives.add(o)
        else if (all.find((x) => x.id === o.id)?.priority !== o.priority) await db.objectives.update(o.id, { priority: o.priority, updatedAt: now })
      }
    }
    return { status: 'applied' as const, noteId: note?.id ?? null }
  })
}
