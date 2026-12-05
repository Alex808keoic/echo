/**
 * «Aceptar» en «Esto cambia tu plan así» (fase 4): lo que se guarda produce el mismo plan que la vista previa,
 * y la nota queda en la memoria de AXIS con lo que cambió. IndexedDB simulada (fake-indexeddb).
 */
import 'fake-indexeddb/auto'
import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db'
import { clearAllData } from '../backup'
import { listUserMemories, saveAcceptedProposal } from '../axis-memories'
import { applyNoteChanges } from '../note-impact'
import { getAxisMemory } from '../axis-memory'
import { planAdjustmentsOf, pendingPlanNotes } from '../../axis/chat/memory'
import { buildNoteChanges, interpretNote, type NoteBasis } from '../../axis/plan/note-impact'
import { previewNoteChanges } from '../../axis/plan/note-preview'
import type { FinancialSnapshot } from '../../axis/context'
import { gasto, ingreso } from '../../axis/__tests__/fixtures'
import { activeInOrder } from '../../finance/objectives'

const ASOF = '2026-12-05'
const INFLATION = { pct: 2, source: 'assumption' } as const
const at = Date.parse('2026-08-01T12:00:00')

async function seed() {
  await db.config.put({ key: 'config', initialBalanceCents: 420_000, configuredAt: at, updatedAt: at })
  await db.movements.bulkAdd(['2026-09', '2026-10', '2026-11'].flatMap((m) => [ingreso(`${m}-01`, 200_000), gasto(`${m}-10`, 140_000)]))
  await db.objectives.add({ id: 'cushion', name: 'Fondo de emergencia', targetCents: 420_000, currentCents: 0, priority: 1, createdAt: 1, updatedAt: 1 })
  await db.objectives.add({ id: 'piso', name: 'Entrada del piso', targetCents: 2_000_000, currentCents: 0, priority: 2, createdAt: 2, updatedAt: 2 })
}

/** Lo que verá la app: los datos de Dexie y los ajustes de las notas aceptadas. */
async function snapshotNow(): Promise<FinancialSnapshot> {
  const memories = await listUserMemories()
  const adjustments = planAdjustmentsOf(memories)
  return {
    config: (await db.config.get('config')) ?? null,
    movements: await db.movements.toArray(),
    objectives: await db.objectives.toArray(),
    positions: [],
    ...(adjustments.length > 0 ? { planAdjustments: adjustments } : {}),
  }
}

async function basisNow(): Promise<NoteBasis> {
  const objectives = activeInOrder(await db.objectives.toArray())
  return { asOf: ASOF, incomeCents: 200_000, spendingCents: 140_000, objectives: objectives.map((o) => ({ id: o.id, name: o.name })) }
}

async function accept(text: string) {
  const basis = await basisNow()
  const reading = interpretNote(text, basis)
  assert.ok(reading)
  const built = buildNoteChanges(reading, { amountCents: reading.amountCents, monthsAhead: reading.monthsAhead }, basis)
  assert.ok(built.ok)
  const preview = previewNoteChanges({ snapshot: await snapshotNow(), memory: await getAxisMemory(), changes: built.changes, asOf: ASOF, inflation: INFLATION })
  const result = await applyNoteChanges({ text, changes: built.changes })
  assert.equal(result.status, 'applied')
  const after = previewNoteChanges({ snapshot: await snapshotNow(), memory: await getAxisMemory(), changes: [], asOf: ASOF, inflation: INFLATION })
  return { preview, after, changes: built.changes }
}

describe('Aceptar una nota sin cifras', () => {
  beforeEach(async () => {
    if (!db.isOpen()) await db.open()
    await clearAllData()
    await seed()
  })

  it('imprevisto: apunta el gasto puntual y el plan queda como en la vista previa', async () => {
    const { preview, after } = await accept('He tenido un imprevisto con el coche')
    const added = (await db.movements.toArray()).find((m) => m.category === 'Transporte')
    assert.ok(added && added.puntual === true && added.amountCents === 50_000 && added.date === ASOF && added.nota === 'Imprevisto con el coche')
    assert.equal(after.before.liquidCents, preview.after.liquidCents)
    assert.equal(after.before.investCents, preview.after.investCents)
    const [note] = await listUserMemories()
    assert.equal(note.content, 'He tenido un imprevisto con el coche')
    assert.match(note.planChange?.summary ?? '', /^Gasto puntual de 500/)
    assert.equal(pendingPlanNotes([note]).length, 0, 'ya no pide convertirla')
  })

  it('subida de sueldo: el ajuste se guarda en la nota y el ahorro sube igual que en la vista previa', async () => {
    const { preview, after } = await accept('Me han subido el sueldo')
    assert.equal(after.before.savingsCents, preview.after.savingsCents)
    assert.ok((after.before.savingsCents ?? 0) > 60_000)
    assert.equal((await db.movements.count()), 6, 'no inventa movimientos')
  })

  it('viaje este mes: objetivo nuevo detrás del colchón y delante del piso', async () => {
    const { preview, after } = await accept('Este mes me voy de viaje')
    const ordered = activeInOrder(await db.objectives.toArray()).map((o) => o.name)
    assert.deepEqual(ordered, ['Fondo de emergencia', 'Viaje', 'Entrada del piso'])
    assert.equal(after.before.investCents, preview.after.investCents)
    assert.equal(after.before.firstStep, preview.after.firstStep)
  })

  it('sin trabajo: guarda el dato de perfil y el ajuste; el colchón crece', async () => {
    const { preview, after } = await accept('Me he quedado sin trabajo')
    const memories = await listUserMemories()
    assert.ok(memories.some((m) => m.fact?.kind === 'work' && m.fact.value === 'unemployed'))
    assert.ok(memories.some((m) => m.fact === undefined && m.planChange?.adjustment?.incomeDeltaCents === -200_000))
    assert.equal(after.before.cushionTargetCents, preview.after.cushionTargetCents)
    assert.equal(after.before.plan.status, 'blocked')
  })

  it('una nota ya guardada: se le añade lo que cambió (sin duplicarla)', async () => {
    await saveAcceptedProposal({ content: 'Se me ha roto el móvil.', category: 'context', importance: 'high', confidence: 1, replacesId: null, origin: 'manual' })
    const [existing] = await listUserMemories()
    const basis = await basisNow()
    const reading = interpretNote(existing.content, basis)
    assert.ok(reading)
    const built = buildNoteChanges(reading, { amountCents: 30_000, monthsAhead: null }, basis)
    assert.ok(built.ok)
    assert.equal((await applyNoteChanges({ text: existing.content, noteId: existing.id, changes: built.changes })).status, 'applied')
    const memories = await listUserMemories()
    assert.equal(memories.length, 1)
    assert.match(memories[0].planChange?.summary ?? '', /300/)
  })

  it('sin cambios: la nota se guarda como «No cuenta para el plan»', async () => {
    assert.equal((await applyNoteChanges({ text: 'Estoy pensando en cambiar de banco', changes: [] })).status, 'applied')
    const [note] = await listUserMemories()
    assert.equal(note.planIgnored, true)
    assert.equal(note.planChange, undefined)
  })
})
