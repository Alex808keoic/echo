/** ISIN, participaciones y fondos que se pisan (2026-12-24). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cleanIsin, decimalText, isIsin, parseDecimal, priceOf, valueOfUnits } from '../../finance/units'
import { exposureOf, findOverlaps, relationOf } from '../guide/exposure'
import { ALL_PRODUCTS, productByIsin, productByName } from '../guide/picks'

describe('ISIN', () => {
  it('todos los del catálogo pasan el dígito de control', () => {
    for (const p of ALL_PRODUCTS) if (p.isin) assert.ok(isIsin(p.isin), `${p.name}: ${p.isin}`)
  })
  it('uno mal copiado, no', () => {
    assert.ok(isIsin('IE00B03HD191'))
    for (const bad of ['IE00B03HD192', 'IE00B03HD19', 'IE00B30HD191', '', 'hola']) assert.equal(isIsin(bad), false, bad)
    assert.equal(cleanIsin(' ie00 b03h d191 '), 'IE00B03HD191')
  })
  it('encuentra el producto por ISIN y por nombre', () => {
    assert.equal(productByIsin('IE00B03HD191')?.feePct, 0.18)
    assert.equal(productByName(' vanguard global stock index fund eur acc ')?.isin, 'IE00B03HD191')
    assert.equal(productByIsin('XX'), undefined)
  })
})

describe('participaciones y precio', () => {
  it('lee los números como se escriben en España', () => {
    assert.equal(parseDecimal('12,345678'), 12.345678)
    assert.equal(parseDecimal('1.250,5 €'), 1250.5)
    assert.equal(parseDecimal('34.56'), 34.56)
    assert.equal(parseDecimal('7'), 7)
  })
  it('ante la duda, pregunta', () => {
    for (const bad of ['1.250', '1,2,3', '12,1234567', '-3', '0', 'abc', '']) assert.equal(parseDecimal(bad), null, bad)
    assert.equal(parseDecimal('0', true), 0)
  })
  it('valor = participaciones × precio, en céntimos', () => {
    assert.equal(valueOfUnits(12.3456, 34.5678), 42_676)
    assert.equal(valueOfUnits(1e9, 1e9), null)
    assert.equal(decimalText(priceOf(42_676, 12.3456)), '34,567781')
  })
})

describe('qué lleva cada fondo', () => {
  it('reconoce los índices amplios del catálogo', () => {
    const of = (isin: string) => exposureOf('', isin)
    assert.equal(of('IE00BYX5NX33'), 'world-dev')
    assert.equal(of('IE00B03HD191'), 'world-dev')
    assert.equal(of('IE00BK5BQT80'), 'world-all')
    assert.equal(of('IE00B5BMR087'), 'us-500')
    assert.equal(of('LU0274211480'), 'dax')
  })
  it('un sector, un filtro o un nombre cualquiera no se compara', () => {
    for (const name of ['iShares S&P 500 Information Technology', 'iShares MSCI World SRI UCITS ETF Acc', 'Mi fondo', 'Acciones de Inditex']) assert.equal(exposureOf(name), null, name)
  })
  it('sabe cuál va dentro de cuál', () => {
    assert.equal(relationOf('world-dev', 'us-500'), 'first-contains')
    assert.equal(relationOf('us-500', 'world-all'), 'second-contains')
    assert.equal(relationOf('world-dev', 'emerging'), null)
    assert.equal(relationOf(null, 'us-500'), null)
  })
})

describe('inversiones que se pisan', () => {
  const p = (name: string, valueCents: number, isin?: string) => ({ name, valueCents, ...(isin ? { isin } : {}) })
  it('dos fondos mundiales: hacen lo mismo', () => {
    const [o, ...rest] = findOverlaps([p('Vanguard Global Stock', 100), p('Fidelity MSCI World', 200)])
    assert.equal(rest.length, 0)
    assert.deepEqual([o.kind, o.wide, o.narrow], ['same', 'Fidelity MSCI World', 'Vanguard Global Stock'])
  })
  it('mundo y S&P 500: uno va dentro del otro', () => {
    const [o] = findOverlaps([p('S&P 500', 900), p('MSCI World', 100)])
    assert.deepEqual([o.kind, o.wide, o.narrow], ['inside', 'MSCI World', 'S&P 500'])
    assert.doesNotMatch(o.text, /\.\./)
  })
  it('dos compras del mismo, lo ya vendido o cosas distintas no avisan', () => {
    assert.deepEqual(findOverlaps([p('MSCI World', 100), p('MSCI World', 200)]), [])
    assert.deepEqual(findOverlaps([p('Mi fondo', 100, 'IE00B03HD191'), p('Vanguard Global', 200, 'IE00B03HD191')]), [])
    assert.deepEqual(findOverlaps([p('MSCI World', 100), p('S&P 500', 0)]), [])
    assert.deepEqual(findOverlaps([p('MSCI World', 100), p('Emergentes', 50)]), [])
  })
})
