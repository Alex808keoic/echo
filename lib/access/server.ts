/**
 * Comprobación de acceso en el servidor (D-036). Mismo archivo en las cuatro apps.
 *
 *   1. Sesión de Google: el token de Supabase que manda el navegador (`Authorization: Bearer`).
 *   2. Lista blanca (`ALLOWED_EMAILS`, el dueño) e invitados (`GUEST_EMAILS`, solo Finax): entran siempre.
 *   3. La cuenta de Whop vinculada: se lee CON EL TOKEN DEL USUARIO (la RLS solo le deja ver su fila).
 *   4. Whop: ¿tiene el producto de esta app (`WHOP_PRODUCT_ID`) o el Pack (`WHOP_PACK_PRODUCT_ID`)?
 *
 * El resultado bueno se guarda en una cookie firmada (`ax_pass`): durante 10 minutos no se vuelve a
 * preguntar a nadie, y si Whop no responde vale hasta 24 h. La clave de Whop solo vive aquí.
 */
import { combineChecks, decide, httpStatusOf, isAllowlisted, parseAllowedEmails, passAge, productsFor, PASS_FRESH_MS, PASS_GRACE_MS, type AccessReason, type AccessStatus, type ProductCheck } from './rules'
import { clearCookieHeader, cookieHeader, readCookie, seal, unseal } from './signed'

/** Proyecto compartido del ecosistema. La clave publicable es pública por diseño (RLS por usuario). */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://dfqyzqvjuarujxdftfjs.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_4v31bcOXj6y-660XNw8WEw_-cU3t8DL'

const PASS_COOKIE = 'ax_pass'
const TIMEOUT_MS = 4000

export interface AccessVerdict {
  status: AccessStatus
  reason?: AccessReason
  /** Solo Finax: la cuenta está en la lista blanca (`lib/access/owner.ts`). También con el pase guardado. */
  owner: boolean
  /** La página del producto en Whop (`WHOP_PRODUCT_URL`), para el botón «Ver en Whop». */
  productUrl: string | null
}

interface Pass {
  userId: string
  verifiedAt: number
  /** Entró por la lista blanca. Va firmado en la cookie: el navegador no puede ponérselo. */
  owner?: boolean
}

/** Producción, o el sandbox de Whop para probar (`WHOP_API_ORIGIN=https://sandbox-api.whop.com`). */
export function whopOrigin(): string {
  return (process.env.WHOP_API_ORIGIN ?? 'https://api.whop.com').replace(/\/+$/, '')
}

export function accessSecret(): string {
  return process.env.ACCESS_COOKIE_SECRET ?? ''
}

export function bearerOf(request: Request): string | null {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim()
  return token ? token : null
}

/** El `sub` del token, SIN verificar: solo para ver si el pase es de la misma persona. */
function unverifiedSubject(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown }
    return typeof payload.sub === 'string' ? payload.sub : null
  } catch {
    return null
  }
}

async function timedFetch(url: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    return await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    return null
  }
}

/** Quién es el dueño del token, según Supabase. `null` si no es válido; 'error' si Supabase no responde. */
export async function supabaseUser(token: string): Promise<{ id: string; email: string | null } | null | 'error'> {
  const res = await timedFetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, authorization: `Bearer ${token}` } })
  if (!res) return 'error'
  if (res.status === 401 || res.status === 403) return null
  if (!res.ok) return 'error'
  const user = (await res.json().catch(() => null)) as { id?: unknown; email?: unknown } | null
  if (!user || typeof user.id !== 'string') return null
  return { id: user.id, email: typeof user.email === 'string' ? user.email : null }
}

/** El id de Whop vinculado, leído como el propio usuario (RLS). */
async function readWhopLink(token: string): Promise<string | null | 'error'> {
  const res = await timedFetch(`${SUPABASE_URL}/rest/v1/whop_links?select=whop_user_id&limit=1`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, authorization: `Bearer ${token}` },
  })
  if (!res?.ok) return 'error'
  const rows = (await res.json().catch(() => null)) as { whop_user_id?: unknown }[] | null
  if (!Array.isArray(rows)) return 'error'
  const id = rows[0]?.whop_user_id
  return typeof id === 'string' && id ? id : null
}

/** GET /api/v1/users/{id}/access/{prod_…}: `has_access` dice si tiene una suscripción válida ahora. */
async function whopHasAccess(whopUserId: string, productId: string, apiKey: string): Promise<ProductCheck> {
  const res = await timedFetch(`${whopOrigin()}/api/v1/users/${encodeURIComponent(whopUserId)}/access/${encodeURIComponent(productId)}`, {
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
  })
  if (!res) return 'error'
  if (res.status === 404) return false
  if (!res.ok) {
    console.log(JSON.stringify({ route: 'access', whop: res.status }))
    return 'error'
  }
  const body = (await res.json().catch(() => null)) as { has_access?: unknown } | null
  return typeof body?.has_access === 'boolean' ? body.has_access : 'error'
}

function productUrl(): string | null {
  return process.env.WHOP_PRODUCT_URL?.trim() || null
}

function readPass(request: Request): Pass | null {
  const pass = unseal<Pass>(readCookie(request.headers.get('cookie'), PASS_COOKIE), accessSecret())
  return pass && typeof pass.userId === 'string' && typeof pass.verifiedAt === 'number' ? pass : null
}

function passCookie(pass: Pass): string | null {
  const secret = accessSecret()
  return secret ? cookieHeader(PASS_COOKIE, seal(pass, secret), { maxAgeSeconds: PASS_GRACE_MS / 1000 }) : null
}

export function clearPassCookie(): string {
  return clearCookieHeader(PASS_COOKIE)
}

/**
 * ¿Puede usar la app quien hace esta petición? Devuelve el veredicto y, si cambia, la cookie a poner.
 * Con un pase de menos de 10 minutos de la misma persona no se llama a nadie.
 */
export async function authorize(request: Request): Promise<{ verdict: AccessVerdict; setCookie: string | null }> {
  const now = Date.now()
  const pass = readPass(request)
  const token = bearerOf(request)
  const verdict = (status: AccessStatus, reason?: AccessReason, owner = false): AccessVerdict => ({ status, reason, owner: status === 'ok' && owner, productUrl: productUrl() })

  // Pase reciente: basta, salvo que el token diga que ahora es otra persona.
  if (pass && now - pass.verifiedAt >= 0 && now - pass.verifiedAt < PASS_FRESH_MS && (!token || unverifiedSubject(token) === pass.userId)) {
    return { verdict: verdict('ok', pass.owner === true ? 'allowlist' : 'whop', pass.owner === true), setCookie: null }
  }
  if (!token) return { verdict: verdict('signed-out'), setCookie: null }

  const user = await supabaseUser(token)
  if (user === null) return { verdict: verdict('signed-out'), setCookie: pass ? clearPassCookie() : null }
  const age = passAge(pass, user === 'error' ? (unverifiedSubject(token) ?? '') : user.id, now)
  if (user === 'error') {
    // Supabase no responde: solo vale un pase reciente de esa persona.
    const result = decide({ allowlisted: false, link: 'error', whop: null, passAgeMs: age })
    return { verdict: verdict(result.status, result.reason, age !== null && pass?.owner === true), setCookie: null }
  }

  if (isAllowlisted(user.email, parseAllowedEmails(process.env.ALLOWED_EMAILS))) {
    return { verdict: verdict('ok', 'allowlist', true), setCookie: passCookie({ userId: user.id, verifiedAt: now, owner: true }) }
  }
  // Solo Finax: invitados con acceso gratuito. Entran sin Whop, pero no son el dueño (sin productos exactos).
  if (isAllowlisted(user.email, parseAllowedEmails(process.env.GUEST_EMAILS))) {
    return { verdict: verdict('ok', 'allowlist'), setCookie: passCookie({ userId: user.id, verifiedAt: now }) }
  }

  const apiKey = process.env.WHOP_API_KEY?.trim()
  const products = productsFor(process.env.WHOP_PRODUCT_ID, process.env.WHOP_PACK_PRODUCT_ID)
  if (!apiKey || products.length === 0) return { verdict: verdict('not-configured'), setCookie: null }

  const link = await readWhopLink(token)
  const whop = typeof link === 'string' ? combineChecks(await Promise.all(products.map((id) => whopHasAccess(link, id, apiKey)))) : null
  const result = decide({ allowlisted: false, link, whop, passAgeMs: age })

  let setCookie: string | null = null
  if (result.reason === 'whop') setCookie = passCookie({ userId: user.id, verifiedAt: now })
  else if (result.status !== 'ok' && result.status !== 'unavailable' && pass) setCookie = clearPassCookie()
  return { verdict: verdict(result.status, result.reason), setCookie }
}

/**
 * Para las rutas /api que cuestan dinero (IA): sin acceso responde 401/403/503 sin llamar a nada;
 * con acceso ejecuta la ruta y renueva el pase si toca.
 */
export async function withAccess(request: Request, handler: (verdict: AccessVerdict) => Promise<Response>): Promise<Response> {
  const { verdict, setCookie } = await authorize(request)
  if (verdict.status !== 'ok') {
    const res = Response.json({ error: 'NO_ACCESS', access: verdict.status }, { status: httpStatusOf(verdict.status), headers: { 'cache-control': 'no-store' } })
    if (setCookie) res.headers.append('set-cookie', setCookie)
    return res
  }
  const res = await handler(verdict)
  if (!setCookie) return res
  try {
    res.headers.append('set-cookie', setCookie)
    return res
  } catch {
    // Cabeceras inmutables (p. ej. una respuesta de fetch): se copia.
    const copy = new Response(res.body, res)
    copy.headers.append('set-cookie', setCookie)
    return copy
  }
}
