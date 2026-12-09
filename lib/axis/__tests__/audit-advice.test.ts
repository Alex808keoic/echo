/**
 * Auditoría 2026-12-09, tandas 2 y 3: lo que AXIS recomienda con deudas (A3),
 * con el colchón cubierto o marcado como conseguido (A1) y el titular de
 * ahorro con el mes a medias o con algo puntual (A2).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AI_ENGINE_INFO } from '../ai-engine'
import { render } from '../compose'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import type { Debt } from '../../types'
import { config, gasto, healthyMovements, ingreso, movement, objective, snapshot, TODAY } from './fixtures'

const debt = (input: Partial<Debt> & { name: string; aprBp: number }): Debt => ({ id: `d-${input.name}`, balanceCents: 300_000, monthlyPaymentCents: 15_000, createdAt: 1, updatedAt: 1, ...input }) as Debt

function decideWith(opts: { liquid?: number; debts?: Debt[]; objectives?: ReturnType<typeof objective>[] }) {
  const ctx = buildFinancialContext(snapshot({ config: config(opts.liquid ?? 150_000), movements: healthyMovements(), objectives: opts.objectives ?? [], debts: opts.debts ?? [] }), TODAY)
  return decide({ context: ctx })
}

describe('A3 · AXIS tiene en cuenta las deudas', () => {
  it('una tarjeta al 22 % lidera la recomendación: devolverla antes (el mismo criterio que «Tu plan»)', () => {
    const d = decideWith({ liquid: 400_000, debts: [debt({ name: 'Tarjeta', aprBp: 2200 })] })
    const signal = d.signals.find((s) => s.id === 'debts.expensive:d-Tarjeta')
    assert.ok(signal, 'hay señal de deuda cara')
    assert.equal(signal.priority, 'high')
    assert.equal(d.recommendation?.action?.verb, 'pay-debt')
    assert.match(d.recommendation?.what ?? '', /devolver antes «Tarjeta»/)
    assert.match(signal.fact, /22 %/)
  })

  it('una deuda barata (hipoteca al 2 %) no genera señal ni cambia la recomendación', () => {
    const without = decideWith({})
    const withMortgage = decideWith({ debts: [debt({ name: 'Hipoteca', aprBp: 200, balanceCents: 10_000_000, monthlyPaymentCents: 20_000 })] })
    assert.equal(withMortgage.signals.some((s) => s.domain === 'debts'), false)
    assert.deepEqual(withMortgage.recommendation, without.recommendation)
  })

  it('una deuda intermedia (5 %) se menciona sin imponer nada', () => {
    const d = decideWith({ debts: [debt({ name: 'Coche', aprBp: 500 })] })
    const signal = d.signals.find((s) => s.id === 'debts.moderate:d-Coche')
    assert.ok(signal)
    assert.equal(signal.recommendation, undefined)
    assert.notEqual(d.recommendation?.action?.verb, 'pay-debt')
  })

  it('cuotas por encima del 35 % de los ingresos: aviso de carga', () => {
    // Ingresos de 2.000 €/mes; cuota de 900 € (45 %), deuda barata.
    const d = decideWith({ debts: [debt({ name: 'Hipoteca', aprBp: 250, balanceCents: 15_000_000, monthlyPaymentCents: 90_000 })] })
    const load = d.signals.find((s) => s.id === 'debts.load')
    assert.ok(load, 'hay aviso de carga')
    assert.match(load.fact, /45 %/)
  })

  it('sin deudas, el análisis es idéntico al de siempre', () => {
    const d = decideWith({})
    assert.equal(d.signals.some((s) => s.domain === 'debts'), false)
  })
})

describe('A1 · el colchón no se marca como conseguido', () => {
  it('colchón cubierto: ninguna recomendación de «márcalo como conseguido»', () => {
    const d = decideWith({ liquid: 400_000, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 100_000 })] })
    const covered = d.signals.find((s) => s.id.startsWith('objectives.covered:'))
    assert.ok(covered, 'hay señal de colchón cubierto')
    assert.equal(covered.recommendation, undefined)
    assert.match(covered.interpretation, /no lo marques como conseguido/)
    for (const s of d.signals) assert.doesNotMatch(s.recommendation?.what ?? '', /márcalo como conseguido/)
  })

  it('otro objetivo cubierto conserva su consejo de siempre', () => {
    const d = decideWith({ liquid: 400_000, objectives: [objective({ name: 'Viaje', targetCents: 100_000 })] })
    const covered = d.signals.find((s) => s.id.startsWith('objectives.covered:'))
    assert.match(covered?.recommendation?.what ?? '', /márcalo como conseguido/)
  })

  it('colchón marcado como conseguido: AXIS propone volver a activarlo', () => {
    const d = decideWith({ objectives: [objective({ name: 'Fondo de emergencia', targetCents: 100_000, achievedAt: Date.parse('2026-08-01') })] })
    const s = d.signals.find((x) => x.id.startsWith('objectives.completed:'))
    assert.ok(s)
    assert.equal(s.priority, 'medium')
    assert.match(s.recommendation?.what ?? '', /Vuelve a activar/)
  })
})

describe('A2 · el titular de ahorro usa los meses completos y deja fuera lo puntual', () => {
  const savingsSignal = (d: ReturnType<typeof decide>) => d.signals.find((s) => s.id === 'savings.healthy' || s.id === 'savings.tight')

  it('día 9 con solo la nómina: ya no dice «ahorras el 100 %» a quien ahorra un 4 % en sus meses completos', () => {
    // Junio, julio y agosto completos: 2.000 € de ingresos y 1.920 € de gastos (4 %). Septiembre: solo la nómina.
    const movements = [
      ...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000, 'Vivienda'), gasto(`2026-${m}-20`, 92_000)]),
      ingreso('2026-09-01', 200_000),
    ]
    const ctx = buildFinancialContext(snapshot({ config: config(300_000), movements }), '2026-09-09')
    const d = decide({ context: ctx })
    const s = savingsSignal(d)
    assert.ok(s, 'hay titular de ahorro')
    assert.equal(s.id, 'savings.tight', 'un 4 % es ahorro ajustado, no sano')
    assert.match(s.fact, /En tus meses completos ahorras unos 80,00 € al mes: un 4%/)
    // El titular que ve el usuario es ese mismo hecho (antes: «Este mes ahorras el 100 %»).
    const result = render(d, AI_ENGINE_INFO)
    assert.equal(result.status, 'analysis')
    if (result.status === 'analysis') {
      assert.equal(result.analysis.headline, s.fact)
      assert.doesNotMatch(result.analysis.interpretation.summary, /sólida/)
    }
  })

  it('sin meses completos: lo puntual no cuenta y se avisa de que el mes no ha terminado', () => {
    const movements = [ingreso('2026-09-01', 150_000), movement({ type: 'ingreso', amountCents: 300_000, date: '2026-09-03', category: 'Otros', puntual: true }), gasto('2026-09-05', 30_000)]
    const ctx = buildFinancialContext(snapshot({ config: config(0), movements }), TODAY)
    const s = savingsSignal(decide({ context: ctx }))
    assert.ok(s)
    // 1.500 € habituales − 300 € de gasto = 1.200 € (80 %); con lo puntual habría dicho 4.200 € (93 %).
    assert.match(s.fact, /llevas ahorrados 1\.200,00 €: un 80% de tus ingresos habituales \(1\.500,00 €\)/)
    assert.match(s.interpretation, /El mes aún no ha terminado/)
  })
})
