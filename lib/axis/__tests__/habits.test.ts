/** «Que aprenda de ti» (plan/habits.ts, 2026-12-24): cuándo pregunta, qué propone y que el plan lo respete. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { applyProposal } from '../chat/memory'
import type { UserMemory } from '../chat/types'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { investEstimate } from '../guide/invest'
import { buildAllocationPlan, monthlyInvestCents } from '../plan/allocation'
import { buildDecadePlan } from '../plan/decade'
import { describeStep } from '../plan/describe'
import { answerAdvice, investCapProposal, INVEST_ANSWERS, realisticAmounts, skippedInvesting, type HabitMonth } from '../plan/habits'
import { deriveProfile, profileFactsOf } from '../profile/derive'
import { describeFact } from '../profile/describe'
import { isValidMemoryFact, type MemoryFact } from '../profile/types'
import { config, gasto, ingreso, snapshot, TODAY } from './fixtures'

const month = (key: string, over: Partial<HabitMonth> = {}): HabitMonth => ({ key, done: [], planned: { investCents: 5_000 }, ...over })
const THREE = [month('2026-06'), month('2026-07'), month('2026-08')]

describe('cuándo pregunta', () => {
  it('tres meses cerrados seguidos sin invertir', () => {
    assert.deepEqual(skippedInvesting(THREE, [], TODAY, true), { months: ['2026-06', '2026-07', '2026-08'], proposedCents: 5_000, options: [2_500, 1_500] })
  })
  it('no, si en uno invertiste, apartaste, no tocaba o faltan datos', () => {
    const replace = (m: HabitMonth) => THREE.map((x) => (x.key === m.key ? m : x))
    assert.equal(skippedInvesting(replace(month('2026-07', { done: ['invest:global-equity'] })), [], TODAY, true), null)
    assert.equal(skippedInvesting(replace(month('2026-07', { done: ['invest:together'] })), [], TODAY, true), null)
    assert.equal(skippedInvesting(replace(month('2026-07', { planned: { investCents: 0 } })), [], TODAY, true), null)
    assert.equal(skippedInvesting(THREE.slice(1), [], TODAY, true), null)
    assert.equal(skippedInvesting(THREE, ['2026-08-20'], TODAY, true), null)
  })
  it('otros pasos marcados no cuentan como invertir', () => assert.ok(skippedInvesting([month('2026-06', { done: ['plan-gifts'] }), ...THREE.slice(1)], [], TODAY, true)))
  it('no, si el plan de hoy no invierte, si ya lo has hecho este mes o si ya respondiste', () => {
    assert.equal(skippedInvesting(THREE, [], TODAY, false), null)
    assert.equal(skippedInvesting(THREE, ['2026-09-02'], TODAY, true), null)
    assert.equal(skippedInvesting([...THREE, month('2026-09', { investAnswer: 'how' })], [], TODAY, true), null)
    assert.equal(skippedInvesting([month('2026-06', { investAnswer: 'forgot' }), ...THREE.slice(1)], [], TODAY, true), null)
  })
  it('propone importes redondos y siempre menores', () => {
    assert.deepEqual(realisticAmounts(5_000), [2_500, 1_500])
    assert.deepEqual(realisticAmounts(700), [400, 200])
    assert.deepEqual(realisticAmounts(100), [])
  })
  it('cada respuesta tiene un consejo', () => {
    for (const a of INVEST_ANSWERS) assert.ok(answerAdvice(a, true).length > 20)
    assert.match(answerAdvice('how', true), /padres o tutores/)
    assert.doesNotMatch(answerAdvice('how', false), /padres/)
  })
})

describe('el tope es un dato del perfil', () => {
  it('se guarda, se lee y el nuevo sustituye al anterior', () => {
    let memories: UserMemory[] = []
    for (const [i, cents] of [2_000, 0].entries()) {
      const out = applyProposal(memories, investCapProposal(cents), i + 1, () => `m${i}`)
      assert.notEqual(out.action, 'rejected')
      memories = out.memories
    }
    assert.equal(memories.length, 1)
    assert.equal(deriveProfile(memories).investCapCents, 0)
    assert.equal(profileFactsOf(memories).length, 1)
  })
  it('solo admite céntimos enteros y no negativos', () => {
    assert.ok(isValidMemoryFact({ kind: 'investCap', cents: 0 }))
    for (const bad of [-1, 1.5, '20', 1e12]) assert.equal(isValidMemoryFact({ kind: 'investCap', cents: bad }), false)
  })
  it('se explica', () => {
    assert.match(describeFact({ kind: 'investCap', cents: 2_000 }), /20,00 € al mes/)
    assert.match(describeFact({ kind: 'investCap', cents: 0 }), /no invertir/)
  })
})

describe('el plan lo respeta', () => {
  const planWith = (cap?: number) => {
    const movements = ['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)])
    const facts: MemoryFact[] = [{ kind: 'riskAttitude', value: 'balanced' }, { kind: 'horizon', value: 'long' }, { kind: 'adult', value: true }, { kind: 'minLiquidity', cents: 300_000 }, ...(cap === undefined ? [] : [{ kind: 'investCap' as const, cents: cap }])]
    const decision = decide({ context: buildFinancialContext(snapshot({ config: config(700_000), movements }), TODAY), memory: { profileFacts: facts.map((fact, i) => ({ id: `m${i}`, updatedAt: i + 1, fact })) } })
    return { decision, plan: buildAllocationPlan(decision) }
  }
  it('sin tope pide más; con tope, eso y nada más, y dice por qué', () => {
    assert.ok(monthlyInvestCents(planWith().plan) > 10_000)
    const { plan, decision } = planWith(10_000)
    assert.equal(monthlyInvestCents(plan), 10_000)
    const step = plan.steps.find((s) => s.kind === 'invest-long-term')!
    assert.match(describeStep(step, plan, decision.context.objectives).detail ?? '', /Es lo máximo que me dijiste/)
  })
  it('el dinero sin destino que no cabe en el tope va a ahorro seguro, sin hablar de tu plazo', () => {
    const { plan, decision } = planWith(10_000)
    const idle = plan.steps.find((s) => s.kind === 'idle-money')
    assert.ok(idle?.kind === 'idle-money' && idle.safe)
    assert.doesNotMatch(describeStep(idle, plan, decision.context.objectives).detail ?? '', /menos de 2 años/)
  })
  it('a cero no invierte nada, y la Guía dice lo mismo', () => {
    const { plan, decision } = planWith(0)
    assert.equal(monthlyInvestCents(plan), 0)
    assert.deepEqual(investEstimate(decision, plan), { kind: 'none', reason: 'paused' })
  })
  it('el plan a 10 años también', () => {
    const invest = (cap?: number) => {
      const { plan, decision } = planWith(cap)
      const d = buildDecadePlan(plan, decision, { stages: [], updatedAt: 1 } as never)
      return d.status === 'ready' ? Math.max(...d.phases[0].segments.map((s) => s.investCents)) : -1
    }
    assert.ok(invest() > 10_000)
    assert.equal(invest(10_000), 10_000)
    assert.equal(invest(0), 0)
  })
})
