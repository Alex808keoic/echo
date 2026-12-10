/**
 * Auditoría 2026-12-09, tanda 5: decisiones de Alex del 2026-12-10.
 *   A8  plazo medio (2–5 años): como mucho la mitad en bolsa, también con perfil dinámico
 *   A7  la excepción de «momentos» se mantiene, sin lenguaje de predicción
 *   A13 nota de asesor independiente y FGD con sumas grandes sin destino
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildAllocationPlan, CUSHION_OBJECTIVE_NAME, type PlanOptions } from '../plan/allocation'
import { describeStep, LARGE_SUM_NOTE } from '../plan/describe'
import { mixWeights } from '../plan/mix'
import { stepReasons } from '../plan/why'
import type { Movement } from '../../types'
import type { MemoryFact } from '../profile/types'
import { config, gasto, ingreso, objective, snapshot, TODAY } from './fixtures'

describe('A8 · plazo medio: como mucho la mitad en bolsa', () => {
  it('dinámico a 2–5 años: 50 % bolsa y 50 % renta fija (antes 70/30)', () => {
    assert.deepEqual(mixWeights('dynamic', 'medium', false), { 'global-equity': 50, bonds: 50, risky: 0 })
  })
  it('ningún perfil a plazo medio pasa del 50 % en bolsa; el largo plazo no cambia', () => {
    for (const r of ['conservative', 'balanced', 'dynamic'] as const) {
      const w = mixWeights(r, 'medium', false)
      assert.ok(w['global-equity'] + w.risky <= 50, r)
    }
    assert.deepEqual(mixWeights('dynamic', 'long', false), { 'global-equity': 100, bonds: 0, risky: 0 })
  })
})

const history3 = (): Movement[] => [...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)]), ingreso('2026-09-01', 200_000)]
const facts: MemoryFact[] = [{ kind: 'riskAttitude', value: 'balanced' }, { kind: 'horizon', value: 'long' }]

function idle(liquidCents: number, options: PlanOptions = {}) {
  const movements = history3()
  const net = movements.reduce((t, m) => t + (m.type === 'ingreso' ? m.amountCents : -m.amountCents), 0)
  const ctx = buildFinancialContext(snapshot({ config: config(liquidCents - net), movements, objectives: [objective({ name: CUSHION_OBJECTIVE_NAME, targetCents: 300_000, priority: 1 })] }), TODAY)
  const decision = decide({ context: ctx, memory: { profileFacts: facts.map((fact, i) => ({ id: `mem-${i}`, updatedAt: i + 1, fact })) } })
  const plan = buildAllocationPlan(decision, options)
  const step = plan.steps.find((s) => s.kind === 'idle-money')
  assert.ok(step, 'hay dinero sin destino')
  return { view: describeStep(step, plan, decision.context.objectives), why: stepReasons(step, plan, decision.profile.fields) }
}

describe('A13 · sumas grandes sin destino', () => {
  it('desde 50.000 € sin destino: nota de asesor independiente y del Fondo de Garantía de Depósitos', () => {
    const { view } = idle(10_300_000)
    assert.match(view.note ?? '', /asesor financiero independiente/)
    assert.match(view.note ?? '', /100\.000 € por persona y entidad/)
  })
  it('con 5.000 € sin destino, sin nota', () => {
    assert.doesNotMatch(idle(800_000).view.note ?? '', new RegExp(LARGE_SUM_NOTE.slice(0, 30)))
  })
})

describe('A7 · tras una caída: la regla se mantiene, sin predecir', () => {
  const DROP = { key: 'stoxx50', label: 'Euro Stoxx 50', pct: -12.3, direction: 'drop' as const, days: 28, asOf: TODAY }
  it('adelanta la mitad, explica por qué con datos y dice que no es una predicción', () => {
    const { view, why } = idle(800_000, { equityMove: DROP })
    assert.match(view.title, /invierte ya 2\.500,00 €/)
    assert.match(view.detail ?? '', /2 de cada 3 veces/)
    assert.match(view.detail ?? '', /No es una predicción/)
    for (const t of [view.title, view.detail ?? '', ...why]) assert.doesNotMatch(t, /buen momento|aprovech/i)
  })
})
