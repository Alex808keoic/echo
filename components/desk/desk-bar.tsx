'use client'

/**
 * La barra lateral del modo ordenador (desde 1024 px). Mismo archivo en AXIS, Axthletics, Finax y Mentax:
 * si cambia, se copia a las cuatro. Los colores salen de las variables `--desk-*` de cada app (app/desk.css).
 *
 * Es la misma navegación que la barra de abajo del móvil, siempre a la vista: las pestañas con su nombre, las otras
 * apps del ecosistema y, al final, tu perfil o los ajustes. Entre 1024 y 1279 px se queda en iconos con el nombre debajo.
 * En el móvil no se ve (desk.css).
 */
import { useEffect, useRef, type ReactNode } from 'react'

export type DeskApp = 'axis' | 'axthletics' | 'finax' | 'mentax'

const APPS: readonly { id: DeskApp; name: string; url: string }[] = [
  { id: 'axis', name: 'AXIS', url: 'https://axis-life.vercel.app' },
  { id: 'axthletics', name: 'Axthletics', url: 'https://axthletics-app.vercel.app' },
  { id: 'mentax', name: 'Mentax', url: 'https://mentax.vercel.app' },
  { id: 'finax', name: 'Finax', url: 'https://finax-app.vercel.app' },
]

export interface DeskItem<T extends string> {
  id: T
  label: string
  icon: (active: boolean) => ReactNode
}

interface DeskBarProps<T extends string> {
  app: DeskApp
  /** El logo con el nombre de la app; en la barra estrecha solo se ve el logo. */
  logo: ReactNode
  name: ReactNode
  items: readonly DeskItem<T>[]
  /** La pestaña que se está viendo, o `null` si se ve el perfil o los ajustes. */
  active: T | null
  onSelect: (id: T) => void
  /** Lo que más se hace en la app, arriba y siempre a mano (tecla N). */
  action?: { label: string; icon: ReactNode; onClick: () => void }
  /** Tu perfil o los ajustes, abajo del todo. */
  account: { icon: ReactNode; label: string; detail?: string; active?: boolean; onClick: () => void }
}

/** Escribiendo, o con una ventana abierta, los números son números. */
function shortcutsBlocked(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return true
  return document.querySelector('[role="dialog"]') !== null
}

export function DeskBar<T extends string>({ app, logo, name, items, active, onSelect, action, account }: DeskBarProps<T>) {
  const latest = useRef({ items, onSelect, action })
  useEffect(() => {
    latest.current = { items, onSelect, action }
  })

  // 1, 2, 3… van a cada pestaña, en el orden en que se ven; N, a la acción principal.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)')
    const onKey = (e: KeyboardEvent) => {
      if (!wide.matches || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !/^[1-9nN]$/.test(e.key) || shortcutsBlocked(e.target)) return
      if (/n/i.test(e.key)) {
        if (!latest.current.action) return
        e.preventDefault() // la «n» no se escribe en el campo que se abre
        latest.current.action.onClick()
        return
      }
      const item = latest.current.items[Number(e.key) - 1]
      if (item) latest.current.onSelect(item.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <aside className="desk-bar" aria-label="Barra lateral">
      <div className="desk-brand">
        {logo}
        <span className="desk-brand-name">{name}</span>
      </div>

      {action && (
        <button type="button" className="desk-action" aria-keyshortcuts="N" title={`${action.label} (N)`} onClick={action.onClick}>
          <span aria-hidden>{action.icon}</span>
          <span className="desk-action-label">{action.label}</span>
        </button>
      )}

      <nav className="desk-nav" aria-label="Navegación principal">
        {items.map((item, i) => {
          const on = item.id === active
          return (
            <button key={item.id} type="button" className="desk-item" aria-current={on ? 'page' : undefined} aria-keyshortcuts={String(i + 1)} onClick={() => onSelect(item.id)}>
              <span className="desk-item-icon" aria-hidden>{item.icon(on)}</span>
              <span className="desk-item-label">{item.label}</span>
              <kbd className="desk-key" aria-hidden>{i + 1}</kbd>
            </button>
          )
        })}
      </nav>

      <nav className="desk-apps" aria-label="Las otras apps">
        <p className="desk-apps-title">Otras apps</p>
        {APPS.filter((a) => a.id !== app).map((a) => (
          <a key={a.id} className="desk-app" href={a.url} target="_blank" rel="noopener noreferrer" title={`Abrir ${a.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/apps/${a.id}.png`} alt="" width={26} height={26} />
            <span>{a.name}</span>
          </a>
        ))}
      </nav>

      <button type="button" className="desk-account" aria-current={account.active ? 'page' : undefined} onClick={account.onClick}>
        <span className="desk-account-icon" aria-hidden>{account.icon}</span>
        <span className="desk-account-text">
          <span>{account.label}</span>
          {account.detail && <small>{account.detail}</small>}
        </span>
      </button>
    </aside>
  )
}
