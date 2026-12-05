/**
 * Fase 4 — notas sin cifras que cambian el plan («Esto cambia tu plan así»).
 *
 * Caso base: adulto, 3 meses completos con 2.000 € de ingreso y 1.400 € de gasto, 6.000 € líquidos, perfil a
 * largo plazo y equilibrado. Cada nota de prueba no lleva cifras: AXIS la clasifica, estima el importe, propone
 * los cambios y la vista previa recalcula el plan con las reglas de siempre.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext, withPlanAdjustments, type FinancialSnapshot } from '../context'
import { validateImportedMemories, pendingPlanNotes, planAdjustmentsOf } from '../chat/memory'
import { memoryUsage } from '../chat/memory-editor'
import type { UserMemory } from '../chat/types'
import { buildNoteChanges, interpretNote, readingForChoice, goalDateFor, type NoteBasis, type NoteKind } from '../plan/note-impact'
import { orderWithChanges, previewNoteChanges, applyNoteChanges } from '../plan/note-preview'
import type { AxisMemory, ClosedMonth } from '../types'
import type { MemoryFact } from '../profile/types'
import { gasto, ingreso, objective, snapshot } from './fixtures'

const ASOF = '2026-12-05'
const INFLATION = { pct: 2, source: 'assumption' } as const
const at = Date.parse('2026-08-01T12:00:00')

const base: FinancialSnapshot = snapshot({
  config: { key: 'config', initialBalanceCents: 420_000, configuredAt: at, updatedAt: at },
  movements: ['2026-09', '2026-10', '2026-11'].flatMap((m) => [ingreso(`${m}-01`, 200_000), gasto(`${m}-10`, 140_000)]),
})
const fact = (f: MemoryFact, i: number) => ({ id: `f${i}`, updatedAt: 1, fact: f })
const memory: AxisMemory = {
  profileFacts: [
    fact({ kind: 'horizon', value: 'long' }, 1),
    fact({ kind: 'riskAttitude', value: 'balanced' }, 2),
    fact({ kind: 'adult', value: true }, 3),
    fact({ kind: 'work', value: 'employee' }, 4),
    fact({ kind: 'investingExperience', value: 'some' }, 5),
  ],
}
const basisFor = (s: FinancialSnapshot = base): NoteBasis => ({
  asOf: ASOF,
  incomeCents: 200_000,
  spendingCents: 140_000,
  objectives: s.objectives.filter((o) => o.achievedAt === undefined).map((o) => ({ id: o.id, name: o.name })),
})

function run(text: string, s: FinancialSnapshot = base) {
  const basis = basisFor(s)
  const reading = interpretNote(text, basis)
  assert.ok(reading, `AXIS entiende «${text}»`)
  const built = buildNoteChanges(reading, { amountCents: reading.amountCents, monthsAhead: reading.monthsAhead }, basis)
  assert.ok(built.ok, `cambios para «${text}»: ${built.ok ? '' : built.error}`)
  const preview = previewNoteChanges({ snapshot: s, memory, changes: built.changes, asOf: ASOF, inflation: INFLATION, now: 1 })
  return { reading, changes: built.changes, preview }
}

describe('el plan de partida', () => {
  it('reparte: ahorra 600 € al mes y propone invertir', () => {
    const p = previewNoteChanges({ snapshot: base, memory, changes: [], asOf: ASOF, inflation: INFLATION })
    assert.equal(p.before.plan.status, 'ready')
    assert.equal(p.before.savingsCents, 60_000)
    assert.equal(p.before.liquidCents, 600_000)
    assert.ok(p.before.investCents > 0)
    assert.deepEqual(p.after.savingsCents, p.before.savingsCents)
  })
})

describe('10+ notas sin cifras dan propuestas razonables', () => {
  const cases: Array<{ text: string; kind: NoteKind; range?: [number, number]; check: (r: ReturnType<typeof run>) => void }> = [
    {
      text: 'He tenido un imprevisto con el coche',
      kind: 'imprevisto',
      range: [20_000, 80_000],
      check: ({ preview, reading }) => {
        assert.equal(preview.after.liquidCents, preview.before.liquidCents - (reading.amountCents ?? 0))
        assert.equal(preview.after.savingsCents, preview.before.savingsCents, 'un imprevisto no cambia lo de cada mes')
      },
    },
    {
      text: 'Este mes me voy de viaje',
      kind: 'gasto-futuro',
      range: [30_000, 120_000],
      check: ({ reading, changes, preview }) => {
        assert.equal(reading.monthsAhead, 0)
        const goal = changes.find((c) => c.kind === 'goal')
        assert.ok(goal && goal.kind === 'goal' && goal.first && goal.targetDate === '2026-12-31')
        assert.equal(preview.after.liquidCents, preview.before.liquidCents, 'apartar no gasta')
        assert.ok(preview.after.investCents <= preview.before.investCents, 'lo apartado para el viaje no se invierte')
      },
    },
    {
      text: 'Me han subido el sueldo',
      kind: 'ingresos',
      range: [6_000, 20_000],
      check: ({ preview, reading }) => assert.equal(preview.after.savingsCents, (preview.before.savingsCents ?? 0) + (reading.amountCents ?? 0)),
    },
    {
      text: 'Me he quedado sin trabajo',
      kind: 'situacion',
      check: ({ preview, reading }) => {
        assert.equal(reading.amountCents, 200_000, 'deja de ingresar todo su sueldo')
        assert.equal(preview.after.plan.status, 'blocked', 'sin ingresos no se reparte nada')
        assert.ok((preview.after.cushionTargetCents ?? 0) > (preview.before.cushionTargetCents ?? 0), 'colchón más grande')
        assert.equal(preview.after.investCents, 0)
      },
    },
    {
      text: 'Vamos a tener un bebé',
      kind: 'situacion',
      range: [20_000, 50_000],
      check: ({ preview }) => {
        assert.ok((preview.after.cushionTargetCents ?? 0) > (preview.before.cushionTargetCents ?? 0))
        assert.ok((preview.after.savingsCents ?? 0) < (preview.before.savingsCents ?? 0))
      },
    },
    {
      text: 'Me independizo y me voy a vivir solo',
      kind: 'situacion',
      range: [50_000, 90_000],
      check: ({ preview }) => assert.ok((preview.after.spendingCents ?? 0) > (preview.before.spendingCents ?? 0)),
    },
    {
      text: 'Tengo que ir al dentista',
      kind: 'imprevisto',
      range: [8_000, 60_000],
      check: ({ changes }) => assert.ok(changes[0].kind === 'expense' && changes[0].category === 'Salud'),
    },
    {
      text: 'Se me ha roto el móvil',
      kind: 'imprevisto',
      range: [15_000, 70_000],
      check: ({ preview }) => assert.ok(preview.after.liquidCents < preview.before.liquidCents),
    },
    {
      text: 'Quiero ahorrar más',
      kind: 'prioridades',
      range: [7_000, 21_000],
      check: ({ preview }) => assert.ok((preview.after.savingsCents ?? 0) > (preview.before.savingsCents ?? 0)),
    },
    {
      text: 'Prefiero no arriesgar tanto con mi dinero',
      kind: 'prioridades',
      check: ({ preview, reading }) => {
        assert.equal(reading.amountLabel, null, 'no hace falta importe')
        assert.ok(preview.after.investCents < preview.before.investCents, 'invierte menos a largo plazo')
      },
    },
    {
      text: 'En navidad tengo los regalos de la familia',
      kind: 'gasto-futuro',
      range: [10_000, 40_000],
      check: ({ reading }) => assert.equal(reading.monthsAhead, 0),
    },
    {
      text: 'Me he apuntado al gimnasio',
      kind: 'situacion',
      range: [2_000, 5_000],
      check: ({ preview, reading }) => assert.equal(preview.after.savingsCents, (preview.before.savingsCents ?? 0) - (reading.amountCents ?? 0)),
    },
  ]

  for (const c of cases) {
    it(`«${c.text}»`, () => {
      const r = run(c.text)
      assert.equal(r.reading.kind, c.kind)
      assert.equal(r.reading.amountFromNote, false)
      if (c.range) {
        assert.ok(r.reading.estimate, 'estima aunque no haya cifras')
        assert.ok(r.reading.amountCents !== null && r.reading.amountCents >= c.range[0] && r.reading.amountCents <= c.range[1], `importe ${r.reading.amountCents} en ${c.range}`)
      }
      assert.ok(r.preview.rows.length >= 2, 'siempre enseña ahorro e inversión del mes')
      assert.ok(r.preview.headline.length > 0)
      c.check(r)
    })
  }

  it('el imprevisto con el coche estima 200–800 € y propone 500 €', () => {
    const r = interpretNote('He tenido un imprevisto con el coche', basisFor())
    assert.deepEqual(r?.estimate, { lowCents: 20_000, highCents: 80_000, basis: 'typical' })
    assert.equal(r?.amountCents, 50_000)
  })

  it('si la nota trae una cifra, manda la cifra', () => {
    const r = interpretNote('El taller del coche me ha costado 320 €', basisFor())
    assert.equal(r?.amountCents, 32_000)
    assert.equal(r?.amountFromNote, true)
  })

  it('un imprevisto con fecha futura se planifica como gasto que viene', () => {
    const r = interpretNote('El mes que viene tengo que llevar el coche al taller', basisFor())
    assert.equal(r?.kind, 'gasto-futuro')
    assert.equal(r?.monthsAhead, 1)
    assert.deepEqual(r?.actions, [{ kind: 'goal', name: 'Coche (reparación)' }])
  })

  it('«lo más importante es el piso» pone ese objetivo el primero (detrás del colchón)', () => {
    const cushion = objective({ name: 'Fondo de emergencia', targetCents: 420_000, priority: 1 })
    const piso = objective({ name: 'Entrada del piso', targetCents: 2_000_000, priority: 3 })
    const viaje = objective({ name: 'Viaje', targetCents: 100_000, priority: 2 })
    const s = { ...base, objectives: [cushion, viaje, piso] }
    const { reading, changes } = run('Lo más importante ahora es el piso', s)
    assert.equal(reading.kind, 'prioridades')
    assert.deepEqual(changes, [{ kind: 'first-goal', objectiveId: piso.id, name: piso.name }])
    const ordered = orderWithChanges(s.objectives, changes, () => assert.fail('no crea objetivos'))
    assert.deepEqual(ordered.map((o) => [o.name, o.priority]), [['Fondo de emergencia', 1], ['Entrada del piso', 2], ['Viaje', 3]])
  })
})

describe('cuando AXIS no la entiende, pregunta', () => {
  it('nota ambigua → null; el usuario elige el tipo y pone el importe', () => {
    assert.equal(interpretNote('Hoy ha sido un día raro', basisFor()), null)
    const reading = readingForChoice('imprevisto', 'Hoy ha sido un día raro', basisFor())
    assert.equal(reading.amountCents, null)
    const missing = buildNoteChanges(reading, { amountCents: null, monthsAhead: null }, basisFor())
    assert.equal(missing.ok, false)
    const ok = buildNoteChanges(reading, { amountCents: 12_000, monthsAhead: null }, basisFor())
    assert.ok(ok.ok && ok.changes[0].kind === 'expense' && ok.changes[0].cents === 12_000)
  })

  it('«No cambia mis números» no cambia nada', () => {
    const reading = readingForChoice('sin-cifras', 'Estoy pensando en cambiar de banco', basisFor())
    const built = buildNoteChanges(reading, { amountCents: null, monthsAhead: null }, basisFor())
    assert.ok(built.ok && built.changes.length === 0)
  })

  it('prioridad sin objetivo elegido → pide elegirlo', () => {
    const reading = readingForChoice('prioridad', 'quiero centrarme en otra cosa', basisFor())
    assert.equal(buildNoteChanges(reading, { amountCents: null, monthsAhead: null }, basisFor()).ok, false)
  })
})

describe('recálculo: lo aceptado cambia el plan de verdad', () => {
  it('un cambio de cada mes ajusta solo los meses anteriores al cambio (nunca dos veces)', () => {
    const months: ClosedMonth[] = [
      { key: '2026-11', incomeCents: 200_000, expenseCents: 140_000, movementCount: 2 },
      { key: '2026-12', incomeCents: 210_000, expenseCents: 140_000, movementCount: 2 },
    ]
    const out = withPlanAdjustments(months, [{ fromMonth: '2026-12', incomeDeltaCents: 10_000, expenseDeltaCents: 0 }])
    assert.equal(out[0].incomeCents, 210_000, 'noviembre aún no lo trae')
    assert.equal(out[1].incomeCents, 210_000, 'diciembre ya lo trae: no se suma otra vez')
  })

  it('una bajada se come también la paga fija pendiente', () => {
    const [m] = withPlanAdjustments([{ key: '2026-11', incomeCents: 0, expenseCents: 30_000, movementCount: 1, pendingFixedIncomeCents: 3_500 }], [{ fromMonth: '2026-12', incomeDeltaCents: -3_500, expenseDeltaCents: 0 }])
    assert.equal(m.incomeCents, 0)
    assert.equal(m.pendingFixedIncomeCents, undefined)
  })

  it('el contexto con el ajuste guardado da el mismo plan que la vista previa', () => {
    const { changes, preview } = run('Me han subido el sueldo')
    const adjustment = changes.find((c) => c.kind === 'monthly')
    assert.ok(adjustment && adjustment.kind === 'monthly')
    // Lo que hace «Aceptar»: el ajuste queda en la nota y el panorama lo pasa al contexto.
    const saved = { ...base, planAdjustments: [adjustment.adjustment] }
    const again = previewNoteChanges({ snapshot: saved, memory, changes: [], asOf: ASOF, inflation: INFLATION })
    assert.equal(again.before.savingsCents, preview.after.savingsCents)
    assert.equal(again.before.investCents, preview.after.investCents)
    assert.equal(buildFinancialContext(saved, ASOF).flows.closedMonths.every((m) => m.incomeCents === 200_000 + adjustment.adjustment.incomeDeltaCents), true)
  })

  it('el reparto ideal se recalcula (más colchón sin trabajo)', () => {
    const { preview } = run('Me he quedado sin trabajo')
    assert.ok(preview.splitRows.some((r) => r.label === 'Colchón' && r.direction === 'up'))
  })

  it('la vista previa no toca los datos originales', () => {
    const before = JSON.stringify(base)
    const { changes } = run('Este mes me voy de viaje')
    applyNoteChanges(base, memory, changes, 1)
    assert.equal(JSON.stringify(base), before)
  })

  it('la fecha de un gasto que viene: fin de mes o el día 1 del mes en que hace falta', () => {
    assert.equal(goalDateFor(0, '2026-02-10'), '2026-02-28')
    assert.equal(goalDateFor(7, '2026-12-05'), '2027-07-01')
  })
})

describe('la nota recuerda lo que cambió', () => {
  const note = (extra: Partial<UserMemory> = {}): UserMemory => ({
    id: 'n1',
    content: 'He tenido un imprevisto con el coche.',
    category: 'context',
    importance: 'high',
    confidence: 1,
    source: 'manual',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  })
  const change = { summary: 'Tus ingresos de cada mes suben 130 €', appliedAt: 5, adjustment: { fromMonth: '2026-12', incomeDeltaCents: 13_000, expenseDeltaCents: 0 } }

  it('una nota usada ya no se pide convertir y su ajuste llega al plan', () => {
    const list = [note({ planChange: change }), note({ id: 'n2' })]
    assert.deepEqual(pendingPlanNotes(list).map((m) => m.id), ['n2'])
    assert.deepEqual(planAdjustmentsOf(list), [change.adjustment])
    assert.match(memoryUsage(undefined, false, change.summary), /^Ya cuenta en tu plan: tus ingresos de cada mes suben 130 €\./)
  })

  it('la copia de seguridad conserva `planChange` y rechaza uno mal formado', () => {
    const ok = validateImportedMemories([note({ planChange: change })])
    assert.ok(ok.ok && ok.memories[0].planChange?.adjustment?.incomeDeltaCents === 13_000)
    assert.equal(validateImportedMemories([note({ planChange: { ...change, adjustment: { ...change.adjustment, fromMonth: '2026-13' } } })]).ok, false)
    assert.equal(validateImportedMemories([note({ planChange: { summary: '', appliedAt: 1 } })]).ok, false)
  })
})
