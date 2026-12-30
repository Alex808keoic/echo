/** Lo que puedes gastar este mes y los gastos que vienen (plan/upcoming.ts, 2026-12-24). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { detectCalc, runCalc, type CalcDeps } from '../chat/calc'
import { isChatToolResults } from '../chat/tools'
import { freeCents, roomText, spendingRoom, upcomingAdvice, upcomingExpenses } from '../plan/upcoming'
import type { Movement, RecurringMovement } from '../../types'
import { config, gasto, ingreso, movement, snapshot } from './fixtures'

const ASOF = '2026-11-20'
const plan = (spendingCents = 20_000, forecast?: true) => ({ monthly: { savingsCents: 5_000, spendingCents, months: 3, ...(forecast ? { forecast } : {}) } })
const fixed = (over: Partial<RecurringMovement>): RecurringMovement => ({ id: 'r1', name: 'Seguro del móvil', type: 'gasto', amountCents: 6_000, category: 'Otros', frequency: 'yearly', startDate: '2026-01-10', doneThrough: '2026-01-10', createdAt: 1, updatedAt: 1, ...over })
/** Un año de gastos de 200 € al mes, con diciembre a `december`. */
const year = (december: number, category: Movement['category'] = 'Ropa'): Movement[] =>
  ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].flatMap((m) => [
    ingreso(`${m}-01`, 25_000),
    gasto(`${m}-10`, 20_000),
    ...(m === '2025-12' && december > 20_000 ? [gasto(`${m}-20`, december - 20_000, category)] : []),
  ])

describe('lo que puedes gastar este mes', () => {
  it('descuenta lo gastado y los fijos que faltan; lo puntual y lo adelantado no cuentan', () => {
    const movements = [
      gasto('2026-11-05', 8_000),
      movement({ type: 'gasto', date: '2026-11-06', amountCents: 9_000, category: 'Ropa', puntual: true }),
      movement({ type: 'gasto', date: '2026-11-07', amountCents: 3_000, category: 'Restaurantes', porDevolver: { cents: 2_000 } }),
      gasto('2026-10-30', 5_000),
    ]
    const spotify = fixed({ id: 'r2', name: 'Spotify', amountCents: 1_100, frequency: 'monthly', startDate: '2026-10-28', doneThrough: '2026-10-28' })
    const r = spendingRoom({ movements, recurring: [spotify], asOf: ASOF, plan: plan() })!
    assert.deepEqual(r, { usualCents: 20_000, spentCents: 9_000, dueCents: 1_100, leftCents: 9_900, daysLeft: 11 })
    assert.match(roomText(r), /Puedes gastar 99,00 € más.*63,00 € a la semana.*11,00 € de fijos/)
  })
  it('de un fijo semanal cuenta cada semana que falta del mes', () => {
    const bus = fixed({ id: 'r3', name: 'Bono bus', amountCents: 500, frequency: 'weekly', startDate: '2026-11-02', doneThrough: '2026-11-16' })
    const r = spendingRoom({ movements: [gasto('2026-11-05', 8_000)], recurring: [bus], asOf: ASOF, plan: plan() })!
    assert.equal(r.dueCents, 1_000, 'los días 23 y 30')
  })
  it('si ya te has pasado, lo dice', () => assert.match(roomText(spendingRoom({ movements: [gasto('2026-11-05', 25_000)], asOf: ASOF, plan: plan() })!), /sale de tu ahorro/))
  it('sin un gasto normal conocido, nada', () => {
    assert.equal(spendingRoom({ movements: [], asOf: ASOF, plan: { monthly: null } }), null)
    assert.equal(spendingRoom({ movements: [], asOf: ASOF, plan: plan(20_000, true) }), null)
  })
})

describe('lo que viene', () => {
  it('un fijo anual sale con su mes y su importe', () => {
    const u = upcomingExpenses({ movements: year(20_000), recurring: [fixed({})], asOf: ASOF })!
    assert.deepEqual(u.items.map((i) => [i.kind, i.month, i.cents]), [['fixed', '2027-01', 6_000]])
    assert.equal(u.perMonthCents, 3_000)
  })
  it('un diciembre caro el año pasado: cuánto más y en qué', () => {
    const u = upcomingExpenses({ movements: year(32_000), asOf: ASOF })!
    assert.deepEqual(u.items.map((i) => [i.kind, i.month, i.cents]), [['season', '2026-12', 12_000]])
    assert.match(u.items[0].text, /diciembre.*120,00 €.*Ropa.*el año pasado/)
  })
  it('una diferencia pequeña no es una época', () => assert.equal(upcomingExpenses({ movements: year(23_000), asOf: ASOF }), null))
  it('los regalos no se cuentan dos veces si el plan ya pide apartarlos', () => {
    assert.ok(upcomingExpenses({ movements: year(32_000, 'Regalos'), asOf: ASOF }))
    assert.equal(upcomingExpenses({ movements: year(32_000, 'Regalos'), asOf: ASOF, giftsCovered: true }), null)
  })
  it('sin datos del año pasado avisa de la época, sin inventar cifra', () => {
    const u = upcomingExpenses({ movements: [gasto('2026-09-10', 20_000), gasto('2026-10-10', 20_000)], asOf: ASOF })!
    assert.equal(u.items.length, 0)
    assert.match(u.hint!, /Navidad/)
    assert.doesNotMatch(u.hint!, /\d/)
  })
  it('el consejo depende de lo que tienes libre', () => {
    const u = upcomingExpenses({ movements: year(32_000), asOf: ASOF })!
    assert.match(upcomingAdvice(u, 12_000)!, /los tienes libres/)
    assert.match(upcomingAdvice(u, 11_999)!, /apartas unos 120,00 € al mes/)
  })
  it('libre = lo que no es colchón ni objetivos', () => {
    assert.equal(freeCents({ cushion: { targetCents: 300 } as never }, { liquidCents: 1_000, reservedForObjectivesCents: 500 }), 500)
    assert.equal(freeCents({ cushion: null }, { liquidCents: 100, reservedForObjectivesCents: 500 }), 0)
  })
})

describe('en el chat', () => {
  const deps: CalcDeps = { snapshot: snapshot({ config: config(100_000), movements: [...year(32_000), gasto('2026-11-05', 8_000)], recurring: [fixed({})] }), asOf: ASOF, inflation: { pct: 2, source: 'assumption' } as never, equityReturn: null }
  it('las preguntas claras se calculan sin preguntar a la IA', () => {
    for (const q of ['cuanto puedo gastar este mes?', 'cuanto me queda para gastar', 'que gastos me vienen?', 'llego a fin de mes?', 'cuáles son mis próximos gastos']) assert.deepEqual(detectCalc(q), [{ herramienta: 'lo_que_viene' }], q)
    for (const q of ['cuanto e gastado este mes', 'que gastos tuve', 'cuánto gasté en ropa']) assert.deepEqual(detectCalc(q), [], q)
  })
  it('da el margen del mes y lo que viene', () => {
    const r = runCalc({ herramienta: 'lo_que_viene' }, deps)
    assert.ok(isChatToolResults([r]))
    assert.match(String(r.resultado.este_mes), /Puedes gastar 120,00 € más/)
    assert.equal((r.resultado.lo_que_viene as string[]).length, 2)
  })
  it('una compra avisa de lo que viene', () => assert.match(String(runCalc({ herramienta: 'simular', caso: 'compra', importe: 50 }, deps).resultado.ojo_con_lo_que_viene), /180,00 €/))
})
