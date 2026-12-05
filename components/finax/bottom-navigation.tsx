'use client'

import { cn } from '@/lib/utils'
import { HomeIcon, MoneyIcon, MovementsIcon, UserIcon } from './icons'
import { AxisMark } from './axis-mark'
import { Wordmark } from './wordmark'

export type TabKey = 'inicio' | 'dinero' | 'movimientos' | 'axis'

/** Pantallas secundarias accesibles desde las pestañas principales. «plan» y «estadisticas» no son pantallas: abren AXIS en «Tu plan» y «Tu dinero» en los gastos. */
export type ScreenKey = TabKey | 'estadisticas' | 'objetivos' | 'inversiones' | 'ajustes' | 'memoria' | 'plan' | 'guia' | 'deudas' | 'simulador' | 'fijos' | 'mercados'

interface Tab {
  key: TabKey
  label: string
  icon: (props: { className?: string }) => React.ReactElement
}

const tabs: Tab[] = [
  { key: 'inicio', label: 'Inicio', icon: (p) => <HomeIcon {...p} /> },
  { key: 'dinero', label: 'Tu dinero', icon: (p) => <MoneyIcon {...p} /> },
  { key: 'movimientos', label: 'Movimientos', icon: (p) => <MovementsIcon {...p} /> },
  { key: 'axis', label: 'AXIS', icon: () => <span /> },
]

/** Posición de la pestaña en la barra (la transición entra por ese lado). */
export function tabIndex(key: TabKey): number {
  return tabs.findIndex((t) => t.key === key)
}

/** Pestañas principales. */
export function isTab(screen: ScreenKey): screen is TabKey {
  return tabs.some((t) => t.key === screen)
}

interface SideNavigationProps {
  active: TabKey
  /** pantalla abierta: para marcar Ajustes cuando es la que se ve */
  screen: ScreenKey
  onChange: (key: TabKey) => void
  onSettings: () => void
}

/**
 * En el ordenador (desde 1024 px), las pestañas pasan a una barra a la izquierda, con la
 * marca arriba y Ajustes abajo. Mismas pestañas y colores que la barra inferior del móvil.
 */
export function SideNavigation({ active, screen, onChange, onSettings }: SideNavigationProps) {
  const settingsActive = screen === 'ajustes'
  return (
    <nav aria-label="Navegación principal" className="flex h-full w-60 shrink-0 flex-col border-r border-border bg-card px-4 py-8">
      <div className="px-3">
        <Wordmark size="md" />
        <p className="mt-2 text-[12px] font-medium text-muted-foreground">Tu dinero, con sentido.</p>
      </div>
      <ul className="mt-10 space-y-1">
        {tabs.map((tab) => {
          const isActive = tab.key === active && !settingsActive
          const isAxis = tab.key === 'axis'
          return (
            <li key={tab.key}>
              <button
                type="button"
                onClick={() => onChange(tab.key)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 text-[14px] font-semibold transition-colors',
                  isActive
                    ? isAxis
                      ? 'bg-axis-soft text-axis-violet'
                      : 'bg-finax-soft text-finax-dark'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <span className="flex h-6 w-6 items-center justify-center">
                  {isAxis ? <AxisMark size={20} mono={!isActive} /> : <tab.icon className="h-5 w-5" />}
                </span>
                {tab.label}
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={onSettings}
        aria-current={settingsActive ? 'page' : undefined}
        className={cn(
          'mt-auto flex min-h-11 items-center gap-3 rounded-2xl px-3 text-[14px] font-semibold transition-colors',
          settingsActive ? 'bg-muted text-grafito' : 'text-muted-foreground hover:bg-muted',
        )}
      >
        <UserIcon className="h-5 w-5" />
        Ajustes
      </button>
    </nav>
  )
}

interface BottomNavigationProps {
  active: TabKey
  onChange: (key: TabKey) => void
}

export function BottomNavigation({ active, onChange }: BottomNavigationProps) {
  const index = tabIndex(active)
  return (
    <nav aria-label="Navegación principal" className="border-t border-border bg-card/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur">
      <div className="relative flex items-stretch justify-between">
        {/* Pastilla que se desliza hasta la pestaña activa, detrás de su icono. */}
        <span
          aria-hidden
          className="slide-indicator pointer-events-none absolute left-0 top-0 flex justify-center"
          style={{ width: `${100 / tabs.length}%`, transform: `translateX(${index * 100}%)` }}
        >
          <span
            className={cn(
              'slide-indicator -mt-1 h-8 w-14 rounded-full',
              active === 'axis' ? 'bg-axis-soft' : 'bg-finax-soft',
            )}
          />
        </span>
        {tabs.map((tab) => {
          const isActive = tab.key === active
          const isAxis = tab.key === 'axis'
          const activeColor = isAxis ? 'text-axis-violet' : 'text-finax'
          return (
            <button
              key={tab.key}
              onClick={() => onChange(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className="relative flex flex-1 flex-col items-center gap-1 transition-transform duration-150 active:scale-95"
            >
              <span
                className={cn(
                  'flex h-6 items-center justify-center transition-[color,scale] duration-200',
                  isActive ? cn(activeColor, 'scale-110') : 'text-muted-foreground',
                )}
              >
                {isAxis ? (
                  // Activa, a todo color; inactiva, en una tinta como las demás pestañas.
                  <AxisMark size={22} mono={!isActive} />
                ) : (
                  <tab.icon className="h-[22px] w-[22px]" />
                )}
              </span>
              <span
                className={cn(
                  'text-[11px] font-semibold tracking-tight transition-colors',
                  isActive ? activeColor : 'text-muted-foreground',
                )}
              >
                {tab.label}
              </span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
