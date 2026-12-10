/** Auditoría B4: la foto del plan no se guarda antes de la primera sincronización de un dispositivo con sesión. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { canSavePlanSnapshot } from '../plan-checks'

describe('canSavePlanSnapshot', () => {
  const base = { account: 'signedIn' as const, cloudEnabled: true, lastSyncAt: 1, restoring: false }
  it('dispositivo nuevo con sesión: espera a la primera sincronización', () => {
    assert.equal(canSavePlanSnapshot({ ...base, lastSyncAt: null }), false)
    assert.equal(canSavePlanSnapshot({ ...base, restoring: true }), false)
    assert.equal(canSavePlanSnapshot({ ...base, account: 'checking' }), false)
  })
  it('ya sincronizado, sin sesión o con la copia apagada: se guarda', () => {
    assert.equal(canSavePlanSnapshot(base), true)
    assert.equal(canSavePlanSnapshot({ ...base, account: 'signedOut', lastSyncAt: null }), true)
    assert.equal(canSavePlanSnapshot({ ...base, cloudEnabled: false, lastSyncAt: null }), true)
  })
})
