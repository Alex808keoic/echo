/** ISIN, participaciones y la respuesta de «sin invertir»: se guardan, se borran y viajan en la copia (2026-12-24). */
import 'fake-indexeddb/auto'
import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { clearAllData, exportBackup, parseBackup, restoreBackup } from '../backup'
import { setInitialBalance } from '../config'
import { getPlanMonth, savePlannedMonth, setInvestAnswer, setPlanCheck } from '../plan-checks'
import { addPosition, listPositions, setPositionValues, updatePosition } from '../positions'

const BASE = { name: 'Vanguard Global Stock', investedCents: 10_000, valueCents: 10_000, date: '2026-12-01' }

describe('inversiones exactas en la base', () => {
  beforeEach(async () => {
    await clearAllData()
    await setInitialBalance(100_000)
  })
  it('guarda ISIN y participaciones, los conserva al cambiar el valor y los quita al borrarlos', async () => {
    const { id } = await addPosition({ ...BASE, isin: 'IE00B03HD191', units: 2.345678 })
    await setPositionValues([{ id, valueCents: 11_000 }])
    let [p] = await listPositions()
    assert.deepEqual([p.isin, p.units, p.valueCents], ['IE00B03HD191', 2.345678, 11_000])
    await updatePosition(id, { ...BASE, valueCents: 11_000 })
    ;[p] = await listPositions()
    assert.deepEqual([p.isin, p.units], [undefined, undefined])
  })
  it('van y vuelven en la copia', async () => {
    await addPosition({ ...BASE, isin: 'IE00B03HD191', units: 2.345678 })
    await savePlannedMonth('2026-12', { savingsCents: 100, investCents: 50, mix: [], items: 1 })
    await setInvestAnswer('2026-12', 'less')
    const copy = parseBackup(JSON.stringify(await exportBackup()))
    await clearAllData()
    await restoreBackup(copy)
    assert.equal((await listPositions())[0].units, 2.345678)
    assert.equal((await getPlanMonth('2026-12'))?.investAnswer, 'less')
  })
  it('la respuesta no borra lo marcado ni la foto del plan, y al revés', async () => {
    await setPlanCheck('2026-12', 'plan-gifts', true)
    await setInvestAnswer('2026-12', 'how')
    await setPlanCheck('2026-12', 'x', true)
    const m = await getPlanMonth('2026-12')
    assert.deepEqual([m?.done, m?.investAnswer], [['plan-gifts', 'x'], 'how'])
  })
  it('una copia con un ISIN o unas participaciones imposibles se rechaza entera', async () => {
    await addPosition(BASE)
    const raw = JSON.parse(JSON.stringify(await exportBackup()))
    for (const bad of [{ isin: 'IE00B03HD192' }, { units: -1 }, { units: '3' }]) assert.throws(() => parseBackup(JSON.stringify({ ...raw, positions: [{ ...raw.positions[0], ...bad }] })), /inversiones no válidas/)
  })
})
