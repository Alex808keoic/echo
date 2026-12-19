/**
 * A qué app se puede volver después de vincular la compra de Whop (D-036). Sin red ni navegador:
 * lo usan el servidor (OAuth) y la pantalla de AXIS. Solo el origen, nunca una ruta ni `javascript:`.
 */

/** Las apps del ecosistema. */
export const RETURN_ORIGINS = ['https://axis-life.vercel.app', 'https://finax-app.vercel.app', 'https://axthletics-app.vercel.app', 'https://mentax.vercel.app']

/** El origen (`https://app`) si es una app del ecosistema, la propia o localhost (pruebas). Si no, `null`. */
export function safeReturnOrigin(value: unknown, selfOrigin: string): string | null {
  if (typeof value !== 'string') return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const origin = url.origin
  if (origin === selfOrigin || RETURN_ORIGINS.includes(origin)) return origin
  return /^http:\/\/localhost:\d{2,5}$/.test(origin) ? origin : null
}
