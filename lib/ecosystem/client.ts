/**
 * La conexión con la app AXIS del ecosistema: sesión de Google y envío de los
 * resúmenes semanales.
 *
 * Lo único que sale del dispositivo son los snapshots del contrato axis.snapshot.v1
 * con las métricas que el usuario activó, hacia el proyecto Supabase compartido del
 * ecosistema (UE). La librería se carga solo cuando hace falta: quien no conecta
 * AXIS no la descarga nunca.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import type { Snapshot } from './contract'
import { snapshotsFingerprint } from './snapshot-fingerprint'

/**
 * Proyecto compartido del ecosistema. La clave publicable es pública por diseño:
 * cada usuario solo puede leer y escribir sus propias filas (RLS). La secreta
 * nunca está en una app.
 */
const SUPABASE_URL = 'https://dfqyzqvjuarujxdftfjs.supabase.co'
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_4v31bcOXj6y-660XNw8WEw_-cU3t8DL'
const AUTH_STORAGE_KEY = 'sb-dfqyzqvjuarujxdftfjs-auth-token'

/** Marca que se deja antes de ir a Google, para volver a abrir Ajustes al regresar. */
export const RETURN_TO_SETTINGS_KEY = 'finax.ecosystem.return'

/** La app AXIS, para abrirla desde aquí. */
export const AXIS_URL = 'https://axis-life.vercel.app'

let clientPromise: Promise<SupabaseClient> | null = null
/** Lo último que AXIS recibió en esta sesión de la app; al abrirla se vuelve a enviar. */
let lastSentFingerprint: string | null = null

/**
 * Candado dentro de la pestaña. El de por defecto (`navigator.locks`) lo comparten
 * todas las pestañas del origen y, si una se bloquea, cuelga a las demás.
 */
let queue: Promise<unknown> = Promise.resolve()
function tabLock<R>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

function client(): Promise<SupabaseClient> {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, storageKey: AUTH_STORAGE_KEY, lock: tabLock },
    }),
  )
  return clientPromise
}

/** `true` si hay una sesión guardada o se está volviendo de Google: solo entonces se carga la librería. */
export function hasEcosystemSignal(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return new URLSearchParams(window.location.search).has('code') || window.localStorage.getItem(AUTH_STORAGE_KEY) !== null
  } catch {
    return false
  }
}

/**
 * Escucha la sesión. Regla de supabase-js: dentro del aviso no se llama a ningún
 * otro método del cliente (se bloquea); se usa la sesión que llega.
 */
export async function watchEcosystemSession(onChange: (session: Session | null) => void): Promise<() => void> {
  const supabase = await client()
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    // Al volver de Google, la dirección trae `?code=`: se limpia cuando ya hay sesión.
    if (session && new URLSearchParams(window.location.search).has('code')) {
      history.replaceState(history.state, '', window.location.pathname)
    }
    onChange(session)
  })
  return () => data.subscription.unsubscribe()
}

/**
 * El token de la sesión de Google, para las rutas del servidor que piden acceso (D-036 de AXIS).
 * Sin sesión guardada no carga la librería. Fuera de `onAuthStateChange`, como manda supabase-js.
 */
export async function ecosystemToken(): Promise<string | null> {
  if (!hasEcosystemSignal()) return null
  const supabase = await client()
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

/** El usuario de la sesión guardada en este dispositivo, aunque no se haya podido renovar (sin conexión). */
export function storedUserId(): string | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null') as { user?: { id?: unknown } } | null
    return typeof raw?.user?.id === 'string' ? raw.user.id : null
  } catch {
    return null
  }
}

/** `returnToSettings`: al volver de Google se abre Ajustes (cuando se entra desde allí). */
export async function signInWithGoogle(options: { returnToSettings?: boolean } = {}): Promise<string | null> {
  const supabase = await client()
  try {
    if (options.returnToSettings !== false) window.sessionStorage.setItem(RETURN_TO_SETTINGS_KEY, '1')
  } catch {
    // Sin sessionStorage se vuelve a Inicio; no impide conectar.
  }
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } })
  return error ? error.message : null
}

export async function signOutOfEcosystem(): Promise<void> {
  const supabase = await client()
  await supabase.auth.signOut()
}

/**
 * Envía todos los snapshots de una vez. Cada uno sustituye al de su semana, así que
 * reenviar es inofensivo. Si nada cambió desde el último envío correcto no se hace
 * la petición, salvo con `force` (lo pide el usuario).
 */
export async function pushSnapshots(snapshots: readonly Snapshot[], options: { force?: boolean } = {}): Promise<'sent' | 'skipped' | 'failed'> {
  const fingerprint = snapshotsFingerprint(snapshots)
  if (!options.force && fingerprint === lastSentFingerprint) return 'skipped'
  const supabase = await client()
  const rows = snapshots.map((snapshot) => ({
    app: snapshot.app,
    week_start: snapshot.weekStart,
    schema: snapshot.schema,
    complete: snapshot.complete,
    generated_at: snapshot.generatedAt,
    payload: snapshot,
  }))
  const { error } = await supabase.from('snapshots').upsert(rows, { onConflict: 'user_id,app,week_start' })
  if (error) return 'failed'
  // Lo que ya no está en el dispositivo (semanas de datos borrados, de otra copia o de pruebas) tampoco debe seguir en AXIS.
  if (rows.length > 0) {
    const weeks = rows.map((row) => row.week_start).join(',')
    const { error: cleanError } = await supabase.from('snapshots').delete().eq('app', rows[0].app).not('week_start', 'in', `(${weeks})`)
    if (cleanError) return 'failed'
  }
  lastSentFingerprint = fingerprint
  return 'sent'
}

/** Dejar de compartir: AXIS borra todo lo que recibió de Finax. */
export async function deleteSharedData(): Promise<boolean> {
  const supabase = await client()
  const { error } = await supabase.from('snapshots').delete().eq('app', 'finax')
  if (error) return false
  lastSentFingerprint = null
  return true
}

/** El cliente del proyecto compartido, para la copia en la nube (`cloud-sync.ts`). */
export const ecosystemClient = client
