/** Elegir el producto exacto comparando con tus datos (guide/choose.ts, 2026-12-23). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ChoiceContext } from '../guide/choose'
import { fullWhy, mixPicks, pickProducts, picksForType, sleevePick } from '../guide/picks'
import { choiceAt } from '../plan/choice'
import type { MixPart } from '../plan/mix'

const ctx = (over: Partial<ChoiceContext> = {}): ChoiceContext => ({
  minor: false, monthsToAdult: 0, equity: { monthlyCents: 900, lumpCents: 85_000 }, bonds: { monthlyCents: 0, lumpCents: 0 }, held: [], asOf: '2026-12-23', ...over,
})
const world = (over: Partial<ChoiceContext> = {}) => sleevePick('global-equity', true, ctx(over))

describe('elegir comparando', () => {
  it('sin respuestas: el fondo mundial de siempre, dónde comprarlo y qué falta por saber', () => {
    const p = world()
    assert.equal(p.main.isin, 'IE00BYX5NX33')
    assert.match(p.fit!.where, /^Lo compraría en MyInvestor/)
    assert.equal(p.fit!.missing.length, 3)
    assert.equal(world({ platform: 'myinvestor', worldScope: 'any', ethical: false }).fit!.missing.length, 0)
  })

  it('un bróker solo con ETF: nunca un fondo, y cuenta cada compra', () => {
    const p = world({ platform: 'broker' })
    assert.equal(p.main.kind, 'ETF')
    assert.ok(p.fit!.compared.every((c) => c.product.kind === 'ETF'))
    const dearer = p.fit!.compared[0].cost.pct
    assert.ok(dearer > p.main.feePct!, 'con 9 € al mes, 1 € por compra pesa')
    assert.ok(world({ platform: 'broker', equity: { monthlyCents: 100_000, lumpCents: 0 } }).fit!.compared[0].cost.pct < dearer)
  })

  it('coste: 100 € al mes al 0,12 % durante 10 años son 72,60 €', () => {
    const p = world({ platform: 'myinvestor', equity: { monthlyCents: 10_000, lumpCents: 0 } })
    assert.equal(p.fit!.compared[0].cost.totalCents, 7_260)
    assert.match(p.fit!.reasons[0], /unos 73 € en 10 años/)
    assert.match(p.fit!.basis, /100 € al mes/)
  })

  it('con emergentes: dos fondos en MyInvestor, un ETF en Trade Republic', () => {
    const two = world({ platform: 'myinvestor', worldScope: 'whole' })
    assert.equal(two.companion?.product.isin, 'IE00BYX5M476')
    assert.ok(pickProducts(two).includes(two.companion!.product))
    const one = world({ platform: 'trade-republic', worldScope: 'whole' })
    assert.equal(one.companion, undefined)
    assert.equal(one.main.kind, 'ETF')
  })

  it('solo desarrollados o con criterios éticos: se respeta', () => {
    assert.match(fullWhy(world({ worldScope: 'developed' })), /no lleva emergentes/)
    for (const platform of ['myinvestor', 'trade-republic', 'bank', 'broker', 'undecided'] as const) {
      const p = world({ platform, ethical: true })
      assert.ok(['IE00BNG8L278', 'IE00BYX2JD69'].includes(p.main.isin!), platform)
    }
    assert.match(world({ platform: 'bank', ethical: true }).fit!.where, /No me consta/)
  })

  it('cuenta infantil: la devolución de comisión solo cuenta en Trade Republic, a tu nombre y hasta los 18', () => {
    const fee = (over: Partial<ChoiceContext>) => world({ platform: 'trade-republic', worldScope: 'whole', minor: true, monthsToAdult: 30, ...over }).fit!.compared.find((c) => c.product.isin === 'IE00BK5BQT80')!.cost.totalCents
    assert.ok(fee({ account: 'own' }) < fee({ account: 'parents' }))
    assert.equal(fee({ account: 'own', monthsToAdult: 120 }), 0)
    assert.equal(choiceAt(ctx({ minor: true, account: 'own', monthsToAdult: 30 }), 40, []).minor, false)
  })

  it('si ya tienes uno parecido y barato, sigue con él; si es caro para ti, no lo vendas', () => {
    const held = [{ name: 'Vanguard Global Stock Index Fund EUR Acc', valueCents: 50_000 }]
    const same = world({ platform: 'myinvestor', held })
    assert.equal(same.main.isin, 'IE00B03HD191')
    assert.match(fullWhy(same), /Ya lo tienes/)
    const other = world({ platform: 'myinvestor', held: [{ name: 'Vanguard FTSE All-World UCITS ETF Acc', valueCents: 50_000 }] })
    assert.equal(other.main.kind, 'Fondo')
    assert.match(fullWhy(other), /no hace falta venderlo/)
  })

  it('avisa si ya estás cargado en EE. UU. o tecnología', () => {
    assert.match(fullWhy(world({ held: [{ name: 'Nasdaq 100', valueCents: 30_000 }, { name: 'Oro', valueCents: 70_000 }] })), /El 30 % de lo que ya tienes/)
    assert.doesNotMatch(fullWhy(world({ held: [{ name: 'Oro', valueCents: 70_000 }] })), /EE\. UU\. o a tecnología/)
  })

  it('bonos: fondo en MyInvestor, ETF en Trade Republic; a corto plazo, cortos', () => {
    assert.equal(sleevePick('bonds', true, ctx({ platform: 'myinvestor' })).main.kind, 'Fondo')
    assert.equal(sleevePick('bonds', true, ctx({ platform: 'trade-republic' })).main.kind, 'ETF')
    assert.match(sleevePick('bonds', false, ctx({ platform: 'trade-republic' })).main.name, /1-3|Short/)
  })

  it('todas las combinaciones: tres productos distintos, costes finitos y la guía no se sale del tipo', () => {
    for (const platform of [undefined, 'myinvestor', 'trade-republic', 'bank', 'broker', 'undecided'] as const)
      for (const worldScope of [undefined, 'whole', 'developed', 'any'] as const)
        for (const ethical of [undefined, true, false])
          for (const equity of [{ monthlyCents: 0, lumpCents: 0 }, { monthlyCents: 100, lumpCents: 0 }, { monthlyCents: 0, lumpCents: 5_000_000 }]) {
            const choice = ctx({ equity, ...(platform ? { platform } : {}), ...(worldScope ? { worldScope } : {}), ...(ethical !== undefined ? { ethical } : {}) })
            for (const long of [true, false])
              for (const p of [sleevePick('global-equity', long, choice), sleevePick('bonds', long, choice)]) {
                assert.equal(new Set([p.main, ...p.alternatives.map((a) => a.product)]).size, 3)
                assert.ok(p.fit!.compared.every((c) => Number.isFinite(c.cost.pct) && c.cost.totalCents >= 0))
              }
            for (const [id, kind] of [['fondo-indexado', 'Fondo'], ['etf', 'ETF'], ['fondo-renta-fija', 'Fondo']] as const) {
              const t = picksForType(id, { longHorizon: true, equityPct: 100, choice })
              assert.ok(t.kind === 'picks' && t.picks[0].main.kind === kind, id)
            }
          }
  })

  it('las condiciones de las plataformas caducan', () => {
    assert.equal(world().fit!.stale, false)
    assert.equal(world({ asOf: '2027-06-01' }).fit!.stale, true)
  })

  it('mixPicks usa tus datos', () => {
    const mix = [{ key: 'global-equity', label: '', pct: 100, cents: 20_000 }] as MixPart[]
    assert.equal(mixPicks(mix, true, undefined, ctx({ platform: 'broker' }))[0].pick.main.kind, 'ETF')
  })
})
