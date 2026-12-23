import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildAllocationPlan, planInvestment } from '../plan/allocation'
import { buildDecadePlan, type DecadePlan } from '../plan/decade'
import { DECADE_MONTHS, defaultStages, futureStages, isDecadeSettings, monthDiff, type DecadeSettings, type DecadeStage } from '../plan/decade-stages'
import { decadeWarnings, lumpLine, phaseHeadline, phaseInvestCents, phaseNotes, phasePicks, segmentLines } from '../plan/decade-text'
import type { AxisMemory } from '../types'
import type { Debt, Objective, Position } from '../../types'
import { config, gasto, movement, objective, position, snapshot } from './fixtures'

const ASOF = '2026-12-23'
const TEEN = { horizon: 'long', riskAttitude: 'dynamic', irregularIncome: true, work: 'student', dependents: false, investingExperience: 'some', lossCapacity: 'high', birthDate: '2011-06-29' }
const WORKER = { horizon: 'long', riskAttitude: 'balanced', adult: true, work: 'employee', dependents: false, investingExperience: 'some', lossCapacity: 'high' }

interface Case {
  facts?: Record<string, unknown>
  income?: number
  spending?: number
  liquid?: number
  objectives?: Objective[]
  positions?: Position[]
  debts?: Debt[]
  settings?: DecadeSettings
}
function run({ facts = WORKER, income = 200_000, spending = 120_000, liquid = 500_000, objectives = [], positions = [], debts = [], settings }: Case = {}) {
  const months = ['2026-09', '2026-10', '2026-11']
  const movements = months.flatMap((m) => [movement({ type: 'ingreso', amountCents: income, date: `${m}-01`, category: 'Paga' }), gasto(`${m}-10`, spending)])
  const saved = (income - spending) * months.length
  const ctx = buildFinancialContext(snapshot({ config: config(liquid - saved), movements, objectives, positions, debts }), ASOF)
  const memory = { profileFacts: Object.entries(facts).map(([kind, value], i) => ({ id: `f${i}`, updatedAt: i + 1, fact: { kind, value } })) } as unknown as AxisMemory
  const decision = decide({ context: ctx, memory })
  const plan = buildAllocationPlan(decision)
  return { plan, decision, decade: buildDecadePlan(plan, decision, settings) }
}
const ready = (c?: Case): DecadePlan & { invest: number } => {
  const r = run(c)
  assert.equal(r.decade.status, 'ready')
  return { ...(r.decade as DecadePlan), invest: planInvestment(r.plan).monthlyCents }
}
const cushion = (cents: number) => objective({ name: 'Fondo de emergencia', targetCents: cents, priority: 1 })
const stage = (over: Partial<DecadeStage> = {}): DecadeStage => ({ id: 's1', kind: 'other', label: 'Cambio', from: '2030-01', incomeCents: 200_000, spendingCents: 120_000, upfrontCents: 0, ...over })
const teen: Case = { facts: TEEN, income: 3_500, spending: 2_500, liquid: 100_000 }

describe('coincide con «Tu plan» hoy', () => {
  const cases: Record<string, Case> = {
    'menor con paga': teen,
    'con sueldo y sin objetivos': { objectives: [cushion(360_000)] },
    'colchón a medias': { liquid: 100_000 },
    'objetivo cubierto': { ...teen, objectives: [cushion(15_000), objective({ name: 'Para gastar', targetCents: 20_000, targetDate: '2029-06-29', priority: 2 })] },
    'objetivo cercano pendiente': { objectives: [cushion(360_000), objective({ name: 'Coche', targetCents: 800_000, targetDate: '2028-12-20', priority: 2 })] },
    'objetivo sin fecha': { objectives: [cushion(360_000), objective({ name: 'Viaje', targetCents: 2_000_000, priority: 2 })] },
    'objetivo lejano': { objectives: [cushion(360_000), objective({ name: 'Casa', targetCents: 5_000_000, targetDate: '2034-12-20', priority: 2 })] },
  }
  for (const [name, c] of Object.entries(cases))
    it(name, () => {
      const d = ready(c)
      const first = d.phases[0].segments[0]
      assert.ok(Math.abs(first.investCents - d.invest) <= 200, `10 años: ${first.investCents}; plan: ${d.invest}`)
    })

  it('empieza con el patrimonio de hoy y dura 120 meses', () => {
    const d = ready({ positions: [position({ name: 'MSCI World indexado', valueCents: 300_000, assetType: 'global-equity' })] })
    assert.equal(d.startCents, d.series[0].midCents)
    assert.equal(d.series.length, DECADE_MONTHS + 1)
    assert.equal(d.years.length, 10)
    assert.equal(d.phases.reduce((t, p) => t + p.months, 0), DECADE_MONTHS)
    for (const p of d.phases) assert.equal(p.segments.reduce((t, s) => t + s.months, 0), p.months)
  })
})

describe('etapas', () => {
  it('a un menor: estudios a los 18, trabajo a los 22 e independizarse a los 25', () => {
    const d = ready(teen)
    assert.deepEqual(d.phases.map((p) => [p.kind, p.from, p.ageFrom]), [['now', '2026-12', 15], ['study', '2029-09', 18], ['work', '2033-09', 22], ['independent', '2036-09', 25]])
    assert.equal(d.assumedStages, true)
  })

  it('a quien ya trabaja no se le inventa ninguna', () => {
    assert.equal(ready().phases.length, 1)
  })

  it('un estudiante adulto sin fecha de nacimiento empieza por el trabajo', () => {
    const s = defaultStages({ adult: true, work: 'student' }, ASOF, { incomeCents: 0, spendingCents: 0 })
    assert.deepEqual(s.map((x) => x.kind), ['work', 'independent'])
  })

  it('las etapas propuestas siempre van en orden y dentro de los 10 años, a cualquier edad', () => {
    for (let year = 1996; year <= 2016; year++)
      for (const m of ['01', '09', '12']) {
        const adult = 2026 - year >= 18
        const s = defaultStages({ birthDate: `${year}-${m}-15`, adult, work: 'student' }, ASOF, { incomeCents: 0, spendingCents: 0 })
        const at = s.map((x) => monthDiff('2026-12', x.from))
        assert.ok(at.every((a, i) => a > 0 && a < DECADE_MONTHS && (i === 0 || a > at[i - 1])), `${year}-${m}: ${at}`)
      }
  })

  it('una etapa que ya ha empezado desaparece: mandan los datos', () => {
    assert.deepEqual(futureStages([stage({ from: '2026-12' }), stage({ id: 's2', from: '2027-01' })], '2026-12').map((s) => s.id), ['s2'])
  })

  it('quitar todas deja solo «Ahora»', () => {
    assert.equal(ready({ ...teen, settings: { extraMonthlyCents: 0, stages: [] } }).phases.length, 1)
  })

  it('valida lo guardado', () => {
    assert.equal(isDecadeSettings({ extraMonthlyCents: 0, stages: [stage()] }), true)
    assert.equal(isDecadeSettings({ extraMonthlyCents: 0, stages: [stage(), stage({ id: 's2' })] }), false, 'dos el mismo mes')
    assert.equal(isDecadeSettings({ extraMonthlyCents: -1 }), false)
    assert.equal(isDecadeSettings({ extraMonthlyCents: 0, stages: [stage({ from: '2030-13' })] }), false)
  })
})

describe('qué hace en cada etapa', () => {
  it('si gastarás más, baja la inversión pero no la para', () => {
    const d = ready({ settings: { extraMonthlyCents: 0, stages: [stage({ spendingCents: 170_000 })] } })
    const [a, b] = d.phases
    assert.ok(phaseInvestCents(b) > 0 && phaseInvestCents(b) < phaseInvestCents(a))
    assert.match(phaseHeadline(b, a), /baja la inversión .* pero no la pares/)
  })

  it('la fianza y el colchón mayor están listos al independizarse', () => {
    const d = ready(teen)
    const last = d.phases.at(-1)!
    assert.equal(last.missingCents, 0)
    assert.deepEqual(decadeWarnings(d), [])
  })

  it('si el ahorro no llega para una entrada, pasa a seguro lo invertido antes, poco a poco', () => {
    const d = ready({ positions: [position({ name: 'Indexado', valueCents: 6_000_000, assetType: 'global-equity' })], settings: { extraMonthlyCents: 0, stages: [stage({ upfrontCents: 5_000_000 })] } })
    const sold = d.phases[0].segments.filter((s) => s.soldCents > 0)
    assert.ok(sold.reduce((t, s) => t + s.months, 0) >= 30)
    assert.equal(d.phases[1].missingCents, 0)
  })

  it('avisa si no llega', () => {
    const d = ready({ settings: { extraMonthlyCents: 0, stages: [stage({ from: '2027-06', upfrontCents: 9_000_000 })] } })
    assert.match(decadeWarnings(d).join(' '), /te faltarían unos/)
  })

  it('gastar más de lo que ingresas: no invierte, saca del ahorro y dice cuándo se acaba', () => {
    const d = ready({ settings: { extraMonthlyCents: 0, stages: [stage({ incomeCents: 0, spendingCents: 150_000, from: '2027-06' })] } })
    const p = d.phases[1]
    assert.equal(phaseInvestCents(p), 0)
    assert.equal(p.average.withdrawnCents, 150_000)
    assert.ok(d.runsOutAt)
    assert.match(decadeWarnings(d)[0], /te quedarías sin dinero/)
    // Lo que faltó no se olvida: queda como deuda (500.000 + 6 meses de 80.000 − 114 meses de 150.000).
    assert.ok(d.endCents < -15_000_000, String(d.endCents))
  })

  it('un gasto mayor que el ingreso que ya se sabe se aparta antes de que empiece', () => {
    const d = ready({
      positions: [position({ name: 'Indexado', valueCents: 5_000_000, assetType: 'global-equity' })],
      settings: { extraMonthlyCents: 0, stages: [stage({ label: 'Máster', from: '2030-09', incomeCents: 0, spendingCents: 60_000 }), stage({ id: 's2', from: '2032-09' })] },
    })
    assert.ok(d.phases[0].segments.some((s) => s.reserveCents > 0))
    assert.equal(d.runsOutAt, null)
    assert.equal(d.phases[1].average.withdrawnCents, 60_000)
    assert.ok(phaseInvestCents(d.phases[2]) > 0)
  })

  it('ningún tramo suelto de un mes', () => {
    for (const c of [teen, {}]) for (const p of ready(c).phases) if (p.months > 1) assert.ok(p.segments.every((s) => s.months > 1))
  })

  it('un objetivo con fecha se gasta en su fecha', () => {
    const d = ready({ objectives: [cushion(360_000), objective({ name: 'Coche', targetCents: 800_000, targetDate: '2028-12-20', priority: 2 })] })
    assert.deepEqual(d.phases[0].goals.map((g) => [g.name, g.cents]), [['Coche', 800_000]])
    assert.deepEqual(d.goalsShort, [])
    assert.ok(d.series[25].midCents < d.series[22].midCents)
  })

  it('las deudas caras van antes de invertir', () => {
    const debt = { id: 'd', name: 'Tarjeta', balanceCents: 1_000_000, aprBp: 2_000, monthlyPaymentCents: 10_000, createdAt: 1, updatedAt: 1 } as Debt
    const d = ready({ debts: [debt], liquid: 200_000 })
    const [first] = d.phases[0].segments
    assert.equal(first.investCents, 0)
    assert.ok(first.debtCents > 0)
    assert.ok(d.phases[0].segments.at(-1)!.investCents > 0)
  })

  it('con un plazo de menos de 2 años espera; después invierte', () => {
    const d = ready({ facts: { ...WORKER, horizon: 'short' } })
    assert.equal(d.years[0].investCents, 0)
    assert.equal(d.years[1].investCents, 0)
    assert.ok(d.years[2].investCents > 0)
    assert.match(decadeWarnings(d).join(' '), /menos de 2 años/)
  })

  it('dice primero qué hacer con el dinero que ya tienes, lo mismo que «Tu plan»', () => {
    const { plan, decade } = run(teen)
    assert.equal(decade.status, 'ready')
    const [first, ...rest] = (decade as DecadePlan).phases
    assert.equal(first.lump?.cents, planInvestment(plan).lumpCents)
    assert.match(lumpLine(first) ?? '', /^Primero, invierte los/)
    assert.ok(rest.every((p) => p.lump === null))
  })

  it('los extras suman', () => {
    const plain = ready(teen)
    const extra = ready({ ...teen, settings: { extraMonthlyCents: 5_000 } })
    assert.ok(extra.endCents > plain.endCents + 5_000 * 33 * 0.9)
    assert.equal(extra.phases.length, plain.phases.length, 'sin tocar las etapas, siguen las propuestas')
  })

  it('cada etapa que invierte dice el producto exacto', () => {
    for (const p of ready(teen).phases) if (phaseInvestCents(p) > 0) assert.ok(phasePicks(p).every((x) => x.pick.main.isin))
  })
})

describe('cifras', () => {
  it('no crea ni pierde dinero: sin invertir y con todo a la inflación, es lo de hoy más lo ahorrado', () => {
    const d = ready({ facts: { ...WORKER, horizon: 'short' }, liquid: 500_000 })
    // Dos primeros años sin invertir: todo en ahorro seguro, que paga la inflación.
    assert.ok(Math.abs(d.series[24].midCents - (d.startCents + 80_000 * 24)) <= 500)
  })

  it('mal ≤ normal ≤ bien todos los meses, y se repite igual', () => {
    const a = ready(teen)
    assert.ok(a.series.every((s) => s.badCents <= s.midCents && s.midCents <= s.goodCents))
    assert.ok(a.series[120].badCents < a.series[120].goodCents)
    assert.deepEqual(ready(teen).series, a.series)
  })

  it('ningún texto sale vacío ni con NaN', () => {
    for (const c of [teen, {}, { debts: [] }, { settings: { extraMonthlyCents: 0, stages: [stage({ incomeCents: 0, spendingCents: 0 })] } }] as Case[]) {
      const d = ready(c)
      const texts = d.phases.flatMap((p, i) => [phaseHeadline(p, d.phases[i - 1] ?? null), ...phaseNotes(p, d.phases[i - 1] ?? null), ...p.segments.flatMap(segmentLines)])
      assert.ok(texts.every((t) => t.length > 0 && !/NaN|undefined|Infinity/.test(t)))
    }
  })

  it('sin perfil o sin datos lo dice en vez de inventar', () => {
    const { horizon: _h, ...noHorizon } = WORKER
    assert.deepEqual(run({ facts: noHorizon }).decade, { status: 'blocked', blocker: 'no-profile' })
    const ctx = buildFinancialContext(snapshot(), ASOF)
    const decision = decide({ context: ctx })
    assert.deepEqual(buildDecadePlan(buildAllocationPlan(decision), decision), { status: 'blocked', blocker: 'no-data' })
  })
})
