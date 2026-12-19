/**
 * Valores firmados para cookies (D-036): `datos.firma`, con HMAC-SHA256 y `ACCESS_COOKIE_SECRET`.
 * Quien no tiene la clave no puede fabricar ni cambiar uno. Solo servidor (node:crypto).
 *
 * Mismo archivo en las cuatro apps.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

const encode = (text: string) => Buffer.from(text, 'utf8').toString('base64url')
const decode = (text: string) => Buffer.from(text, 'base64url').toString('utf8')
const sign = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('base64url')

export function seal(value: unknown, secret: string): string {
  const data = encode(JSON.stringify(value))
  return `${data}.${sign(data, secret)}`
}

/** El valor, o `null` si falta, está mal formado o la firma no cuadra. */
export function unseal<T>(sealed: string | null | undefined, secret: string): T | null {
  if (!sealed || !secret) return null
  const dot = sealed.indexOf('.')
  if (dot <= 0) return null
  const data = sealed.slice(0, dot)
  const given = Buffer.from(sealed.slice(dot + 1))
  const expected = Buffer.from(sign(data, secret))
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    return JSON.parse(decode(data)) as T
  } catch {
    return null
  }
}

/** Una cookie de la petición por su nombre. */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return null
}

/** Cabecera `Set-Cookie`: solo para el servidor (HttpOnly), solo por HTTPS y nunca desde otras webs. */
export function cookieHeader(name: string, value: string, options: { maxAgeSeconds: number; path?: string }): string {
  return `${name}=${encodeURIComponent(value)}; Path=${options.path ?? '/'}; Max-Age=${options.maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`
}

export function clearCookieHeader(name: string, path = '/'): string {
  return `${name}=; Path=${path}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`
}
