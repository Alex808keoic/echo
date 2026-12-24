/** Fuentes de la economía (sin red), con la forma real de las respuestas del 24-12-2026. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CAPE_URL, ecbStress, eurostatEconomy, shillerValuation } from '../sources/economy'
import { runLightCheck } from '../light'
import { detectEvents } from '../material'
import { memoryStore } from '../store'
import type { CollectedMaterial } from '../sources'
import type { SourceContext } from '../sources/shared'
import { research } from '../../../lib/market/__tests__/fixtures'

const ctx = (body: (url: string) => string | null, now = '2026-12-24T07:30:00Z'): SourceContext => ({
  fetch: (async (u: unknown) => { const b = body(String(u)); return b === null ? new Response('', { status: 503 }) : new Response(b) }) as typeof fetch,
  now: new Date(now), env: {}, timeoutMs: 1_000,
})
const stat = (points: Array<[string, number | null]>) => JSON.stringify({ value: Object.fromEntries(points.flatMap(([, v], i) => (v === null ? [] : [[i, v]]))), dimension: { time: { category: { index: Object.fromEntries(points.map(([d], i) => [d, i])) } } } })

describe('paro y PIB', () => {
  it('paro frente a hace un año, sin contar el mes aún vacío; PIB frente al trimestre anterior', async () => {
    const r = await eurostatEconomy(ctx((u) => (u.includes('une_rt_m') ? stat([['2025-10', 6.3], ['2026-09', 6.5], ['2026-10', 6.6], ['2026-11', null]]) : stat([['2026-Q2', 0.7], ['2026-Q3', 0.4]]))))
    const by = Object.fromEntries(r.indicators.map((i) => [i.key, i]))
    assert.deepEqual([by['ea-unemp'].value, by['ea-unemp'].asOf, by['ea-unemp'].changePct], [6.6, '2026-10', 0.3])
    assert.deepEqual([by['ea-gdp'].value, by['ea-gdp'].changePct], [0.4, -0.3])
  })
  it('una serie congelada falla en vez de publicarse', async () => {
    await assert.rejects(eurostatEconomy(ctx(() => stat([['2024-10', 6.3]]))))
    await assert.rejects(ecbStress(ctx(() => null)))
  })
})

describe('precio de la bolsa', () => {
  const csv = (last: string) => ['Date,SP500,Dividend,Earnings,Consumer Price Index,Long Interest Rate,Real Price,Real Dividend,Real Earnings,PE10', ...Array.from({ length: 600 }, (_, i) => `1980-01-01,${100 + i},,,,,,,,${10 + i / 60}`), last].join('\n')
  it('CAPE, su lugar en 50 años y la caída desde máximos', async () => {
    const r = await shillerValuation(ctx((u) => (u === CAPE_URL ? csv('2026-12-01,559.2,,,,,,,,38.33') : null)))
    assert.deepEqual(r.indicators.map((i) => [i.key, i.value]), [['us-cape', 38.3], ['us-cape-pctl', 100], ['us-drawdown', -20]])
  })
  it('sin datos del mes, falla', async () => {
    await assert.rejects(shillerValuation(ctx(() => csv('2026-06-01,559.2,,,,,,,,38.33'))))
  })
})

describe('comprobación ligera', () => {
  const material = (source: string): CollectedMaterial => ({ retrievedAt: '2026-09-15T07:30:00.000Z', indicators: research().indicators, headlines: [{ title: 'Tariff crisis', link: '', publishedAt: '2026-09-15T06:00:00.000Z', source }], sources: [], failed: [], skipped: [] })
  it('la prensa no dispara investigaciones extra; lo oficial, sí', () => {
    const headline = (s: string) => detectEvents(material(s), research(), '2026-09-14T00:00:00.000Z').filter((e) => e.kind === 'headline').length
    assert.deepEqual([headline('BBC · mundo'), headline('Fed · prensa')], [0, 1])
  })
  it('apunta la época una vez al mes', async () => {
    const store = memoryStore({ latest: research() })
    const deps = { store, collect: async () => material('BBC · mundo') }
    await runLightCheck({ ...deps, now: new Date('2026-09-15T07:30:00Z') })
    await runLightCheck({ ...deps, now: new Date('2026-09-16T07:30:00Z') })
    const log = await store.readSeasons!()
    assert.deepEqual(log.map((e) => [e.date, e.season]), [['2026-09-15', 'calm']])
  })
})
