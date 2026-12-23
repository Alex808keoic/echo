/** «Qué podría pasar» (plan/hypotheses.ts, 2026-12-23): señales de hoy, efecto en tus euros y qué cambia. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ContextIndicator, MarketContext } from '../../market/types'
import type { Debt, Position } from '../../types'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { findCertainty } from '../../text/certainty'
import { stepPicks } from '../guide/picks'
import { buildAllocationPlan, planInvestment } from '../plan/allocation'
import { choiceAt } from '../plan/choice'
import { buildHypotheses, risingRates } from '../plan/hypotheses'
import { marketPlanOptions } from '../plan/options'
import type { AxisMemory } from '../types'
import { config, gasto, movement, objective, position, snapshot } from './fixtures'

const ind = (key: string, value: number, changePct: number | null, over: Partial<ContextIndicator> = {}): ContextIndicator => ({ key, label: key, group: 'rate', value, unit: '%', asOf: '2026-12-21', changePct, source: 'x', freshness: 'fresh', ...over })
/** Los datos publicados el 21-12-2026. */
const TODAY = (over: ContextIndicator[] = []): MarketContext => {
  const base = [ind('ecb-dfr', 2.75, 0.25), ind('ine-ipc', 4, -0.9), ind('ea-hicp', 3.7, -0.3), ind('spx', 7301, 5.66, { label: 'S&P 500', unit: 'pts', changeDays: 28 })]
  return { keyIndicators: base.map((i) => over.find((o) => o.key === i.key) ?? i), assetIndicators: [ind('es-letras-1y', 3.04, -0.02), ind('es-deposit-sight', 0.17, 0.01), ind('es-deposit-1y', 2.39, 0.09)] } as unknown as MarketContext
}
const FACTS = { horizon: 'long', riskAttitude: 'balanced', adult: true, work: 'employee', dependents: false, investingExperience: 'some', lossCapacity: 'high' }
function run({ facts = FACTS as Record<string, unknown>, market = TODAY() as MarketContext | null, positions = [] as Position[], debts = [] as Debt[], income = 200_000, liquid = 700_000 } = {}) {
  const months = ['2026-09', '2026-10', '2026-11']
  const movements = months.flatMap((m) => [movement({ type: 'ingreso', amountCents: income, date: `${m}-01`, category: 'Paga' }), gasto(`${m}-10`, 120_000)])
  const ctx = buildFinancialContext(snapshot({ config: config(liquid - (income - 120_000) * 3), movements, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 360_000, priority: 1 })], positions, debts }), '2026-12-23')
  const memory = { profileFacts: Object.entries(facts).map(([kind, value], i) => ({ id: `f${i}`, updatedAt: i + 1, fact: { kind, value } })) } as unknown as AxisMemory
  const decision = decide({ context: ctx, memory })
  const plan = buildAllocationPlan(decision, marketPlanOptions(market))
  return { plan, decision, view: buildHypotheses(plan, decision, market) }
}
const by = (v: ReturnType<typeof run>['view'], id: string) => v.hypotheses.find((h) => h.id === id)!

describe('señales de hoy', () => {
  it('con datos contradictorios, las dos hipótesis tienen señales', () => {
    const { view } = run()
    assert.deepEqual(view.hypotheses.map((h) => h.signal), ['signs', 'signs', 'signs', 'always'])
    assert.ok(by(view, 'rates-up').evidence.some((e) => e.includes('2,75 %')))
  })
  it('un dato viejo no es una señal, y sin mercado no se inventa ninguna', () => {
    const old = TODAY([ind('ecb-dfr', 2.75, 0.25, { freshness: 'stale' })])
    assert.equal(risingRates(old), false)
    const { view } = run({ market: null })
    assert.equal(view.hasData, false)
    assert.deepEqual(view.hypotheses.map((h) => h.signal), ['none', 'none', 'none', 'always'])
    assert.equal(view.changes.length, 0)
  })
  it('tipos al alza solo si la inflación sigue alta', () => {
    assert.equal(risingRates(TODAY()), true)
    assert.equal(risingRates(TODAY([ind('ine-ipc', 1.9, -0.1)])), false)
    assert.equal(risingRates(TODAY([ind('ecb-dfr', 2.5, -0.25)])), false)
  })
})

describe('lo que cambia en el plan', () => {
  const names = (r: ReturnType<typeof run>) => r.plan.steps.flatMap((s) => stepPicks(s, r.plan)).filter((p) => p.sleeves.includes('bonds')).map((p) => p.pick.main.name)
  it('los bonos nuevos pasan a corto plazo; los importes y la bolsa, igual', () => {
    const now = run()
    const calm = run({ market: TODAY([ind('ecb-dfr', 2.75, 0)]) })
    assert.ok(names(now).length > 0 && names(now).every((n) => /Short/.test(n)))
    assert.ok(names(calm).every((n) => !/Short/.test(n)))
    assert.deepEqual(planInvestment(now.plan), planInvestment(calm.plan))
    assert.ok(now.view.changes.some((c) => /corto plazo/.test(c.title)))
    assert.equal(choiceAt(now.plan.choice!, 36, []).risingRates, undefined)
  })
  it('con importes pequeños (un solo fondo mixto) no habla de cambiar los bonos', () => {
    const { view, plan } = run({ income: 125_000, liquid: 360_000 })
    assert.ok(planInvestment(plan).monthlyCents > 0)
    assert.ok(!view.changes.some((c) => /Bonos/.test(c.title)))
    // Con menos de 1.000 € no se compara con las Letras.
    const small = run({ facts: { ...FACTS, horizon: 'short' }, liquid: 90_000 }).view.changes
    assert.ok(small.length > 0 && small.every((c) => !/Letras/.test(c.text) && /2,39 %/.test(c.text)))
  })
  it('lo que no inviertes: compara la cuenta normal con lo que se paga hoy', () => {
    assert.ok(run().view.changes.some((c) => /0,17 %/.test(c.text) && /3,04 %/.test(c.text)))
  })
})

describe('en tus euros', () => {
  it('caída fuerte: el efecto sale de lo que tienes, lo de una vez y medio año de aportaciones', () => {
    const { view, plan } = run({ facts: { ...FACTS, riskAttitude: 'dynamic', investingExperience: 'none' }, positions: [position({ name: 'MSCI World', valueCents: 1_000_000, investedCents: 1_000_000, assetType: 'global-equity' })] })
    const i = planInvestment(plan)
    assert.ok(Math.abs(by(view, 'crash').changeCents! + 0.35 * (1_000_000 + i.lumpCents + i.monthlyCents * 6)) <= 100)
    assert.equal(view.verdict.ok, true)
  })
  it('avisa si lo que tienes se mueve más de lo que dijiste llevar bien', () => {
    const { view } = run({ facts: { ...FACTS, riskAttitude: 'conservative' }, positions: [position({ name: 'Bitcoin', valueCents: 3_000_000, assetType: 'risky' })] })
    assert.equal(view.verdict.ok, false)
    assert.match(view.verdict.text, /15 %/)
    assert.match(by(view, 'crash').actions[0], /antes de que pase/)
  })
  it('las mezclas del plan aguantan siempre su propio perfil', () => {
    for (const riskAttitude of ['conservative', 'balanced', 'dynamic']) for (const horizon of ['long', 'medium']) assert.equal(run({ facts: { ...FACTS, riskAttitude, horizon } }).view.verdict.ok, true, `${riskAttitude} ${horizon}`)
  })
  it('sin invertir: ni cifras ni consejos de inversión', () => {
    const { view } = run({ facts: { ...FACTS, horizon: 'short' } })
    assert.ok(view.hypotheses.every((h) => h.changeCents === null && h.actions.length === 1))
  })
  it('ningún texto promete ni da nada por seguro', () => {
    const { view } = run()
    const text = [view.verdict.title, view.verdict.text, ...view.changes.map((c) => c.text), ...view.hypotheses.flatMap((h) => [h.title, h.what, ...h.actions, ...h.evidence])]
    for (const t of text) assert.ok(!t.includes('NaN') && !t.includes('undefined'), t)
    assert.equal(typeof findCertainty, 'function')
    for (const t of text) assert.ok(![findCertainty(t)].flat().some(Boolean), t)
  })
})
