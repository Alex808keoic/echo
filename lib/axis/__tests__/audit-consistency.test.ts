/**
 * Auditoría 2026-12-09, tanda 4: coherencia entre pantallas.
 *   A5  concentración por tipo de inversión (no al revés)
 *   A6  el mismo plan en «Tu plan», las tarjetas del chat y la guía del chat
 *   A12 los pesos de una aportación suman exactamente 100 %
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildAllocationPlan, CUSHION_OBJECTIVE_NAME } from '../plan/allocation'
import { marketPlanOptions } from '../plan/options'
import { rebalanceSplit, wholePcts } from '../plan/mix'
import { chatGuideOf } from '../guide/chat'
import { productFit } from '../guide/fit'
import type { MarketContext } from '../../market/types'
import type { Movement, Position } from '../../types'
import type { MemoryFact } from '../profile/types'
import { config, gasto, healthyMovements, ingreso, objective, position, snapshot, TODAY } from './fixtures'

describe('A5 · concentración por tipo', () => {
  const concentration = (positions: Position[]) => {
    const ctx = buildFinancialContext(snapshot({ config: config(500_000), movements: healthyMovements(), positions }), TODAY)
    return decide({ context: ctx }).signals.find((s) => s.id === 'investments.concentration')
  }

  it('el 100 % en una sola acción (tipo arriesgado) avisa, aunque sea la única posición', () => {
    const s = concentration([position({ name: 'Tesla', valueCents: 4_000_000, assetType: 'risky' })])
    assert.ok(s, 'hay aviso')
    assert.match(s.interpretation, /arriesgada/)
    assert.match(s.recommendation?.what ?? '', /evita añadir más a esa misma posición/)
  })

  it('un índice mundial al 85 % o un fondo de renta fija al 95 % no son concentración', () => {
    assert.equal(concentration([position({ name: 'MSCI World', valueCents: 850_000, assetType: 'global-equity' }), position({ name: 'Acción', valueCents: 150_000, assetType: 'risky' })]), undefined)
    assert.equal(concentration([position({ name: 'Renta fija', valueCents: 950_000, assetType: 'bonds' }), position({ name: 'Otro', valueCents: 50_000, assetType: 'other' })]), undefined)
  })

  it('sin tipo, el criterio de siempre: con dos posiciones avisa; con una sola, no', () => {
    assert.ok(concentration([position({ name: 'A', valueCents: 900_000 }), position({ name: 'B', valueCents: 100_000 })]))
    assert.equal(concentration([position({ name: 'A', valueCents: 900_000 })]), undefined)
  })
})

describe('A12 · los porcentajes suman 100', () => {
  it('wholePcts reparte los puntos que faltan a los mayores restos', () => {
    assert.deepEqual(wholePcts([1, 1, 1]), [34, 33, 33])
    assert.deepEqual(wholePcts([0, 0]), [0, 0])
    for (let seed = 1; seed < 500; seed++) {
      const values = [seed * 37 % 101, seed * 53 % 89 + 1, seed * 71 % 67]
      assert.equal(wholePcts(values).reduce((t, v) => t + v, 0), 100, `con ${values}`)
    }
  })

  it('rebalanceSplit nunca da una mezcla que sume 101 %', () => {
    const weights = { 'global-equity': 60, bonds: 30, risky: 10 }
    for (let total = 10_000; total <= 1_000_000; total += 7_300) {
      for (const held of [{ 'global-equity': 0, bonds: 0, risky: 0 }, { 'global-equity': 500_000, bonds: 10_000, risky: 0 }, { 'global-equity': 100_000, bonds: 300_000, risky: 50_000 }]) {
        const parts = rebalanceSplit(total, weights, held)
        assert.equal(parts.reduce((t, p) => t + p.pct, 0), 100, `total ${total}`)
        assert.equal(parts.reduce((t, p) => t + p.cents, 0), total)
      }
    }
  })
})

describe('A6 · el mismo plan en todas las pantallas tras una caída de la bolsa', () => {
  const DROP = { key: 'stoxx50', label: 'Euro Stoxx 50', pct: -12.3, direction: 'drop' as const, days: 28, asOf: TODAY }
  const market = { equityMove: DROP, keyIndicators: [] } as unknown as MarketContext
  const history3 = (): Movement[] => [...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)]), ingreso('2026-09-01', 200_000)]
  const facts: MemoryFact[] = [{ kind: 'riskAttitude', value: 'balanced' }, { kind: 'horizon', value: 'long' }]

  function setup() {
    const movements = history3()
    const net = movements.reduce((t, m) => t + (m.type === 'ingreso' ? m.amountCents : -m.amountCents), 0)
    const ctx = buildFinancialContext(snapshot({ config: config(800_000 - net), movements, objectives: [objective({ name: CUSHION_OBJECTIVE_NAME, targetCents: 300_000, priority: 1 })] }), TODAY)
    return decide({ context: ctx, memory: { profileFacts: facts.map((fact, i) => ({ id: `mem-${i}`, updatedAt: i + 1, fact })) } })
  }

  it('marketPlanOptions lleva la caída al plan: dinero parado adelantado', () => {
    const plan = buildAllocationPlan(setup(), marketPlanOptions(market))
    const idle = plan.steps.find((s) => s.kind === 'idle-money')
    assert.ok(idle && idle.kind === 'idle-money' && idle.boost, 'el plan adelanta parte del dinero parado')
  })

  it('la guía del chat juzga el encaje con ese mismo plan, no con uno sin la caída', () => {
    const decision = setup()
    const guide = chatGuideOf('¿Qué es un fondo indexado?', decision, market)
    assert.ok(guide, 'el mensaje nombra un tipo de producto')
    const same = buildAllocationPlan(decision, marketPlanOptions(market))
    assert.deepEqual(guide.fits, guide.types.map((t) => productFit(t, same, decision.profile.fields)))
  })
})
