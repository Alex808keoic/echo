/** Impuestos del ahorro y lo que queda limpio (plan/tax.ts, 2026-12-24). Escala: manual de la Renta 2025 de la AEAT. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { netOfTax, savingsTaxCents, whoPaysTax } from '../plan/tax'
import { projectInvestment } from '../plan/projection'

describe('impuesto de lo ganado', () => {
  it('va por tramos', () => {
    assert.equal(savingsTaxCents(0), 0)
    assert.equal(savingsTaxCents(100_00), 19_00)
    assert.equal(savingsTaxCents(6_000_00), 1_140_00)
    // Cuotas íntegras del manual: 50.000 € → 10.380 €; 200.000 € → 44.880 €; 300.000 € → 71.880 €.
    assert.equal(savingsTaxCents(50_000_00), 10_380_00)
    assert.equal(savingsTaxCents(200_000_00), 44_880_00)
    assert.equal(savingsTaxCents(300_000_00), 71_880_00)
    assert.equal(savingsTaxCents(300_100_00), 71_910_00)
  })
  it('solo por lo ganado: con pérdidas no se paga', () => {
    assert.deepEqual(netOfTax(1_100_00, 1_000_00), { taxCents: 19_00, netCents: 1_081_00 })
    assert.deepEqual(netOfTax(900_00, 1_000_00), { taxCents: 0, netCents: 900_00 })
  })
})

describe('quién paga', () => {
  it('a un adulto no hay nada especial que decirle', () => assert.equal(whoPaysTax({ adult: true }), null))
  it('a un menor, según a nombre de quién esté la cuenta', () => {
    assert.match(whoPaysTax({ adult: false, investAccount: 'parents' })!, /los pagan ellos/)
    assert.match(whoPaysTax({ adult: false, investAccount: 'own' })!, /5\.550,00 €.*1\.800,00 €/)
    assert.match(whoPaysTax({ adult: false })!, /Tu perfil/)
  })
})

describe('proyección limpia', () => {
  const p = projectInvestment({ lumpCents: 1_000_00, monthlyCents: 50_00, years: 10, weights: { 'global-equity': 100, bonds: 0, risky: 0 }, inflation: { pct: 2, source: 'assumption' } as never })
  it('queda entre lo que pones y el escenario normal sin impuestos', () => {
    assert.ok(p.contributedCents < p.netCents && p.netCents < p.midCents)
    assert.ok(p.taxCents > 0)
  })
})
