/** `owner`: solo la lista blanca, también con el pase guardado, y el navegador no puede ponérselo. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorize, withAccess } from './server'
import { seal } from './signed'

process.env.ACCESS_COOKIE_SECRET = 'secreto-de-prueba-de-al-menos-32-caracteres'
process.env.ALLOWED_EMAILS = 'dueno@example.com'
process.env.WHOP_API_KEY = 'x'
process.env.WHOP_PRODUCT_ID = 'prod_a'

const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`
const request = (sub: string, cookie?: string) => new Request('https://finax.test/api/access', { headers: { authorization: `Bearer ${token(sub)}`, ...(cookie ? { cookie } : {}) } })
const pair = (setCookie: string) => setCookie.split(';')[0]
function network(email: string, id: string, down = false) {
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (down) throw new Error('sin red')
    const u = String(url)
    if (u.includes('/auth/v1/user')) return Response.json({ id, email })
    if (u.includes('whop_links')) return Response.json([{ whop_user_id: 'user_1' }])
    return Response.json({ has_access: true })
  }) as typeof fetch
}

test('el dueño lo es al entrar y con el pase de 10 minutos', async () => {
  network('dueno@example.com', 'u1')
  const first = await authorize(request('u1'))
  assert.equal(first.verdict.owner, true)
  network('', '', true)
  assert.equal((await authorize(request('u1', pair(first.setCookie!)))).verdict.owner, true)
  // El pase del dueño no le sirve a otra persona.
  assert.equal((await authorize(request('u2', pair(first.setCookie!)))).verdict.owner, false)
})

test('un invitado entra gratis, sin suscripción, y no es el dueño', async () => {
  process.env.GUEST_EMAILS = 'invitado@example.com'
  globalThis.fetch = (async (url: string | URL | Request) => {
    assert.ok(String(url).includes('/auth/v1/user'), 'no debe preguntar a Whop')
    return Response.json({ id: 'u3', email: 'Invitado@example.com' })
  }) as typeof fetch
  const first = await authorize(request('u3'))
  assert.deepEqual([first.verdict.status, first.verdict.owner], ['ok', false])
  assert.equal((await authorize(request('u3', pair(first.setCookie!)))).verdict.owner, false)
})

test('un suscriptor nunca lo es, ni recién comprobado ni con el pase', async () => {
  network('cliente@example.com', 'u2')
  const first = await authorize(request('u2'))
  assert.deepEqual([first.verdict.status, first.verdict.owner], ['ok', false])
  assert.equal((await authorize(request('u2', pair(first.setCookie!)))).verdict.owner, false)
  const forged = `ax_pass=${encodeURIComponent(seal({ userId: 'u2', verifiedAt: Date.now(), owner: true }, 'otra-clave-cualquiera-de-32-caracteres!!'))}`
  assert.equal((await authorize(request('u2', forged))).verdict.owner, false)
  let seen: boolean | null = null
  await withAccess(request('u2'), async (v) => {
    seen = v.owner
    return new Response('ok')
  })
  assert.equal(seen, false)
})
