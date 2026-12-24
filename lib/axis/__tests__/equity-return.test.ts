/** Previsiones más prudentes con la bolsa cara (2026-12-24): cambian las cifras del futuro, nunca el plan. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ContextIndicator } from '../../market/types'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildAllocationPlan } from '../plan/allocation'
import { monthChecklist } from '../plan/checklist'
import { buildDecadePlan } from '../plan/decade'
import { equityReturnFrom, equityReturnNote } from '../plan/equity-return'
import { projectWealth } from '../plan/projection'
import type { AxisMemory } from '../types'
import { config, movement, objective, snapshot } from './fixtures'

const cape = (value: number, freshness: ContextIndicator['freshness'] = 'fresh') => ({ keyIndicators: [], assetIndicators: [{ key: 'us-cape', label: 'CAPE', group: 'economy', value, unit: 'pts', asOf: '2026-12', changePct: null, source: 'Shiller', freshness } as ContextIndicator] })
const FACTS = { horizon: 'medium', spendAtHorizon: 'part', riskAttitude: 'balanced', adult: false, birthDate: '2011-06-29', work: 'student', dependents: false, investingExperience: 'none', lossCapacity: 'high' }
const movements = ['2026-10', '2026-11', '2026-12'].flatMap((m) => [movement({ type: 'ingreso', date: `${m}-01`, amountCents: 3_500, category: 'Paga' }), movement({ type: 'gasto', date: `${m}-10`, amountCents: 2_600, category: 'Supermercado' })])
const ctx = buildFinancialContext(snapshot({ config: config(105_400), movements, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 28_200, priority: 1 })] }), '2026-12-23')
const decision = decide({ context: ctx, memory: { profileFacts: Object.entries(FACTS).map(([kind, value], n) => ({ id: `f${n}`, updatedAt: n + 1, fact: { kind, value } })) } as unknown as AxisMemory })

describe('bolsa cara', () => {
  it('cuanto más cara, menos se espera; barata, normal, vieja o rara: el supuesto de siempre', () => {
    assert.deepEqual(equityReturnFrom(cape(38.3)), { pct: 5.4, cape: 38.3 })
    assert.ok(equityReturnFrom(cape(25))!.pct > equityReturnFrom(cape(45))!.pct)
    for (const m of [cape(20), cape(12), cape(38, 'stale'), cape(-1), cape(Number.NaN), null]) assert.equal(equityReturnFrom(m), null)
    assert.match(equityReturnNote({ pct: 5.4, cape: 38.3 }), /5,4 % al año para la bolsa, no con el 7 %/)
  })
  it('bajan las previsiones y ni un paso del plan cambia de importe', () => {
    const usual = buildAllocationPlan(decision)
    const wary = buildAllocationPlan(decision, { equityReturn: equityReturnFrom(cape(38.3)) })
    const future = (p: typeof usual) => projectWealth(p, ctx, 10, { pct: 2, source: 'x' } as never)!
    assert.ok(future(wary).midCents < future(usual).midCents && future(wary).badCents < future(usual).badCents)
    assert.equal(future(wary).contributedCents, future(usual).contributedCents)
    assert.deepEqual(monthChecklist(wary, ctx.objectives), monthChecklist(usual, ctx.objectives))
    assert.deepEqual(wary.monthly, usual.monthly)
    const [a, b] = [buildDecadePlan(usual, decision), buildDecadePlan(wary, decision)]
    assert.ok(a.status === 'ready' && b.status === 'ready' && b.endCents < a.endCents)
    assert.deepEqual(b.phases[0].segments, a.phases[0].segments)
  })
})
