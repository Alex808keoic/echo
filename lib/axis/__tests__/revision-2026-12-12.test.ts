/**
 * Revisión como asesor del 2026-12-12, con la copia real de un menor (35 € de paga, ~1.000 €, un trabajo suelto de
 * 600 € y regalos de grupo que adelanta). Cada fallo encontrado queda aquí como caso, con datos parecidos y sin nombres.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildAllocationPlan, planInvestment, type PlanStep } from '../plan/allocation'
import { checkPlan } from '../plan/invariants'
import { describeStep } from '../plan/describe'
import { monthChecklist } from '../plan/checklist'
import { projectWealth } from '../plan/projection'
import { inflationFrom } from '../plan/inflation'
import { checkData } from '../plan/data-checks'
import { investPot } from '../plan/pot'
import { adulthoodDate, ageOn, isMinorOn } from '../profile/derive'
import { birthDateProposal, questionsFor } from '../profile/questionnaire'
import { isValidMemoryFact } from '../profile/types'
import { endedExpenses, reimbursedExpenses } from '../../finance/summary'
import { isOneOff, type Movement, type Objective, type RecurringMovement } from '../../types'
import type { AxisMemory } from '../types'
import { config, gasto, ingreso, movement, objective, snapshot } from './fixtures'

const ASOF = '2026-12-12'
const profile = (over: Record<string, unknown> = {}): AxisMemory => {
  const fields: Record<string, unknown> = { horizon: 'medium', riskAttitude: 'dynamic', irregularIncome: true, adult: false, work: 'student', dependents: false, investingExperience: 'some', lossCapacity: 'high', ...over }
  return { profileFacts: Object.entries(fields).map(([kind, value], i) => ({ id: `f${i}`, updatedAt: i + 1, fact: { kind, value } })) } as unknown as AxisMemory
}
const paga: RecurringMovement = { id: 'paga', name: 'Paga', type: 'ingreso', amountCents: 3_500, category: 'Paga', frequency: 'monthly', startDate: '2026-10-01', doneThrough: '2026-12-01', createdAt: 1, updatedAt: 1 }
const fromFixed = (date: string): Movement => movement({ type: 'ingreso', amountCents: 3_500, date, category: 'Paga', recurringId: 'paga', occurrence: date })
/** Dos meses completos: 35 € de paga, ~25 € de gasto, un regalo de 20 € y un trabajo de 600 €. */
const months = (): Movement[] => [
  fromFixed('2026-10-01'),
  movement({ type: 'ingreso', amountCents: 60_000, date: '2026-10-11', category: 'Trabajos extra' }),
  gasto('2026-10-09', 1_400, 'Restaurantes'),
  gasto('2026-10-20', 1_000, 'Supermercado'),
  fromFixed('2026-11-01'),
  movement({ type: 'ingreso', amountCents: 2_000, date: '2026-11-17', category: 'Regalos', nota: 'Abuelo' }),
  gasto('2026-11-06', 1_500, 'Restaurantes'),
  gasto('2026-11-14', 1_100, 'Supermercado'),
  fromFixed('2026-12-01'),
]
const cushion = (cents = 28_200) => objective({ name: 'Fondo de emergencia', targetCents: cents, priority: 1 })
const run = (movements: Movement[], objectives: Objective[], memory: AxisMemory, options: Parameters<typeof buildAllocationPlan>[1] = {}) => {
  const ctx = buildFinancialContext(snapshot({ config: config(40_000), movements, objectives, recurring: [paga] }), ASOF)
  const decision = decide({ context: ctx, memory })
  const plan = buildAllocationPlan(decision, options)
  return { ctx, decision, plan, violations: checkPlan(plan, decision) }
}
const step = <K extends PlanStep['kind']>(steps: PlanStep[], kind: K) => steps.find((s): s is Extract<PlanStep, { kind: K }> => s.kind === kind)
const born = (value = '2011-06-29') => ({ id: 'bd', updatedAt: 100, fact: { kind: 'birthDate', value } })
const withFacts = (base: AxisMemory, ...extra: Array<{ id: string; updatedAt: number; fact: unknown }>): AxisMemory =>
  ({ ...base, profileFacts: [...(base.profileFacts ?? []), ...extra] }) as unknown as AxisMemory

describe('los extras no son ingreso de cada mes', () => {
  it('un regalo, un trabajo extra o una venta cuentan como puntuales; el que viene de «Fijos», no', () => {
    assert.equal(isOneOff({ type: 'ingreso', category: 'Regalos' }), true)
    assert.equal(isOneOff({ type: 'ingreso', category: 'Trabajos extra' }), true)
    assert.equal(isOneOff({ type: 'ingreso', category: 'Ventas' }), true)
    assert.equal(isOneOff({ type: 'ingreso', category: 'Regalos', recurringId: 'r1' }), false)
    assert.equal(isOneOff({ type: 'ingreso', category: 'Paga' }), false)
    assert.equal(isOneOff({ type: 'gasto', category: 'Regalos' }), false, 'un gasto en regalos sigue siendo habitual')
  })

  it('caso real: con el regalo del abuelo, el plan contaba 17 € al mes; sin él, lo que de verdad sobra de la paga', () => {
    const { plan, violations } = run(months(), [cushion()], profile())
    assert.equal(plan.monthly?.savingsCents, 1_000, '35 € − ~25 € de gasto (con el regalo saldrían 20 €)')
    assert.deepEqual(violations, [])
  })
})

describe('«Era el último pago»', () => {
  const sub = (date: string, extra: Partial<Movement> = {}) => movement({ type: 'gasto', amountCents: 2_178, date, category: 'Otros', motivo: 'Claude', ...extra })

  it('ese gasto y los anteriores con el mismo texto dejan de ser habituales; los de otro texto, no', () => {
    const list = [sub('2026-10-13'), sub('2026-12-05', { ultimoPago: true }), gasto('2026-11-02', 500, 'Otros', 'Spotify')]
    const ended = endedExpenses(list)
    assert.deepEqual([...ended.keys()].sort(), [list[0].id, list[1].id].sort())
    assert.equal(reimbursedExpenses(list).get(list[0].id), 2_178)
    assert.equal(ended.has(list[2].id), false)
  })

  it('no avisa de que «se repite» algo que ya no pagas', () => {
    const list = [sub('2026-10-13', { puntual: true }), sub('2026-12-05')]
    const before = checkData({ movements: list, objectives: [], memories: [], asOf: ASOF })
    assert.ok(before.some((i) => i.kind === 'habitual-marked-one-off'))
    const after = checkData({ movements: [list[0], { ...list[1], ultimoPago: true }], objectives: [], memories: [], asOf: ASOF })
    assert.equal(after.some((i) => i.kind === 'habitual-marked-one-off'), false)
  })
})

describe('lo que te deben', () => {
  const advance = (date: string, cents: number, nota: string, quien: string) => movement({ type: 'gasto', amountCents: cents, date, category: 'Regalos', nota, porDevolver: { cents, quien } })
  const deuda = (date: string, cents: number, nota: string) => movement({ type: 'ingreso', amountCents: cents, date, category: 'Deuda', nota })

  it('una devolución suelta que comparte palabra con un adelanto pendiente se avisa; una deuda sin relación, no', () => {
    const a = advance('2026-12-03', 8_000, 'Cumple', 'Grupo')
    const issues = checkData({ movements: [a, deuda('2026-12-03', 810, 'Regalo bibi'), deuda('2026-11-30', 1_000, 'Deuda de mi hermana')], objectives: [], memories: [], asOf: ASOF })
    const loose = issues.filter((i) => i.kind === 'unlinked-return')
    assert.equal(loose.length, 1)
    assert.match(describeStep({ kind: 'check-data', issues: loose }, { steps: [] } as never, []).detail ?? '', /Es la devolución de un adelanto/)
  })

  it('un adelanto de hace más de 3 semanas se recuerda, con quién y cuánto falta', () => {
    const a = advance('2026-11-10', 4_099, 'Cumple', 'Lucas')
    const ret = movement({ type: 'ingreso', amountCents: 1_700, date: '2026-11-30', category: 'Deuda', devolucionDe: a.id })
    const old = checkData({ movements: [a, ret], objectives: [], memories: [], asOf: ASOF }).find((i) => i.kind === 'old-advance')
    assert.ok(old && old.kind === 'old-advance')
    assert.equal(old.pendingCents, 2_399)
    assert.equal(old.quien, 'Lucas')
    assert.equal(old.days, 32)
  })
})

describe('fecha de nacimiento', () => {
  it('edad, día de los 18 y menor de edad, aunque la respuesta «¿Eres mayor de edad?» diga otra cosa', () => {
    assert.equal(ageOn('2011-06-29', '2026-12-12'), 15)
    assert.equal(ageOn('2011-06-29', '2029-06-28'), 17)
    assert.equal(ageOn('2011-06-29', '2029-06-29'), 18)
    assert.equal(adulthoodDate('2011-06-29'), '2029-06-29')
    assert.equal(adulthoodDate('2012-02-29'), '2030-03-01')
    assert.equal(isMinorOn({ birthDate: '2011-06-29', adult: true }, ASOF), true)
    assert.equal(isMinorOn({ adult: false }, ASOF), true)
    assert.equal(isMinorOn({}, ASOF), false)
    const { decision } = run(months(), [cushion()], withFacts(profile({ adult: true }), born()))
    assert.equal(decision.profile.fields.adult, false)
    assert.deepEqual(decision.profile.fields.age, { years: 15, adulthoodDate: '2029-06-29' })
  })

  it('el hecho se valida y la pregunta de menores desaparece para un adulto', () => {
    assert.ok(isValidMemoryFact({ kind: 'birthDate', value: '2011-06-29' }))
    assert.equal(isValidMemoryFact({ kind: 'birthDate', value: '2011-02-30' }), false)
    assert.equal(isValidMemoryFact({ kind: 'birthDate', value: '3000-01-01' }), false)
    assert.equal(birthDateProposal('2011-06-29', '2011-06-29'), null, 'si no cambia, no se guarda')
    assert.equal(birthDateProposal('2011-06-29', undefined)?.fact?.kind, 'birthDate')
    assert.ok(questionsFor({ adult: false }).some((q) => q.id === 'investAccount'))
    assert.equal(questionsFor({ adult: true }).some((q) => q.id === 'investAccount'), false)
  })

  it('a tus 18: cuánto tendrías siguiendo el plan, lo que suman 100 € al mes y lo que rinde un año', () => {
    const { plan, violations } = run(months(), [cushion()], withFacts(profile(), born()))
    const at = step(plan.steps, 'at-adulthood')
    assert.ok(at)
    assert.equal(at.date, '2029-06-29')
    assert.equal(at.months, 30)
    assert.equal(at.per100Cents, 300_000)
    assert.ok(at.midCents > at.contributedCents && at.badCents < at.midCents && at.goodCents > at.midCents)
    assert.ok(at.yearReturnCents > 0 && at.yearReturnCents < 10_000, 'con ~1.000 €, unas decenas de euros')
    assert.match(describeStep(at, plan, []).note ?? '', /lo que más cuenta es lo que ganas/)
    assert.deepEqual(violations, [])
  })
})

describe('dos partes: lo que gastarás y lo que no tocarás', () => {
  const part = { id: 'sp', updatedAt: 101, fact: { kind: 'spendAtHorizon', value: 'part' } }
  const spendGoal = () => objective({ name: 'Para gastar a los 18', targetCents: 20_000, targetDate: '2029-06-29' })

  it('«una parte» sin objetivo para gastar: el plan propone crearlo a tus 18 y mientras sigue a medio plazo', () => {
    const { plan, decision, violations } = run(months(), [cushion()], withFacts(profile(), born(), part))
    assert.equal(decision.profile.fields.horizon, 'medium')
    const create = step(plan.steps, 'create-spend-goal')
    assert.ok(create)
    assert.equal(create.name, 'Para gastar a los 18')
    assert.equal(create.targetDate, '2029-06-29')
    assert.ok(monthChecklist(plan, decision.context.objectives).some((i) => i.id === 'create-spend-goal'))
    assert.ok(planInvestment(plan).lumpMix.some((p) => p.key === 'bonds'), 'medio plazo: 50/50')
    assert.match(describeStep(step(plan.steps, 'idle-money')!, plan, []).note ?? '', /corto plazo \(de 1 a 3 años\)/)
    assert.deepEqual(violations, [])
  })

  it('con el objetivo creado, lo demás se invierte a largo plazo (perfil dinámico: todo bolsa global) y lo del objetivo, a ahorro seguro', () => {
    const { plan, decision, violations } = run(months(), [cushion(), spendGoal()], withFacts(profile(), born(), part))
    assert.equal(decision.profile.fields.horizon, 'long')
    assert.equal(decision.profile.fields.declaredHorizon, 'medium')
    assert.equal(step(plan.steps, 'create-spend-goal'), undefined)
    const idle = step(plan.steps, 'idle-money')
    assert.ok(idle && !idle.safe)
    assert.deepEqual(idle.mix.map((p) => p.key), ['global-equity'])
    assert.equal(idle.splitHorizon, true)
    assert.ok(step(plan.steps, 'goal-cash-to-safe'), 'el objetivo cubierto, a ahorro seguro')
    assert.deepEqual(violations, [])
  })

  it('«casi nada»: largo plazo sin necesidad de objetivo', () => {
    const { decision } = run(months(), [cushion()], withFacts(profile(), { id: 'sp', updatedAt: 101, fact: { kind: 'spendAtHorizon', value: 'little' } }))
    assert.equal(decision.profile.fields.horizon, 'long')
  })

  it('«casi todo»: el plazo que respondiste no cambia', () => {
    const { decision, plan } = run(months(), [cushion(), spendGoal()], withFacts(profile(), { id: 'sp', updatedAt: 101, fact: { kind: 'spendAtHorizon', value: 'most' } }))
    assert.equal(decision.profile.fields.horizon, 'medium')
    assert.equal(step(plan.steps, 'create-spend-goal'), undefined)
  })
})

describe('invertir siendo menor y el efectivo', () => {
  it('a nombre de los padres: avisa de que legalmente es suyo y de lo que pasa a los 18', () => {
    const { plan } = run(months(), [cushion()], withFacts(profile(), born(), { id: 'ia', updatedAt: 102, fact: { kind: 'investAccount', value: 'parents' } }))
    const s = step(plan.steps, 'minor-invest')
    assert.ok(s)
    assert.equal(s.account, 'parents')
    const v = describeStep(s, plan, [])
    assert.match(v.detail ?? '', /legalmente el dinero es suyo/)
    assert.match(v.detail ?? '', /donación/)
    assert.match(v.note ?? '', /29\/6\/2029/)
  })

  it('sin decir a nombre de quién, propone la opción limpia y lleva a «Tu perfil»; un adulto no lo ve', () => {
    const minor = run(months(), [cushion()], profile())
    const s = step(minor.plan.steps, 'minor-invest')
    assert.ok(s && s.account === null)
    assert.equal(describeStep(s, minor.plan, []).action?.kind, 'answer-profile')
    assert.equal(step(run(months(), [cushion()], profile({ adult: true })).plan.steps, 'minor-invest'), undefined)
  })

  it('mucho efectivo: deja un mes de gasto (mínimo 50 €) y el resto a la cuenta; poco, no se avisa', () => {
    const { plan } = run(months(), [cushion()], profile(), { cashCents: 26_691 })
    const s = step(plan.steps, 'too-much-cash')
    assert.ok(s)
    assert.equal(s.keepCents, 5_000)
    assert.match(describeStep(s, plan, []).detail ?? '', /216,91/)
    assert.equal(step(run(months(), [cushion()], profile(), { cashCents: 9_000 }).plan.steps, 'too-much-cash'), undefined)
  })
})

describe('proyección', () => {
  it('el dinero sin destino que el plan propone invertir crece con su mezcla (antes se quedaba al 0 %)', () => {
    const { plan, ctx } = run(months(), [cushion()], profile({ horizon: 'long' }))
    const idle = step(plan.steps, 'idle-money')
    assert.ok(idle && idle.idleCents > 0)
    const p = projectWealth(plan, ctx, 5, inflationFrom(null))
    assert.ok(p)
    const quiet = projectWealth({ ...plan, steps: plan.steps.filter((s) => s.kind !== 'idle-money') }, ctx, 5, inflationFrom(null))
    assert.ok(quiet && p.midCents > quiet.midCents)
  })
})

describe('lo apartado para invertir', () => {
  it('suma los meses que marcaste «apartar», desde la última inversión apuntada, y avisa de lo invertido sin apuntar', () => {
    const months = [
      { key: '2026-10', done: ['invest:together'], planned: { investCents: 1_100 } },
      { key: '2026-11', done: ['invest:together'], planned: { investCents: 900 } },
      { key: '2026-12', done: ['invest:global-equity'], planned: { investCents: 1_700 } },
    ]
    assert.deepEqual(investPot(months, [], '2026-12'), { cents: 2_000, months: ['2026-10', '2026-11'], goalCents: 5_000, unrecorded: ['2026-12'] })
    const after = investPot(months, ['2026-10-20'], '2026-12')
    assert.equal(after.cents, 900, 'lo de octubre ya se invirtió')
    assert.deepEqual(investPot(months, ['2026-12-05'], '2026-12').unrecorded, [])
  })
})
