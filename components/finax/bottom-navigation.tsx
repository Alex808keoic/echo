'use client'

import { cn } from '@/lib/utils'
import { HomeIcon, MoneyIcon, MovementsIcon } from './icons'
import { AxisMark } from './axis-mark'

export type TabKey = 'inicio' | 'dinero' | 'movimientos' | 'axis'

/** Pantallas secundarias accesibles desde las pestañas principales. «plan» y «estadisticas» no son pantallas: abren AXIS en «Tu plan» y «Tu dinero» en los gastos. */
export type ScreenKey = TabKey | 'estadisticas' | 'objetivos' | 'inversiones' | 'ajustes' | 'memoria' | 'plan' | 'guia' | 'deudas' | 'simulador' | 'fijos' | 'mercados' | 'decada' | 'hipotesis'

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

interface BottomNavigationProps {
  active: TabKey
  onChange: (key: TabKey) => void
}

export function BottomNavigation({ active, onChange }: BottomNavigationProps) {
  const index = tabIndex(active)
  return (
    // Solo en el móvil: en el ordenador las pestañas están en la barra lateral (app/page.tsx).
    <nav
      aria-label="Navegación principal"
      className="safe-x border-t border-border bg-card/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur short:pb-[max(0.375rem,env(safe-area-inset-bottom))] short:pt-2"
    >
      <div className="relative mx-3 flex max-w-[560px] items-stretch justify-between sm:mx-auto">
        {/* Pastilla que se desliza hasta la pestaña activa, detrás de su icono. */}
        <span
          aria-hidden
          className="slide-indicator pointer-events-none absolute left-0 top-0 flex justify-center"
          style={{ width: `${100 / tabs.length}%`, transform: `translateX(${index * 100}%)` }}
        >
          <span
            className={cn(
              'slide-indicator -mt-1 h-8 w-14 rounded-full short:mt-0 short:h-9 short:w-[calc(100%-8px)]',
              active === 'axis' ? 'bg-axis-soft' : 'bg-finax-soft',
            )}
          />
        </span>
        {tabs.map((tab) => {
          const isActive = tab.key === active
          const isAxis = tab.key === 'axis'
          const activeColor = isAxis ? 'text-axis-indigo' : 'text-finax'
          return (
            <button
              key={tab.key}
              onClick={() => onChange(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className="relative flex min-w-0 flex-1 flex-col items-center gap-1 transition-transform duration-150 active:scale-95 short:min-h-9 short:flex-row short:justify-center short:gap-2"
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
                  'whitespace-nowrap text-[11px] font-semibold tracking-tight transition-colors',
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
