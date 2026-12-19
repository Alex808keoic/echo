import { test } from 'node:test'
import assert from 'node:assert/strict'
import { combineChecks, decide, httpStatusOf, isAllowlisted, offlineAllowed, OFFLINE_GRACE_MS, parseAllowedEmails, passAge, PASS_GRACE_MS, productsFor } from './rules'
import { readCookie, seal, unseal } from './signed'
import { safeReturnOrigin } from './return-origin'

test('la lista blanca ignora mayúsculas, espacios y separadores', () => {
  const allowed = parseAllowedEmails(' Alex@Gmail.com, papa@x.es;otro ')
  assert.ok(isAllowlisted('alex@gmail.com', allowed))
  assert.ok(isAllowlisted('PAPA@x.es', allowed))
  assert.equal(isAllowlisted('otro', allowed), false)
  assert.equal(isAllowlisted(null, allowed), false)
  assert.equal(parseAllowedEmails(undefined).size, 0)
})

test('productos: el de la app y el Pack; AXIS solo el Pack', () => {
  assert.deepEqual(productsFor('prod_a', 'prod_pack'), ['prod_a', 'prod_pack'])
  assert.deepEqual(productsFor(undefined, 'prod_pack'), ['prod_pack'])
  assert.deepEqual(productsFor(' ', ''), [])
})

test('con varios productos basta uno; un fallo sin ningún sí es «no se sabe»', () => {
  assert.equal(combineChecks([false, true]), true)
  assert.equal(combineChecks(['error', true]), true)
  assert.equal(combineChecks([false, 'error']), 'error')
  assert.equal(combineChecks([false, false]), false)
})

test('decide: lista blanca, sin vincular, con y sin suscripción', () => {
  assert.deepEqual(decide({ allowlisted: true, link: null, whop: null, passAgeMs: null }), { status: 'ok', reason: 'allowlist' })
  assert.deepEqual(decide({ allowlisted: false, link: null, whop: null, passAgeMs: null }), { status: 'not-linked' })
  assert.deepEqual(decide({ allowlisted: false, link: 'user_1', whop: true, passAgeMs: null }), { status: 'ok', reason: 'whop' })
  assert.deepEqual(decide({ allowlisted: false, link: 'user_1', whop: false, passAgeMs: 1000 }), { status: 'no-subscription' })
})

test('si Whop no responde: entra quien pasó hace menos de 24 h, nadie más', () => {
  assert.deepEqual(decide({ allowlisted: false, link: 'user_1', whop: 'error', passAgeMs: 60_000 }), { status: 'ok', reason: 'grace' })
  assert.deepEqual(decide({ allowlisted: false, link: 'user_1', whop: 'error', passAgeMs: PASS_GRACE_MS }), { status: 'unavailable' })
  assert.deepEqual(decide({ allowlisted: false, link: 'user_1', whop: 'error', passAgeMs: null }), { status: 'unavailable' })
  assert.deepEqual(decide({ allowlisted: false, link: 'error', whop: null, passAgeMs: 60_000 }), { status: 'ok', reason: 'grace' })
})

test('el pase solo vale para su usuario', () => {
  assert.equal(passAge({ userId: 'a', verifiedAt: 1000 }, 'a', 5000), 4000)
  assert.equal(passAge({ userId: 'a', verifiedAt: 1000 }, 'b', 5000), null)
  assert.equal(passAge({ userId: 'a', verifiedAt: 9000 }, 'a', 5000), null)
})

test('códigos HTTP', () => {
  assert.equal(httpStatusOf('ok'), 200)
  assert.equal(httpStatusOf('signed-out'), 401)
  assert.equal(httpStatusOf('no-subscription'), 403)
  assert.equal(httpStatusOf('unavailable'), 503)
})

test('sin conexión: como máximo 3 días y del mismo usuario', () => {
  const now = 10 * OFFLINE_GRACE_MS
  assert.ok(offlineAllowed({ userId: 'a', at: now - OFFLINE_GRACE_MS + 1 }, 'a', now))
  assert.equal(offlineAllowed({ userId: 'a', at: now - OFFLINE_GRACE_MS }, 'a', now), false)
  assert.equal(offlineAllowed({ userId: 'a', at: now }, 'b', now), false)
  assert.equal(offlineAllowed(null, 'a', now), false)
})

test('valores firmados: no se pueden cambiar ni fabricar sin la clave', () => {
  const sealed = seal({ userId: 'a', verifiedAt: 1 }, 'secreto')
  assert.deepEqual(unseal(sealed, 'secreto'), { userId: 'a', verifiedAt: 1 })
  assert.equal(unseal(sealed, 'otra'), null)
  const [data, sig] = sealed.split('.')
  const forged = Buffer.from(JSON.stringify({ userId: 'b', verifiedAt: 1 })).toString('base64url')
  assert.equal(unseal(`${forged}.${sig}`, 'secreto'), null)
  assert.equal(unseal(`${data}.`, 'secreto'), null)
  assert.equal(unseal(sealed, ''), null)
  assert.equal(unseal(null, 'secreto'), null)
})

test('leer cookies', () => {
  assert.equal(readCookie('a=1; ax_pass=xyz%2E; b=2', 'ax_pass'), 'xyz.')
  assert.equal(readCookie('a=1', 'ax_pass'), null)
  assert.equal(readCookie(null, 'ax_pass'), null)
})

test('volver solo a una app del ecosistema', () => {
  const self = 'https://axis-life.vercel.app'
  assert.equal(safeReturnOrigin('https://finax-app.vercel.app/algo?x=1', self), 'https://finax-app.vercel.app')
  assert.equal(safeReturnOrigin('https://axis-life.vercel.app', self), self)
  assert.equal(safeReturnOrigin('http://localhost:3001', self), 'http://localhost:3001')
  assert.equal(safeReturnOrigin('https://evil.com', self), null)
  assert.equal(safeReturnOrigin('https://finax-app.vercel.app.evil.com', self), null)
  assert.equal(safeReturnOrigin('javascript:alert(1)', self), null)
  assert.equal(safeReturnOrigin(42, self), null)
})
