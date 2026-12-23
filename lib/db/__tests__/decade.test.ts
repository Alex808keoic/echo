import 'fake-indexeddb/auto'
import { beforeEach, it } from 'node:test'
import assert from 'node:assert/strict'
import { clearAllData, exportBackup, parseBackup, restoreBackup } from '../backup'
import { getConfig, setDecadeSettings, setInitialBalance } from '../config'

const settings = { extraMonthlyCents: 5_000, stages: [{ id: 'a', kind: 'other' as const, label: 'Máster', from: '2030-09', incomeCents: 0, spendingCents: 60_000, upfrontCents: 200_000 }] }

beforeEach(clearAllData)

it('las etapas sobreviven a cambiar el saldo inicial y a la copia de seguridad', async () => {
  await setInitialBalance(1_000)
  await setDecadeSettings(settings)
  await setInitialBalance(2_000)
  assert.deepEqual((await getConfig())?.decade, settings)
  const text = JSON.stringify(await exportBackup())
  await clearAllData()
  await restoreBackup(parseBackup(text))
  assert.deepEqual((await getConfig())?.decade, settings)
  await setDecadeSettings(null)
  assert.equal((await getConfig())?.decade, undefined)
})

it('una copia con etapas no válidas se rechaza', async () => {
  await setInitialBalance(1_000)
  const copy = JSON.parse(JSON.stringify(await exportBackup()))
  copy.config.decade = { extraMonthlyCents: 'x' }
  assert.throws(() => parseBackup(JSON.stringify(copy)), /configuración no válida/)
})
