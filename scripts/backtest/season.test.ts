/** La prueba con el pasado sabe distinguir una regla buena de una que no aporta (sin red). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { bondReturn, passes, run, summarize, type Month } from './season'
import { seasonTilt } from './tilt'

const months: Month[] = Array.from({ length: 400 }, (_, i) => ({ date: `m${i}`, price: 100 * 1.005 ** i * (1 + 0.25 * Math.sin(i / 9)), dividendYield: 0.02, longRate: 3, inflationPct: 2, cape: null }))

describe('prueba con el pasado', () => {
  it('sin ajuste no hay diferencia; quien adivina el futuro pasa; quien va al revés, no', () => {
    assert.ok(Math.abs(summarize(run(months, months.map(() => 0))).medianPct) < 1e-9)
    // Lo comprado en un mes vale por lo que suba hasta el final: comprar abajo es acertar.
    const oracle = months.map((_, i) => (Math.sin(i / 9) < 0 ? 10 : -10))
    assert.ok(passes(summarize(run(months, oracle))))
    assert.ok(!passes(summarize(run(months, oracle.map((t) => -t)))))
  })
  it('un bono pierde si sube el tipo, y la regla nunca pasa de 10 puntos', () => {
    assert.ok(Math.abs(bondReturn(3, 3) - 0.0025) < 1e-3 && bondReturn(3, 4) < -0.07)
    assert.equal(seasonTilt({ trendPct: -5, capePercentile: 95, inflationPct: 5, longRateChange12m: 2 }), -10)
  })
})
