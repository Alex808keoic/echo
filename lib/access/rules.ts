/**
 * Acceso por suscripción de Whop (D-036): las reglas, sin red ni navegador (se prueban con node:test).
 *
 * Mismo archivo en AXIS, Finax, Axthletics y Mentax. Lo que cambia entre apps va en las
 * variables de entorno: el producto de la app (`WHOP_PRODUCT_ID`, AXIS no tiene) y el del Pack.
 */

/** Lo que responde `/api/access`. */
export type AccessStatus =
  | 'ok'
  /** Sin sesión de Google válida. */
  | 'signed-out'
  /** Con sesión, pero sin cuenta de Whop vinculada. */
  | 'not-linked'
  /** Vinculada, pero sin suscripción activa a esta app ni al Pack. */
  | 'no-subscription'
  /** Whop o Supabase no responden y no hay una comprobación buena reciente. */
  | 'unavailable'
  /** Faltan variables de entorno en el servidor. */
  | 'not-configured'

/** Por qué se deja entrar. */
export type AccessReason = 'allowlist' | 'whop' | 'grace'

/** Una comprobación buena vale 10 minutos sin volver a preguntar a Whop. */
export const PASS_FRESH_MS = 10 * 60_000
/** Si Whop no responde, quien pasó la comprobación hace menos de 24 h sigue entrando. */
export const PASS_GRACE_MS = 24 * 60 * 60_000
/** Sin conexión, la app se abre con el último acceso bueno de este dispositivo durante 3 días. */
export const OFFLINE_GRACE_MS = 3 * 24 * 60 * 60_000

/** `ALLOWED_EMAILS` («a@x.com, b@y.com») → emails en minúsculas. */
export function parseAllowedEmails(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[,;\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.includes('@')),
  )
}

export function isAllowlisted(email: string | null | undefined, allowed: Set<string>): boolean {
  return !!email && allowed.has(email.trim().toLowerCase())
}

/** Los productos que abren esta app: el suyo (si tiene) y el Pack. Sin ninguno, no hay configuración. */
export function productsFor(appProduct: string | undefined, packProduct: string | undefined): string[] {
  return [appProduct, packProduct].map((id) => id?.trim()).filter((id): id is string => !!id)
}

/** La respuesta de Whop para un producto: sí, no, o no se sabe (error, sin respuesta). */
export type ProductCheck = boolean | 'error'

/** Con varios productos basta uno. Si ninguno dice que sí y alguno falló, no se sabe. */
export function combineChecks(checks: readonly ProductCheck[]): ProductCheck {
  if (checks.includes(true)) return true
  if (checks.includes('error')) return 'error'
  return false
}

/** ¿El pase guardado (de este usuario) es reciente? */
export function passAge(pass: { userId: string; verifiedAt: number } | null, userId: string, now: number): number | null {
  if (!pass || pass.userId !== userId) return null
  const age = now - pass.verifiedAt
  return age >= 0 ? age : null
}

/**
 * Decide con lo que se sabe del usuario. `link` y `whop` valen 'error' si no se pudieron leer;
 * entonces solo entra quien tenga un pase de menos de 24 h.
 */
export function decide(input: {
  allowlisted: boolean
  link: string | null | 'error'
  whop: ProductCheck | null
  passAgeMs: number | null
}): { status: AccessStatus; reason?: AccessReason } {
  if (input.allowlisted) return { status: 'ok', reason: 'allowlist' }
  const graceOk = input.passAgeMs !== null && input.passAgeMs < PASS_GRACE_MS
  if (input.link === 'error') return graceOk ? { status: 'ok', reason: 'grace' } : { status: 'unavailable' }
  if (input.link === null) return { status: 'not-linked' }
  if (input.whop === true) return { status: 'ok', reason: 'whop' }
  if (input.whop === 'error' || input.whop === null) return graceOk ? { status: 'ok', reason: 'grace' } : { status: 'unavailable' }
  return { status: 'no-subscription' }
}

/** Código HTTP de cada respuesta. */
export function httpStatusOf(status: AccessStatus): number {
  if (status === 'ok') return 200
  if (status === 'signed-out') return 401
  if (status === 'unavailable' || status === 'not-configured') return 503
  return 403
}

/** Sin conexión: ¿sigue valiendo el último acceso bueno de este usuario en este dispositivo? */
export function offlineAllowed(saved: { userId: string; at: number } | null, userId: string, now: number): boolean {
  if (!saved || saved.userId !== userId) return false
  const age = now - saved.at
  return age >= 0 && age < OFFLINE_GRACE_MS
}
