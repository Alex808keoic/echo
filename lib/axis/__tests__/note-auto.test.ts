/**
 * Notas que cuentan solas (2026-12-11): AXIS interpreta las notas sin cifras y decide si cambian el plan, si ya
 * coinciden con tu perfil, si chocan con él (tu respuesta manda) o si no cambian números. También, que cada paso
 * de «Tu decisión del mes» que pide revisar algo lleve a ese dato.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { interpretNote, type NoteBasis } from '../plan/note-impact'
import { noteCounts, noteProfileFacts, readNotesForPlan, withNoteChanges } from '../plan/note-auto'
import { monthChecklist } from '../plan/checklist'
import type { AllocationPlan } from '../plan/allocation'
import type { UserMemory } from '../chat/types'
import type { MemoryFact } from '../profile/types'
import { config, gasto, ingreso, snapshot } from './fixtures'

const BASIS: NoteBasis = { asOf: '2026-12-11', incomeCents: 150_000, spendingCents: 90_000, objectives: [] }
const NOW = Date.parse('2026-12-11T12:00:00Z')
const DAY = 86_400_000

let seq = 0
function note(content: string, daysAgo = 1): UserMemory {
  const at = NOW - daysAgo * DAY
  return { id: `n${++seq}`, content, category: 'context', importance: 'high', confidence: 1, source: 'manual', createdAt: at, updatedAt: at }
}
function fact(f: MemoryFact): UserMemory {
  return { id: `f${++seq}`, content: 'dato', category: 'preference', importance: 'high', confidence: 1, source: 'manual', createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, fact: f }
}
const months = () => [...['09', '10', '11'].flatMap((m) => [ingreso(`2026-${m}-01`, 150_000), gasto(`2026-${m}-10`, 90_000)])]
const snap = () => snapshot({ config: config(300_000), movements: months() })

describe('interpretNote entiende más notas', () => {
  it('notas del chat en tercera persona', () => {
    assert.equal(interpretNote('El usuario se ha quedado sin trabajo.', BASIS)?.topic, 'job-loss')
    assert.equal(interpretNote('Le han subido el sueldo este mes.', BASIS)?.topic, 'raise')
  })

  it('el plazo: «en 3 años» es medio; «dentro de 3 o 4 años», también; «no lo tocaría», largo', () => {
    const horizon = (t: string) => {
      const r = interpretNote(t, BASIS)
      const a = r?.actions[0]
      return a?.kind === 'fact' && a.fact.kind === 'horizon' ? a.fact.value : null
    }
    assert.equal(horizon('Tener cuanto más dinero en 3 años'), 'medium')
    assert.equal(horizon('Quiere maximizar su patrimonio para cuando cumpla 18 años (dentro de 3 o 4 años).'), 'medium')
    assert.equal(horizon('Cuando cumpla los 18 años, la mayoría de mi dinero no lo tocaría'), 'long')
    assert.equal(horizon('Quiero tener ahorrado algo en 1 año'), 'short')
  })

  it('los ingresos que aún no llegan no cuentan (prudencia), y «lo máximo posible» no cambia números', () => {
    const future = interpretNote('El usuario espera un aumento de su paga mensual a los 16 años.', BASIS)
    assert.equal(future?.topic, 'future-income')
    assert.deepEqual(future?.actions, [])
    const aspiration = interpretNote('Mi objetivo es tener cuanto más dinero mejor.', BASIS)
    assert.equal(aspiration?.topic, 'aspiration')
    assert.deepEqual(aspiration?.actions, [])
  })
})

describe('readNotesForPlan: qué hace AXIS con cada nota', () => {
  it('tu respuesta de «Tu perfil» manda: si coincide, ya cuenta; si no, te pide revisarla', () => {
    const uses = readNotesForPlan({
      memories: [fact({ kind: 'horizon', value: 'medium' }), note('Tener cuanto más dinero en 3 años'), note('A los 18 la mayoría de mi dinero no lo tocaría')],
      snapshot: snap(),
      now: NOW,
    })
    assert.deepEqual(uses.map((u) => u.status), ['matches', 'suggests'])
    assert.match(uses[1].suggestion!.text, /más de 5 años.*de 2 a 5 años/)
    assert.deepEqual(noteProfileFacts(uses), [], 'nunca sustituye una respuesta tuya')
    const counts = noteCounts(uses)
    assert.equal(counts.unread, 0)
    assert.equal(counts.suggestions.length, 1)
  })

  it('sin respuesta en el perfil, el dato de la nota cuenta', () => {
    const uses = readNotesForPlan({ memories: [note('A los 18 la mayoría de mi dinero no lo tocaría')], now: NOW })
    assert.equal(uses[0].status, 'applied')
    assert.deepEqual(noteProfileFacts(uses).map((f) => f.fact), [{ kind: 'horizon', value: 'long' }])
  })

  it('un imprevisto reciente cuenta con el importe estimado; uno viejo o ya apuntado, no (no se cuenta dos veces)', () => {
    const [recent] = readNotesForPlan({ memories: [note('He tenido un imprevisto con el coche', 3)], snapshot: snap(), now: NOW })
    assert.equal(recent.status, 'applied')
    assert.equal(recent.estimated, true)
    const expense = recent.changes.find((c) => c.kind === 'expense')
    assert.ok(expense && expense.cents > 0)
    assert.equal(expense.kind === 'expense' && expense.date, '2026-12-08', 'con la fecha de la nota')

    const [old] = readNotesForPlan({ memories: [note('He tenido un imprevisto con el coche', 90)], snapshot: snap(), now: NOW })
    assert.equal(old.status, 'matches')

    const recorded = snapshot({ config: config(300_000), movements: [...months(), gasto('2026-12-09', expense.kind === 'expense' ? expense.cents : 0, 'Transporte', 'Taller')] })
    const [again] = readNotesForPlan({ memories: [note('He tenido un imprevisto con el coche', 3)], snapshot: recorded, now: NOW })
    assert.equal(again.status, 'matches')
  })

  it('lo que no entiende sigue pendiente; lo que no cambia números, no pide nada', () => {
    const uses = readNotesForPlan({ memories: [note('Me gustan mucho los gatos'), note('Planeo hacer trabajos de informática en el futuro para ganar dinero')], snapshot: snap(), now: NOW })
    assert.deepEqual(uses.map((u) => u.status), ['unread', 'context'])
  })

  it('withNoteChanges: la copia lleva lo que cambian las notas, sin tocar tus datos', () => {
    const base = snap()
    const uses = readNotesForPlan({ memories: [note('He tenido un imprevisto con el coche', 3), note('Me han subido el sueldo 100 €')], snapshot: base, now: NOW })
    const copy = withNoteChanges(base, uses)
    assert.equal(copy.movements.length, base.movements.length + 1)
    assert.equal(copy.planAdjustments?.length, 1)
    assert.equal(base.movements.length, months().length, 'tus datos no cambian')
  })
})

describe('«Tu decisión del mes» lleva a los datos', () => {
  const plan = (steps: AllocationPlan['steps']) => ({ status: 'blocked', steps }) as unknown as AllocationPlan

  it('saldo inicial y movimientos, cada uno a su sitio', () => {
    const items = monthChecklist(plan([{ kind: 'fix-negative-liquidity' }]), [])
    assert.deepEqual(items.map((i) => i.target), [{ kind: 'initial-balance' }, { kind: 'screen', screen: 'movimientos' }])
  })

  it('un dato dudoso lleva a ese movimiento; una nota que choca, a «Tu perfil»', () => {
    const items = monthChecklist(
      plan([
        { kind: 'check-data', issues: [{ kind: 'loan-as-expense', movementId: 'm1', label: 'Préstamo', cents: 50_000, date: '2026-11-03' }] },
        { kind: 'review-notes', count: 1, suggestions: [{ noteId: 'n1', text: 'Una nota dice que tu plazo es de más de 5 años' }] },
      ]),
      [],
    )
    assert.deepEqual(items.map((i) => i.target), [{ kind: 'movement', id: 'm1' }, { kind: 'profile' }, { kind: 'screen', screen: 'memoria' }])
  })

  it('las notas que ya cuentan con importe estimado no añaden tareas', () => {
    assert.deepEqual(monthChecklist(plan([{ kind: 'review-notes', count: 0, estimated: 2 }]), []), [])
  })
})
