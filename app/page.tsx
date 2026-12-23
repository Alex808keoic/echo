'use client'

import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { PhoneFrame, type ScreenEnter } from '@/components/finax/phone-frame'
import { BottomNavigation, isTab, tabIndex, type ScreenKey } from '@/components/finax/bottom-navigation'
import { HomeScreen } from '@/components/finax/screens/home-screen'
import { MoneyScreen, openMoneyView } from '@/components/finax/screens/money-screen'
import { TransactionsScreen } from '@/components/finax/screens/transactions-screen'
import { AxisScreen, openAxisTab } from '@/components/finax/screens/axis-screen'
import { ObjectivesScreen } from '@/components/finax/screens/objectives-screen'
import { InvestmentsScreen } from '@/components/finax/screens/investments-screen'
import { SettingsScreen } from '@/components/finax/screens/settings-screen'
import { MemoryScreen } from '@/components/finax/screens/memory-screen'
import { GuideScreen } from '@/components/finax/screens/guide-screen'
import { MarketsScreen } from '@/components/finax/screens/markets-screen'
import { DebtsScreen } from '@/components/finax/screens/debts-screen'
import { SimulatorScreen } from '@/components/finax/screens/simulator-screen'
import { HypothesesScreen } from '@/components/finax/screens/hypotheses-screen'
import { DecadeScreen } from '@/components/finax/screens/decade-screen'
import { RecurringScreen } from '@/components/finax/screens/recurring-screen'
import { HomeIcon, MoneyIcon, MovementsIcon, PlusIcon, SettingsIcon, TargetIcon, TrendUpIcon } from '@/components/finax/icons'
import { AxisMark } from '@/components/finax/axis-mark'
import { DeskBar, type DeskItem } from '@/components/desk/desk-bar'
import { SheetOutlet, SheetProvider, useSheet } from '@/components/finax/sheet'
import { MovementForm } from '@/components/finax/forms/movement-form'
import { FirstRunWelcome } from '@/components/finax/first-run-welcome'
import { RestoreOverlay } from '@/components/finax/restore-overlay'
import { OfflineBadge } from '@/components/finax/offline-badge'
import { isRestorePending } from '@/lib/ecosystem/use-cloud-sync'
import { useFinancialOverview } from '@/hooks/use-financial-overview'
import { EcosystemProvider } from '@/hooks/use-ecosystem'
import { AccessGate } from '@/components/finax/access-gate'
import { RETURN_TO_SETTINGS_KEY } from '@/lib/ecosystem/client'
import { useScreenStack, type ScreenChange } from '@/lib/navigation/use-back'

type NavDirection = 'forward' | 'back' | 'left' | 'right'

const FALLBACK_ENTER: Record<NavDirection, ScreenEnter> = { forward: 'forward', back: 'back', left: 'fade', right: 'fade' }

/** Entre pestañas, hacia el lado de la pestaña; al abrir una secundaria, hacia delante; al volver, hacia atrás. */
function directionOf({ from, to, kind }: ScreenChange<ScreenKey>): NavDirection {
  if (isTab(from) && isTab(to)) return tabIndex(to) > tabIndex(from) ? 'right' : 'left'
  return kind === 'pop' || isTab(to) ? 'back' : 'forward'
}

type DeskKey = 'inicio' | 'dinero' | 'movimientos' | 'objetivos' | 'inversiones' | 'axis'

/** La barra lateral del ordenador: las pestañas del móvil y, porque caben, objetivos e inversiones sin pasar por «Tu dinero». */
const DESK_ITEMS: DeskItem<DeskKey>[] = [
  { id: 'inicio', label: 'Inicio', icon: () => <HomeIcon className="h-[21px] w-[21px]" /> },
  { id: 'dinero', label: 'Tu dinero', icon: () => <MoneyIcon className="h-[21px] w-[21px]" /> },
  { id: 'movimientos', label: 'Movimientos', icon: () => <MovementsIcon className="h-[21px] w-[21px]" /> },
  { id: 'objetivos', label: 'Objetivos', icon: () => <TargetIcon className="h-[21px] w-[21px]" /> },
  { id: 'inversiones', label: 'Inversiones', icon: () => <TrendUpIcon className="h-[21px] w-[21px]" /> },
  { id: 'axis', label: 'AXIS', icon: (on) => <AxisMark size={21} mono={!on} /> },
]
const isDeskKey = (screen: ScreenKey): screen is DeskKey => DESK_ITEMS.some((i) => i.id === screen)

export default function Page() {
  return (
    <SheetProvider>
      <EcosystemProvider>
        {/* Entrar con Google y tener suscripción (o estar en la lista blanca) antes de abrir nada (D-036 de AXIS). */}
        <AccessGate>
          <App />
        </AccessGate>
      </EcosystemProvider>
    </SheetProvider>
  )
}

function App() {
  // Animación de entrada: ninguna al abrir la app; después, según de dónde a dónde se va.
  const [enter, setEnter] = useState<ScreenEnter | undefined>(undefined)
  const overview = useFinancialOverview()
  const { open, close } = useSheet()
  // Cada pantalla es una entrada del historial, con Inicio como raíz: desde ella, «atrás» sale de la app.
  const { screens, current: screen, navigate: goTo, back: backScreen } = useScreenStack<ScreenKey>('inicio', Object.is, (update, change) => {
    transition(directionOf(change), update)
  })
  /** Última pestaña principal de la pila: es la que se resalta en la barra. */
  const origin = screens.filter(isTab).at(-1) ?? 'inicio'

  /** En la barra lateral se resalta la última de sus pantallas por la que se ha pasado. */
  const deskActive = screen === 'ajustes' ? null : (screens.filter(isDeskKey).at(-1) ?? 'inicio')

  // Al volver de entrar con Google para el ecosistema AXIS, se reabre Ajustes, donde se empezó.
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(RETURN_TO_SETTINGS_KEY) === null) return
      window.sessionStorage.removeItem(RETURN_TO_SETTINGS_KEY)
      // Si se entró para recuperar los datos, se queda en Inicio.
      if (!isRestorePending('finax')) goTo('ajustes')
    } catch {
      // Sin sessionStorage se queda en Inicio.
    }
  }, [goTo])

  const showFab = screen === 'movimientos' || screen === 'dinero'
  const openNewMovement = () => open('Nuevo movimiento', <MovementForm onDone={close} />)
  /**
   * Cambia de pantalla con transición. Con View Transitions (Chrome/Android) la pantalla que sale y la
   * que entra se animan a la vez según la dirección (globals.css); sin soporte o con «reducir
   * movimiento», solo la animación de entrada de PhoneFrame.
   */
  const transition = (direction: NavDirection, update: () => void) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!doc.startViewTransition || reduce) {
      setEnter(FALLBACK_ENTER[direction])
      update()
      return
    }
    document.documentElement.dataset.nav = direction
    doc.startViewTransition(() =>
      flushSync(() => {
        setEnter(undefined)
        update()
      }),
    )
  }
  const navigate = (target: ScreenKey) => {
    // «Tu plan» es la pestaña principal de AXIS: se entra en AXIS por ella.
    if (target === 'plan') openAxisTab('plan')
    // Estadísticas es la vista de gastos de «Tu dinero».
    if (target === 'estadisticas') openMoneyView('Gastos')
    goTo(target === 'plan' ? 'axis' : target === 'estadisticas' ? 'dinero' : target)
  }
  const back = backScreen

  return (
    <main className="min-h-dvh w-full bg-background">
      {/* En el ordenador, la barra lateral y la app ocupando el resto de la ventana (PhoneFrame). */}
      <DeskBar
        app="finax"
        logo={<img src="/logo-mark.png" alt="" width={28} height={28} />}
        name="finax"
        action={{ label: 'Nuevo movimiento', icon: <PlusIcon />, onClick: openNewMovement }}
        items={DESK_ITEMS}
        active={deskActive}
        onSelect={navigate}
        account={{ icon: <SettingsIcon className="h-[18px] w-[18px]" />, label: 'Ajustes', active: screen === 'ajustes', onClick: () => navigate('ajustes') }}
      />
      <div className="desk-main flex min-h-dvh items-center justify-center sm:p-4 lg:block lg:p-0">
        <PhoneFrame
          nav={<BottomNavigation active={origin} onChange={navigate} />}
          banner={<OfflineBadge />}
          overlay={
            <>
              <FirstRunWelcome overview={overview} />
              <RestoreOverlay overview={overview} />
              <SheetOutlet />
            </>
          }
          contentKey={screen}
          enter={enter}
          floatingAction={
            showFab ? (
              <button
                aria-label="Añadir movimiento"
                onClick={openNewMovement}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-finax text-white shadow-[0_12px_28px_-8px_rgba(14,166,118,0.7)] transition-transform active:scale-95"
              >
                <PlusIcon className="h-6 w-6" />
              </button>
            ) : null
          }
        >
          {/*
            En el ordenador, lo que está en la barra lateral se reparte a lo ancho; el resto, en una columna cómoda de leer.
            Lleva `screen-stagger`: los bloques de cada pantalla (hijos de su raíz) aparecen escalonados.
          */}
          <div className={`screen-stagger ${isDeskKey(screen) ? 'lg:mx-auto lg:max-w-[1240px] 2xl:max-w-[1400px] lg:px-3 xl:px-5' : 'lg:mx-auto lg:max-w-[720px]'}`}>
          {screen === 'inicio' && <HomeScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'dinero' && <MoneyScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'movimientos' && <TransactionsScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'axis' && <AxisScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'objetivos' && <ObjectivesScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'inversiones' && <InvestmentsScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'ajustes' && <SettingsScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'memoria' && <MemoryScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'guia' && <GuideScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'deudas' && <DebtsScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'simulador' && <SimulatorScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'decada' && <DecadeScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'hipotesis' && <HypothesesScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'fijos' && <RecurringScreen overview={overview} onNavigate={navigate} onBack={back} />}
          {screen === 'mercados' && <MarketsScreen onBack={back} />}
          </div>
        </PhoneFrame>
      </div>
    </main>
  )
}
