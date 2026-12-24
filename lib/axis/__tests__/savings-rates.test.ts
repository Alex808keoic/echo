/** Cuentas de ahorro al día (2026-12-24): las ofertas caducan solas y se avisa si el BCE mueve los tipos. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ALL_PRODUCTS, OFFERS_CHECKED, OFFERS_ECB_PCT, offerExpired, picksDateNote, picksForType, type PickContext } from '../guide/picks'
import type { ChoiceContext } from '../guide/choose'
import { letrasNote, rateChangeNote, savingsRatesFrom, type SavingsRates } from '../guide/savings-rates'
import { choiceAt } from '../plan/choice'
import type { ContextIndicator } from '../../market/types'

const none = { monthlyCents: 0, lumpCents: 0 }
const context = (asOf: string, rates?: SavingsRates): PickContext => ({ longHorizon: true, equityPct: null, choice: { minor: false, monthsToAdult: 0, equity: none, bonds: none, held: [], asOf, ...(rates ? { rates } : {}) } satisfies ChoiceContext })
const account = (c: PickContext) => {
  const p = picksForType('cuenta-deposito', c)
  assert.ok(p.kind === 'picks')
  return p.picks[0]
}
const names = (c: PickContext) => { const p = account(c); return [p.main, ...p.alternatives.map((a) => a.product)].map((x) => x.name) }

describe('ofertas con fecha de fin', () => {
  it('hoy se propone la de Trade Republic; cuando se acaba, deja de salir y siguen quedando tres', () => {
    assert.ok(names(context('2026-12-24')).some((n) => /Trade Republic/.test(n)))
    const later = names(context('2027-02-01'))
    assert.ok(!later.some((n) => /Trade Republic/.test(n)))
    assert.equal(new Set(later).size, 3)
    assert.ok(later.some((n) => /Letras/.test(n)))
  })

  it('el último día todavía vale', () => {
    const p = ALL_PRODUCTS.find((x) => x.offerUntil)!
    assert.equal(offerExpired(p, p.offerUntil), false)
    assert.equal(offerExpired(p, '2099-01-01'), true)
    assert.equal(offerExpired(p, undefined), false)
  })

  it('toda cuenta con oferta lleva su TAE, y es la misma que dice el texto', () => {
    for (const p of ALL_PRODUCTS.filter((x) => x.offer)) assert.ok(p.taePct !== undefined && p.offer!.startsWith(`${String(p.taePct).replace('.', ',')} % TAE`), p.name)
  })

  it('las cuentas llevan su propia fecha de comprobación', () => {
    const offers = ALL_PRODUCTS.filter((p) => p.offer)
    assert.equal(picksDateNote(OFFERS_CHECKED, offers).text, 'Datos comprobados el 24/12/2026.')
    assert.equal(picksDateNote('2027-03-01', offers).stale, true)
  })
})

describe('el BCE mueve los tipos', () => {
  it('avisa si han cambiado desde que se miraron, y calla si no o si no se sabe', () => {
    assert.match(rateChangeNote({ ecbPct: 3 }, 2.75)!, /ha subido los tipos .*del 2,75 % al 3 %/)
    assert.match(rateChangeNote({ ecbPct: 2.5 }, 2.75)!, /ha bajado/)
    assert.equal(rateChangeNote({ ecbPct: 2.75 }, 2.75), null)
    assert.equal(rateChangeNote({}, 2.75), null)
    assert.equal(rateChangeNote(undefined, 2.75), null)
  })

  it('el aviso llega al motivo de la cuenta elegida', () => {
    assert.match(account(context('2027-01-10', { ecbPct: OFFERS_ECB_PCT + 0.25 })).why, /ha subido los tipos/)
    assert.doesNotMatch(account(context('2027-01-10', { ecbPct: OFFERS_ECB_PCT })).why, /ha subido los tipos/)
  })

  it('dice cuál da más: la cuenta o las Letras', () => {
    assert.match(letrasNote({ letrasPct: 3.6 }, 3.25)!, /Letras del Tesoro a 1 año dan más: alrededor del 3,6 %/)
    assert.match(letrasNote({ letrasPct: 3.05 }, 3.25)!, /algo menos/)
    assert.equal(letrasNote({ letrasPct: 3.26 }, 3.25), null)
    assert.equal(letrasNote(undefined, 3.25), null)
  })
})

describe('de dónde salen los tipos', () => {
  const ind = (key: string, value: number, freshness: ContextIndicator['freshness'] = 'fresh') => ({ key, value, freshness }) as ContextIndicator
  it('solo datos vigentes del mercado', () => {
    assert.deepEqual(savingsRatesFrom({ keyIndicators: [ind('ecb-dfr', 2.75)], assetIndicators: [ind('es-letras-1y', 3.05)] }), { ecbPct: 2.75, letrasPct: 3.05 })
    assert.deepEqual(savingsRatesFrom({ keyIndicators: [ind('ecb-dfr', 2.75, 'stale')], assetIndicators: [ind('es-letras-1y', 3.05)] }), { letrasPct: 3.05 })
    assert.equal(savingsRatesFrom(null), undefined)
  })
  it('los tipos de hoy no sirven para una etapa de dentro de años', () => {
    assert.equal(choiceAt(context('2026-12-24', { ecbPct: 3 }).choice!, 24, []).rates, undefined)
  })
})
