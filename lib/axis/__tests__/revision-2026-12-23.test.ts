/** Revisión de una cuenta real (2026-12-23): adelantos, una sola orden, colchón a salvo, fondo mixto, regalos y el plan del usuario. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { notOwnExpenseCents, ownMovements, summarize, totalsByCategory } from '../../finance/summary'
import type { Position } from '../../types'
import { composeLocalReply } from '../chat/local-reply'
import { reviewUserPlan, userPlanParts } from '../chat/user-plan'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { mixPicks, stepPicks } from '../guide/picks'
import type { ChoiceContext } from '../guide/choose'
import { buildAllocationPlan, plannedInvestCents, type PlanOptions } from '../plan/allocation'
import { monthChecklist } from '../plan/checklist'
import { giftSpend } from '../plan/gifts'
import { checkPlan } from '../plan/invariants'
import { reviewMonth } from '../plan/review'
import type { MixPart } from '../plan/mix'
import type { AxisMemory } from '../types'
import { config, movement, objective, position, snapshot } from './fixtures'

const g = (date: string, amountCents: number, extra: object = {}) => movement({ type: 'gasto', date, amountCents, category: 'Supermercado', ...extra } as never)
const i = (date: string, amountCents: number, extra: object = {}) => movement({ type: 'ingreso', date, amountCents, category: 'Paga', ...extra } as never)
const FACTS = { horizon: 'medium', spendAtHorizon: 'part', riskAttitude: 'balanced', adult: false, birthDate: '2011-06-29', work: 'student', dependents: false, investingExperience: 'none', lossCapacity: 'high' }
const base = () => ['2026-10', '2026-11', '2026-12'].flatMap((m) => [i(`${m}-01`, 3_500), g(`${m}-10`, 2_600)])

function run({ positions = [] as Position[], asOf = '2026-12-23', movements = base(), facts = FACTS as Record<string, unknown>, options = {} as PlanOptions } = {}) {
  const objectives = [objective({ name: 'Fondo de emergencia', targetCents: 28_200, priority: 1, keepGrowing: true }), objective({ name: 'Gastos', targetCents: 5_000, targetDate: '2029-06-29' })]
  const ctx = buildFinancialContext(snapshot({ config: config(105_400), movements, objectives, positions }), asOf)
  const memory = { profileFacts: Object.entries(facts).map(([kind, value], n) => ({ id: `f${n}`, updatedAt: n + 1, fact: { kind, value } })) } as unknown as AxisMemory
  const decision = decide({ context: ctx, memory })
  return { ctx, memory, decision, plan: buildAllocationPlan(decision, options) }
}
const invest = (date: string, cents: number, name: string, assetType: Position['assetType']) => position({ name, investedCents: cents, valueCents: cents, date, fromLiquid: true, assetType })

describe('lo adelantado no es gasto tuyo', () => {
  const adv = g('2026-11-28', 10_000, { category: 'Otros', motivo: 'Cambio', porDevolver: { cents: 9_000 } })
  const back = i('2026-12-02', 9_500, { category: 'Deuda', devolucionDe: adv.id })
  const list = [adv, back, g('2026-12-03', 2_000, { category: 'Regalos' })]
  it('queda solo tu parte, y de la devolución solo lo que sobra', () => {
    const own = ownMovements(list)
    assert.deepEqual(own.map((m) => m.amountCents), [1_000, 500, 2_000])
    assert.equal(notOwnExpenseCents(list), 9_000)
    assert.equal(totalsByCategory(own, 'gasto')[0].label, 'Regalos')
    // Solo diciembre: la devolución sabe de qué adelanto es aunque sea de otro mes.
    assert.equal(summarize(ownMovements(list.slice(1), list)).incomeCents, 500)
  })
  it('lo puntual y lo que ya no pagas sí lo gastaste', () => {
    const paid = [g('2026-12-01', 2_178, { ultimoPago: true }), g('2026-12-02', 4_500, { puntual: true })]
    assert.deepEqual(ownMovements(paid), paid)
  })
  it('AXIS ve tu gasto, no el dinero de otros', () => {
    const { ctx } = run({ movements: [...base(), ...list] })
    assert.equal(ctx.flows.current.expenseCents, 4_600)
    assert.ok(!ctx.flows.previous.expensesByCategory.some((c) => c.label === 'Cambio' && c.cents > 1_000))
  })
})

describe('una sola orden, con memoria', () => {
  it('los 6 € van con el dinero sin destino, y es lo primero', () => {
    const { plan, ctx, decision } = run()
    const [first, second] = plan.steps
    assert.ok(first.kind === 'idle-money' && first.monthly && first.spreadMonths === 6)
    assert.ok(second.kind === 'invest-long-term' && second.joined)
    assert.equal(first.monthly.cents, first.perMonthCents + second.monthlyCents)
    assert.equal(plannedInvestCents(plan), first.monthly.cents)
    const items = monthChecklist(plan, ctx.objectives)
    assert.ok(items[0].id.startsWith('idle-now:') && !items.some((x) => x.id === 'invest:together'))
    assert.equal(items.reduce((t, x) => t + (x.invest?.cents ?? 0), 0), first.monthly.cents)
    assert.deepEqual(checkPlan(plan, decision), [])
  })
  it('siguiéndolo se acaba en 6 meses, con los mismos productos, y el colchón y los 50 € siguen en la cuenta', () => {
    let positions: Position[] = []
    const names = new Set<string>()
    const lefts: number[] = []
    for (const day of ['2026-12-23', '2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10']) {
      const { plan, ctx, decision } = run({ positions, asOf: day })
      assert.deepEqual(checkPlan(plan, decision), [], day)
      const idle = plan.steps.find((s) => s.kind === 'idle-money')
      if (idle?.kind === 'idle-money') lefts.push(idle.spreadMonths)
      const items = monthChecklist(plan, ctx.objectives).filter((x) => x.invest)
      items.forEach((x) => names.add(x.invest!.name!))
      positions = [...positions, ...items.map((x) => invest(day, x.invest!.cents, x.invest!.name!, x.invest!.sleeve))]
      // El mismo mes, ya hecho: no vuelve a pedirlo.
      const after = run({ positions, asOf: day })
      assert.ok(!monthChecklist(after.plan, after.ctx.objectives).some((x) => x.id.startsWith('idle-now:')), day)
    }
    assert.deepEqual(lefts.slice(0, 5), [6, 5, 4, 3, 2])
    assert.equal(names.size, 2)
    const end = run({ positions, asOf: '2027-06-10' })
    assert.ok(end.ctx.wealth.liquidCents >= 33_200, String(end.ctx.wealth.liquidCents))
    assert.ok(end.ctx.objectives.every((o) => !o.investedCents), 'ni el colchón ni los 50 € cuentan como invertidos')
  })
  it('la revisión no riñe por apartar lo que el plan pedía juntar', () => {
    const movements = base()
    const r = reviewMonth({ snapshot: snapshot({ config: config(105_400), movements }), asOf: '2026-12-23', planned: { savingsCents: 1_100, investCents: 900, items: 5 }, currentPlanned: { savingsCents: 0, investCents: 0, items: 0 }, doneCount: 3, inflation: { pct: 2, source: 'x' } as never })
    assert.equal(r?.verdict, 'on-track')
    const bad = reviewMonth({ snapshot: snapshot({ config: config(105_400), movements }), asOf: '2026-12-23', planned: { savingsCents: 900, investCents: 13_000, items: 5 }, currentPlanned: { savingsCents: 0, investCents: 0, items: 0 }, doneCount: 0, inflation: { pct: 2, source: 'x' } as never })
    assert.equal(bad?.verdict, 'partial', 'con una inversión de verdad pendiente, sí lo dice')
  })
})

describe('el fondo mixto se compara', () => {
  const mix = [{ key: 'global-equity', label: '', pct: 70, cents: 9_100 }, { key: 'bonds', label: '', pct: 30, cents: 3_900 }] as MixPart[]
  const ctx = (over: Partial<ChoiceContext> = {}): ChoiceContext => ({ minor: true, monthsToAdult: 30, equity: { monthlyCents: 500, lumpCents: 52_500 }, bonds: { monthlyCents: 100, lumpCents: 22_400 }, held: [], asOf: '2026-12-23', ...over })
  const names = (over: Partial<ChoiceContext> = {}) => mixPicks(mix, true, true, ctx(over)).map((p) => p.pick.main.name)
  it('donde los fondos no tienen comisión de compra, dos fondos y se dice por qué', () => {
    const picks = mixPicks(mix, true, true, ctx())
    assert.equal(picks.length, 2)
    assert.match(picks[0].pick.fit!.reasons[0], /Dos fondos salen mejor/)
    assert.match(picks[0].pick.fit!.where, /menores/)
  })
  it('en Trade Republic, uno mixto; en la cuenta infantil a tu nombre, el que devuelve la comisión', () => {
    assert.match(names({ platform: 'trade-republic' }).join(), /^Vanguard LifeStrategy 60%/)
    assert.match(names({ platform: 'trade-republic', account: 'own' }).join(), /^Vanguard LifeStrategy 80%/)
  })
  it('con unos euros al mes, uno solo; con criterios éticos, ninguno mixto', () => {
    assert.equal(names({ equity: { monthlyCents: 500, lumpCents: 0 }, bonds: { monthlyCents: 100, lumpCents: 0 } }).length, 1)
    assert.ok(names({ ethical: true }).every((n) => !/LifeStrategy/.test(n)))
  })
  it('un suscriptor no ve ningún producto', () => {
    const { plan, ctx: c } = run({ options: { generic: true } })
    assert.ok(plan.steps.every((s) => stepPicks(s, plan).length === 0))
    assert.ok(!/ISIN|Vanguard|Fidelity|MyInvestor/.test(JSON.stringify(monthChecklist(plan, c.objectives))))
  })
})

describe('regalos', () => {
  const gifts = () => [g('2026-12-18', 1_500, { category: 'Regalos' }), g('2026-12-19', 2_000, { category: 'Regalos' })]
  it('un diciembre con regalos no bloquea el plan y propone apartar', () => {
    const movements = [...base(), ...gifts()]
    const spend = giftSpend(movements, '2026-12-23')
    assert.deepEqual(spend, { cents: 3_500, count: 2, perMonthCents: 300, partialYear: true })
    const { plan, decision } = run({ movements, options: { gifts: spend } })
    assert.equal(plan.status, 'ready')
    assert.ok(plan.steps.some((s) => s.kind === 'plan-gifts'))
    assert.ok(decision.signals.some((s) => s.id === 'expenses.one-off' && /regalos/.test(s.fact)))
    assert.ok(!decision.signals.some((s) => s.id === 'expenses.over-income'))
  })
  it('gastar de más en otra cosa sí avisa', () => {
    const { decision } = run({ movements: [...base(), g('2026-12-18', 3_500)] })
    assert.ok(decision.signals.some((s) => s.id === 'expenses.over-income'))
  })
})

describe('el plan que propone el usuario', () => {
  const MSG = 'Pondré 50 € como gastos inesperados, como para asegurarme. - 282 € como colchón. - Pondré 650 € en algún fondo indexado, ETF, etc. No sé si repartir en dos o tres sectores. Luego voy a poner 100 € en acciones. Con el fondo un poco aseguro esos 100 €, ¿no?'
  it('reconoce cada parte', () => {
    assert.deepEqual(userPlanParts(MSG).map((p) => [p.kind, p.cents]), [['spend', 5_000], ['cushion', 28_200], ['fund', 65_000], ['risky', 10_000]])
    assert.deepEqual(userPlanParts('Colchón: 300 €, en acciones 100 €').map((p) => p.kind), ['cushion', 'risky'])
    assert.deepEqual(userPlanParts('1.500 euros en un fondo de emergencia'), [{ kind: 'cushion', cents: 150_000 }])
  })
  it('lo contesta parte por parte, también sin IA', () => {
    const { decision, plan, ctx, memory } = run()
    const text = reviewUserPlan(MSG, decision, plan)!.points.join('\n')
    for (const re of [/colchón de 282,00 € está bien/, /no están en tu plan/, /no asegura/, /por sectores/, /ISIN/]) assert.match(text, re)
    const reply = composeLocalReply({ message: MSG, context: ctx, memory, conversation: { summary: null, recent: [] } } as never, 'error')
    assert.match(reply.text, /parte por parte/)
    const generic = buildAllocationPlan(decision, { generic: true })
    assert.doesNotMatch(reviewUserPlan(MSG, decision, generic)!.points.join('\n'), /ISIN|Vanguard|Fidelity/)
  })
  it('una pregunta normal no es un plan', () => {
    const { decision, plan } = run()
    for (const m of ['¿Puedo gastar 50 € en unas zapatillas?', '¿Qué es un fondo indexado?', '¿Invierto 100 € en un ETF?']) assert.equal(reviewUserPlan(m, decision, plan), null, m)
  })
})
