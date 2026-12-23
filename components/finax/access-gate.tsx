'use client'

/**
 * El acceso a Finax (D-036 de AXIS): entrar con Google es obligatorio y Finax solo se abre con una
 * suscripción activa en Whop, a Finax o al Pack completo (o con tu email en la lista blanca).
 *
 * El servidor decide (`/api/access`); aquí solo se elige qué pantalla enseñar. Los datos de este
 * dispositivo no se tocan: con o sin acceso, siguen guardados donde estaban.
 *
 * La compra se vincula en la app AXIS, la única que habla con «Iniciar sesión con Whop»: desde aquí se va
 * a `AXIS/?vincular=<este origen>` y AXIS devuelve aquí con `?whop=linked` (o `error`, `cancelled`).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useEcosystem } from '@/hooks/use-ecosystem'
import { OwnerContext } from '@/lib/access/owner'
import { useAccess } from '@/lib/access/use-access'
import { LegalLinks } from '@/components/legal/legal-page'
import { AXIS_URL, ecosystemToken, storedUserId } from '@/lib/ecosystem/client'
import { Button } from './button'
import { ChevronRight } from './icons'

/** La app AXIS, donde se vincula la compra. Para probar en local: `NEXT_PUBLIC_AXIS_URL=http://localhost:3000`. */
const AXIS_LINK_URL = (process.env.NEXT_PUBLIC_AXIS_URL || AXIS_URL).replace(/\/+$/, '')
/** Si no llega del servidor (sin conexión), la tienda en Whop. */
const FALLBACK_PRODUCT_URL = 'https://whop.com/axis-web-beta-vercel-app/'

type WhopResult = 'linked' | 'error' | 'cancelled' | null

/** Lee una vez `?whop=…` (la vuelta de AXIS) y lo quita de la dirección. */
function useWhopResult(): WhopResult {
  const [result, setResult] = useState<WhopResult>(null)
  useEffect(() => {
    const url = new URL(window.location.href)
    const value = url.searchParams.get('whop')
    if (value === 'linked' || value === 'error' || value === 'cancelled') setResult(value)
    if (value) {
      url.searchParams.delete('whop')
      history.replaceState(history.state, '', url.pathname + url.search + url.hash)
    }
  }, [])
  return result
}

function useOffline(): boolean {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return offline
}

const getToken = () => ecosystemToken()

export function AccessGate({ children }: { children: ReactNode }) {
  const eco = useEcosystem()
  const whopResult = useWhopResult()
  // Sin conexión, Supabase no puede renovar una sesión caducada y avisa «sin sesión», pero la deja guardada:
  // con ella vale el último acceso bueno de este dispositivo (3 días como máximo).
  const offline = useOffline()
  const userId = eco.account.status === 'signedIn' ? eco.account.userId : eco.account.status === 'signedOut' && offline ? storedUserId() : null
  const access = useAccess(userId, getToken)

  if (eco.account.status === 'checking') return <Waiting text="Cargando…" />
  if (!userId) return <SignIn />
  if (access.status === 'checking') return <Waiting text="Comprobando tu suscripción…" />
  if (access.status === 'ok') return <OwnerContext.Provider value={access.owner}>{children}</OwnerContext.Provider>

  if (access.status === 'unreachable') {
    return (
      <Screen
        title="No se ha podido comprobar tu suscripción"
        text="Conéctate a internet para abrir Finax. Sin conexión solo se abre si la comprobaste en los últimos 3 días. Tus datos siguen guardados en este móvil."
      >
        <Button fullWidth className="min-h-[52px]" onClick={access.recheck}>
          Reintentar
        </Button>
      </Screen>
    )
  }
  if (access.reason === 'signed-out') return <SignIn />

  const linked = access.reason === 'no-subscription'
  const notice =
    access.reason === 'not-configured'
      ? 'Finax no está bien configurado ahora mismo. Inténtalo más tarde.'
      : whopResult === 'linked' && linked
        ? 'Tu cuenta de Whop está vinculada, pero no tiene Finax ni el Pack completo activos.'
        : whopResult === 'error'
          ? 'No se ha podido vincular tu compra. Inténtalo otra vez.'
          : null
  return <Paywall email={eco.account.status === 'signedIn' ? eco.account.email : null} productUrl={access.productUrl ?? FALLBACK_PRODUCT_URL} linked={linked} notice={notice} onSignOut={() => void eco.signOut()} />
}

/** El mismo marco que la app (PhoneFrame): a pantalla completa en el móvil, un móvil dibujado en la tablet. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-dvh w-full bg-background">
      <div className="flex min-h-dvh items-center justify-center sm:p-4 lg:block lg:p-0">
        <div className="relative mx-auto w-full sm:max-w-[400px] lg:max-w-none">
          <div className="relative flex h-dvh flex-col overflow-hidden bg-background px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:h-[calc(100dvh-2rem)] sm:min-h-[640px] sm:max-h-[860px] sm:rounded-[2.75rem] sm:border-[6px] sm:border-grafito/90 sm:shadow-[0_40px_80px_-30px_rgba(31,41,55,0.45)] lg:h-dvh lg:max-h-none lg:min-h-0 lg:rounded-none lg:border-0 lg:px-[max(1.5rem,calc((100%-480px)/2))] lg:py-12 lg:shadow-none">
            {children}
          </div>
        </div>
      </div>
    </main>
  )
}

function Waiting({ text }: { text: string }) {
  return (
    <Frame>
      <div className="flex flex-1 items-center justify-center" role="status">
        <p className="text-[14px] font-semibold text-muted-foreground">{text}</p>
      </div>
    </Frame>
  )
}

function Screen({ title, text, children, foot }: { title: string; text: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <Frame>
      <header className="flex min-h-11 items-center">
        <span className="flex items-center gap-1.5">
          <img src="/logo-mark.png" alt="" aria-hidden="true" className="h-6 w-6 object-contain" />
          <span className="text-xl font-extrabold tracking-tight text-grafito">finax</span>
        </span>
      </header>
      <div className="screen-fade flex flex-1 flex-col justify-center overflow-y-auto py-6 text-center">
        <span className="mx-auto flex h-24 w-24 items-center justify-center rounded-[28px] bg-card shadow-[0_12px_28px_-10px_rgba(14,166,118,0.45)]">
          <img src="/logo-mark.png" alt="" aria-hidden="true" className="h-16 w-16 object-contain" />
        </span>
        <h1 className="mt-8 text-[28px] font-extrabold leading-tight tracking-tight text-grafito text-balance">{title}</h1>
        <p className="mx-auto mt-3 max-w-xs text-[15px] font-medium leading-relaxed text-muted-foreground text-pretty">{text}</p>
      </div>
      <div className="grid gap-2">
        {children}
        {foot}
        <LegalLinks />
      </div>
    </Frame>
  )
}

function SignIn() {
  const eco = useEcosystem()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Screen title="Entra en Finax" text="Entra con tu cuenta de Google: la misma de AXIS, Axthletics y Mentax. Lo que ya tengas en este móvil se queda tal cual.">
      <Button
        fullWidth
        className="min-h-[52px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          const failure = await eco.enter()
          if (failure) {
            setError(failure)
            setBusy(false)
          }
        }}
      >
        {busy ? 'Abriendo Google…' : 'Entrar con Google'}
        {!busy && <ChevronRight className="h-4 w-4" />}
      </Button>
      {error && <p className="text-center text-[12.5px] font-medium text-negative">No se ha podido abrir Google: {error}</p>}
    </Screen>
  )
}

function Paywall({ email, productUrl, linked, notice, onSignOut }: { email: string | null; productUrl: string; linked: boolean; notice: string | null; onSignOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const link = () => {
    setBusy(true)
    window.location.assign(`${AXIS_LINK_URL}/?vincular=${encodeURIComponent(window.location.origin)}`)
  }
  return (
    <Screen
      title="Finax necesita una suscripción"
      text={
        linked
          ? 'Tu cuenta de Whop no tiene una suscripción activa a Finax ni al Pack completo (Axthletics, Mentax, Finax y AXIS).'
          : 'Para usar Finax necesitas una suscripción activa a Finax o al Pack completo. Tus datos siguen guardados en este móvil.'
      }
      foot={
        <p className="mt-1 text-center text-[12.5px] font-medium text-muted-foreground">
          {email ? `Has entrado como ${email}. ` : ''}
          <button type="button" onClick={onSignOut} className="min-h-11 font-semibold text-grafito underline underline-offset-2">
            Usar otra cuenta
          </button>
        </p>
      }
    >
      {notice && (
        <p role="status" className="rounded-3xl bg-card px-4 py-3 text-center text-[13.5px] font-medium text-muted-foreground shadow-[0_6px_18px_-12px_rgba(31,41,55,0.35)]">
          {notice}
        </p>
      )}
      <a href={productUrl} className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-finax-dark px-5 py-3 text-sm font-semibold text-white shadow-[0_6px_16px_-6px_rgba(14,166,118,0.6)] transition-all hover:brightness-110 active:scale-[0.98]">
        Ver en Whop
        <ChevronRight className="h-4 w-4" />
      </a>
      <Button variant="secondary" fullWidth className="min-h-[48px]" disabled={busy} onClick={link}>
        {busy ? 'Abriendo AXIS…' : linked ? 'Vincular otra cuenta de Whop' : 'Ya pagué: vincular mi compra'}
      </Button>
      <p className="text-center text-[12px] font-medium text-muted-foreground">La compra se vincula una vez en la app AXIS, que te devuelve aquí.</p>
    </Screen>
  )
}
