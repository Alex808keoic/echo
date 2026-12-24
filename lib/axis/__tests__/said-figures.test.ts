/** El filtro del chat entiende los importes coloquiales y no tira respuestas buenas (fase 6, 2026-12-24). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { findCertainty } from '../../text/certainty'
import { buildFinancialContext } from '../context'
import { buildChatGuard, validateChatReply } from '../chat/semantic'
import { dottedThousands } from '../ai/server/analyze'
import { readable } from '../chat/readable'
import { withEuros } from '../chat/said-figures'
import type { AxisMemory } from '../types'
import { config, movement, objective, snapshot } from './fixtures'

const FACTS = { horizon: 'long', riskAttitude: 'balanced', adult: true, work: 'employee', dependents: false, investingExperience: 'none', lossCapacity: 'high' }
const memory = { profileFacts: Object.entries(FACTS).map(([kind, value], n) => ({ id: `f${n}`, updatedAt: n + 1, fact: { kind, value } })) } as unknown as AxisMemory
const movements = ['2026-09', '2026-10', '2026-11', '2026-12'].flatMap((m) => [movement({ type: 'ingreso', date: `${m}-01`, amountCents: 145_000, category: 'Paga' }), movement({ type: 'gasto', date: `${m}-03`, amountCents: 80_000, category: 'Vivienda' }), movement({ type: 'gasto', date: `${m}-15`, amountCents: 21_000, category: 'Restaurantes' })])
const context = buildFinancialContext(snapshot({ config: config(300_000), movements, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 300_000, priority: 1 }), objective({ name: 'Viaje a Japón', targetCents: 600_000, targetDate: '2027-09-01', priority: 2 })] }), '2026-12-24')
const verdict = (message: string, text: string) => {
  const guard = buildChatGuard({ context, market: null, memory, conversation: { summary: null, recent: [] }, message } as never)
  return { guard, v: validateChatReply({ text } as never, guard) }
}
const plain = (s: string) => s.replace(/\u00a0/g, ' ')

describe('importes como se habla', () => {
  it('los reescribe en euros y deja en paz lo que no son importes', () => {
    for (const [a, b] of [['una bici de 600 pavos', 'una bici de 600,00 €'], ['tengo 2 mil parados', 'tengo 2.000,00 € parados'], ['quiero meter 500', 'quiero meter 500,00 €'], ['meto 1.500?', 'meto 1.500,00 €?'], ['1,5k', '1.500,00 €']])
      assert.equal(plain(withEuros(a)), b)
    for (const same of ['tengo 15 años', 'en 2029', 'en 18 meses', 'el 24 de diciembre', 'un 50 %', '3 fondos', '600 €', '2026-12-24', 'IBEX en 15.234,5', 'me quedan 5']) assert.equal(withEuros(same), same)
  })
  it('puede repetir lo que dijo el usuario, pero no otra cifra', () => {
    assert.ok(verdict('puedo pillarme una bici de 600 pavos', 'Una bici de 600,00 € retrasa tu viaje.').v.ok)
    assert.ok(verdict('quiero meter 500', '¿Los 500 € son para invertir o para tu viaje?').v.ok)
    assert.ok(!verdict('quiero meter 500', 'Mejor mete 740,00 €.').v.ok)
  })
  it('la mitad de un gasto, solo si pregunta por la mitad', () => {
    const t = 'Restaurantes se quedaría en 105,00 €.'
    assert.ok(verdict('y si lo bajo a la mitad?', t).v.ok)
    assert.ok(!verdict('¿cómo voy?', t).v.ok)
  })
})

describe('lo que faltaría', () => {
  it('resta lo que dice el usuario a lo que falta de un objetivo, y nada más', () => {
    const left = context.objectives.find((o) => o.remainingCents > 50_000)!.remainingCents
    const euros = (c: number) => plain(withEuros(String(Math.round(c / 100))))
    assert.ok(verdict('quiero meter 500', `Te faltarían ${euros(left - 50_000)}.`).v.ok)
    assert.ok(!verdict('quiero meter 500', `Te faltarían ${euros(left - 40_000)}.`).v.ok)
  })
})

describe('explicar el plan y aconsejar no es aportar a mano ni prometer', () => {
  it('el reparto del plan se puede contar con sus importes; otro importe u otro objetivo, no', () => {
    const { guard } = verdict('mejor ahorrar o invertir', '')
    const amount = guard.plan.steps.flatMap((s) => /([\d.]+,\d\d €) al mes.*objetivos/.exec(plain(s.title))?.[1] ?? [])[0]
    assert.ok(amount, guard.plan.steps.map((s) => s.title).join(' | '))
    const advice = (t: string) => { const v = validateChatReply({ text: t } as never, guard); return v.ok ? [] : v.violations.filter((x) => x.detail.startsWith('aportación manual')) }
    assert.equal(advice(`Yo seguiría el plan: destina ${amount} al mes a tus objetivos cercanos.`).length, 0)
    assert.equal(advice('Destina 77,00 € al mes a tus objetivos cercanos.').length, 1)
    assert.equal(advice(`Destina ${amount} a tu objetivo Viaje a Japón.`).length, 1)
  })
  it('«me aseguraría de» es un consejo; «te aseguro que» sigue vetado', () => {
    for (const ok of ['Yo me aseguraría de tener el colchón completo.', 'Primero aseguraría tu colchón.', 'Es lo mejor para asegurar tu fondo de emergencia.']) assert.equal(findCertainty(ok), null, ok)
    for (const bad of ['Te aseguro que sube.', 'Esto asegura tu dinero.', 'Te aseguraría que vas a ganar.', 'Con esto aseguro tus 100 €.', 'Me aseguraría una ganancia.', 'Sirve para asegurar una rentabilidad.', 'Para asegurar que ganas dinero.']) assert.ok(findCertainty(bad), bad)
  })
})

describe('la IA recibe y escribe los importes en euros', () => {
  it('sin céntimos ni decimales largos que convertir', () => {
    assert.equal(plain(JSON.stringify(readable({ liquidCents: 213_000, savingsRatePct: 25.86, monthsLeft: 8.2457, items: [{ label: 'Ocio', cents: 900, pct: 4.2 }] }))), '{"liquid":"2.130,00 €","savingsRatePct":"26%","monthsLeft":8.2,"items":[{"label":"Ocio","amount":"9,00 €","pct":"4%"}]}')
  })
  it('un espacio de miles se lee entero, no como otra cifra', () => {
    assert.equal(dottedThousands('Tienes 2 130,00 € y 3 gastos de 200 €'), 'Tienes 2.130,00 € y 3 gastos de 200 €')
  })
  it('«ese fondo» es el de emergencia si hablas de ahorrar, no si hablas de invertir', () => {
    const say = (t: string) => { const v = verdict('mejor ahorrar o invertir', t).v; return v.ok ? '' : v.violations.map((x) => x.detail).join() }
    assert.doesNotMatch(say('Lo ideal es seguir destinando tu ahorro mensual a ese fondo.'), /externo/)
    assert.match(say('Te recomiendo invertir 500 € en ese fondo.'), /externo/)
  })
})
