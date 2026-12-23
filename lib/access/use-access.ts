'use client'

/**
 * El candado en el navegador (D-036). Mismo archivo en las cuatro apps.
 *
 * Pregunta a `/api/access` (el servidor decide; aquí no hay ninguna clave) al abrir la app, al volver
 * la conexión y al volver a la app pasados 10 minutos. Sin conexión, deja entrar con el último acceso
 * bueno de esa persona en este dispositivo durante 3 días como máximo (`OFFLINE_GRACE_MS`).
 * Los datos de la app no se tocan: solo decide si se enseña la app o la pantalla de suscripción.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { offlineAllowed, PASS_FRESH_MS, type AccessStatus } from './rules'

const LAST_OK_KEY = 'ecosystem.access.lastOk'

export type AccessState =
  | { status: 'checking' }
  | { status: 'ok'; offline: boolean; owner: boolean }
  /** Sin acceso: la pantalla de suscripción. */
  | { status: 'denied'; reason: Exclude<AccessStatus, 'ok' | 'unavailable'>; productUrl: string | null }
  /** No se ha podido comprobar (sin red o sin respuesta) y no hay un acceso reciente guardado. */
  | { status: 'unreachable'; productUrl: string | null }

function readLastOk(): { userId: string; at: number; owner: boolean } | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(LAST_OK_KEY) ?? 'null') as { userId?: unknown; at?: unknown; owner?: unknown } | null
    return value && typeof value.userId === 'string' && typeof value.at === 'number' ? { userId: value.userId, at: value.at, owner: value.owner === true } : null
  } catch {
    return null
  }
}

function writeLastOk(value: { userId: string; at: number; owner: boolean } | null): void {
  try {
    if (value) window.localStorage.setItem(LAST_OK_KEY, JSON.stringify(value))
    else window.localStorage.removeItem(LAST_OK_KEY)
  } catch {
    // Sin almacenamiento no se recuerda: sin conexión no se podrá entrar. No impide nada más.
  }
}

/** Borra el pase del servidor y el recuerdo local (al cerrar sesión). */
export async function forgetAccess(): Promise<void> {
  writeLastOk(null)
  await fetch('/api/access', { method: 'DELETE' }).catch(() => null)
}

/**
 * `userId`: el usuario de Google (Supabase) con sesión, o `null` sin sesión.
 * `getToken`: el token de acceso de Supabase actual (renovado si hace falta).
 */
export function useAccess(userId: string | null, getToken: () => Promise<string | null>): AccessState & { recheck: () => void } {
  const [state, setState] = useState<AccessState>({ status: 'checking' })
  const lastCheck = useRef(0)
  const tokenRef = useRef(getToken)
  tokenRef.current = getToken
  const [round, setRound] = useState(0)
  const recheck = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const fallback = (productUrl: string | null) => {
      const last = readLastOk()
      if (offlineAllowed(last, userId, Date.now())) setState({ status: 'ok', offline: true, owner: last?.owner === true })
      else setState({ status: 'unreachable', productUrl })
    }
    void (async () => {
      lastCheck.current = Date.now()
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return fallback(null)
      const token = await tokenRef.current().catch(() => null)
      const res = await fetch('/api/access', { headers: token ? { authorization: `Bearer ${token}` } : {}, cache: 'no-store' }).catch(() => null)
      const body = res ? ((await res.json().catch(() => null)) as { status?: AccessStatus; owner?: boolean; productUrl?: string | null } | null) : null
      if (cancelled) return
      if (!body?.status) return fallback(null)
      const productUrl = body.productUrl ?? null
      if (body.status === 'ok') {
        const owner = body.owner === true
        writeLastOk({ userId, at: Date.now(), owner })
        setState({ status: 'ok', offline: false, owner })
      } else if (body.status === 'unavailable') {
        fallback(productUrl)
      } else {
        writeLastOk(null)
        setState({ status: 'denied', reason: body.status, productUrl })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [userId, round])

  // Al volver la conexión, o a la app tras 10 minutos, se vuelve a comprobar.
  useEffect(() => {
    if (!userId) return
    const onOnline = () => recheck()
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck.current > PASS_FRESH_MS) recheck()
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, recheck])

  return { ...state, recheck }
}
