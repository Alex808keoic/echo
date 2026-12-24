'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { axisHeadline, useAxis } from '@/hooks/use-axis'
import { useAxisChat } from '@/hooks/use-axis-chat'
import { useMarketContext } from '@/hooks/use-market-context'
import { FRESHNESS_LABEL } from '@/lib/market/freshness'
import { formatShortDate } from '@/lib/dates'
import type { AxisAnalysis, AxisEngineInfo, AxisNextStep, Priority } from '@/lib/axis/types'
import { AxisMark } from '../axis-mark'
import { AxisConversation } from '../axis-conversation'
import { FinancialCard } from '../card'
import { Button } from '../button'
import { IconButton } from '../page-header'
import { ScreenLoading } from '../loading'
import { SettingsIcon, LightbulbIcon, ArrowUpRight, ChevronDown, ChevronRight } from '../icons'
import type { ScreenKey } from '../bottom-navigation'
import { cn } from '@/lib/utils'
import { PlanPanel, ProgressPanel } from './plan-panel'
import { ToolsPanel } from './tools-panel'
import type { ScreenProps } from './types'

type Navigate = (screen: ScreenKey) => void

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 6 || hour >= 21) return 'Buenas noches'
  if (hour < 13) return 'Buenos días'
  return 'Buenas tardes'
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((f) => (
        <li key={f} className="flex gap-2 text-[12.5px] font-medium text-muted-foreground">
          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
          <span className="text-pretty">{f}</span>
        </li>
      ))}
    </ul>
  )
}

function NextStepButton({ step, onNavigate }: { step: AxisNextStep; onNavigate: Navigate }) {
  return (
    <Button
      variant="axis"
      fullWidth
      className="mt-4"
      icon={<ArrowUpRight className="h-4 w-4" />}
      onClick={() => step.to && onNavigate(step.to)}
    >
      {step.label}
    </Button>
  )
}

const PRIORITY_LABEL: Record<Priority, string> = {
  critical: 'Prioritario',
  high: 'Atención',
  medium: 'A vigilar',
  low: 'Informativo',
}

/**
 * «Lo que veo en tus números»: la lectura de AXIS (señales, datos e
 * incertidumbre) como explicación del plan. No da una recomendación propia:
 * la única es «Tu plan»; el siguiente paso solo lleva a donde mirarlo.
 */
function Insight({ analysis, onNavigate, footer }: { analysis: AxisAnalysis; onNavigate: Navigate; footer: ReactNode }) {
  const { data, interpretation, uncertainty, conclusion } = analysis
  const step = conclusion.nextStep
  // A la vista, solo lo que pide atención; lo informativo, con los datos (2026-12-11: la tarjeta se hacía muy larga).
  const others = interpretation.signals.slice(1)
  const shown = others.filter((s) => s.priority !== 'low')
  const extra = others.filter((s) => s.priority === 'low')
  return (
    <FinancialCard className="space-y-3">
      <p className="text-[15px] font-bold text-grafito">Lo que veo en tus números</p>
      {analysis.basedOnDemoData && (
        <p className="rounded-xl bg-axis-soft px-3 py-2 text-[12px] font-semibold text-axis-indigo">
          Sobre datos de demostración: no describe tu situación real.
        </p>
      )}
      <p className="text-[13.5px] font-medium leading-snug text-grafito/85 text-pretty">{interpretation.summary}</p>
      {shown.length > 0 && (
        <ul className="space-y-3">
          {shown.map((s) => (
            <li key={s.id} className="flex flex-col items-start gap-1 text-[12.5px] font-medium text-muted-foreground">
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide',
                  s.priority === 'critical' || s.priority === 'high'
                    ? 'bg-negative-soft text-negative'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {PRIORITY_LABEL[s.priority]}
              </span>
              <span className="text-pretty">{s.text}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="group rounded-xl border border-border px-3">
        <summary className="flex cursor-pointer list-none items-center justify-between py-2.5 text-[12.5px] font-semibold text-axis-indigo [&::-webkit-details-marker]:hidden">
          Datos y lo que no sé
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 pb-3">
          {extra.length > 0 && <Bullets items={extra.map((s) => s.text)} />}
          {data.facts.length > 0 && <Bullets items={data.facts} />}
          <ul className="space-y-2">
            {uncertainty.items.map((u) => (
              <li key={u.title}>
                <p className="text-[12.5px] font-bold text-grafito">{u.title}</p>
                <p className="mt-0.5 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">{u.detail}</p>
              </li>
            ))}
          </ul>
          <p className="text-[12px] font-semibold text-muted-foreground">
            Confianza: <span className="text-grafito">{uncertainty.confidence}</span>
          </p>
        </div>
      </details>
      {step?.to && step.to !== 'plan' && (
        <button
          type="button"
          onClick={() => step.to && onNavigate(step.to)}
          className="tap flex items-center gap-1 text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline"
        >
          {step.label}
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
      {footer}
    </FinancialCard>
  )
}

function engineNote(engine: AxisEngineInfo | null): string {
  if (!engine) return 'AXIS te aconseja; nunca ejecuta operaciones.'
  return engine.isAI
    ? `Lectura redactada por ${engine.label} a partir de tus datos locales.`
    : `${engine.label} (sin IA). AXIS te aconseja; nunca ejecuta operaciones.`
}

export type AxisTab = 'plan' | 'progreso' | 'herramientas' | 'conversacion'

/** Qué hacer (Plan), cómo va (Cómo vas), consultas en cualquier momento (Herramientas) y la conversación (Chat). */
const TABS: ReadonlyArray<{ key: AxisTab; label: string }> = [
  { key: 'plan', label: 'Plan' },
  { key: 'progreso', label: 'Cómo vas' },
  { key: 'herramientas', label: 'Herramientas' },
  { key: 'conversacion', label: 'Chat' },
]

/**
 * Pestaña recordada mientras la app siga abierta: si una tarjeta del chat lleva a
 * otra pantalla, al volver se sigue en la conversación.
 */
let lastTab: AxisTab = 'plan'

/** Para entrar en AXIS por una pestaña concreta (la pantalla «plan» es AXIS en «Plan»). */
export function openAxisTab(tab: AxisTab) {
  lastTab = tab
}

/** Cada pestaña mide lo que su nombre: el fondo blanco se ajusta a la elegida («Herramientas» cabe en el móvil). */
function AxisTabs({ value, onChange }: { value: AxisTab; onChange: (tab: AxisTab) => void }) {
  const listRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const el = list.querySelector<HTMLElement>(`[data-tab="${value}"]`)
      if (el) setBox({ left: el.offsetLeft, width: el.offsetWidth })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [value])
  return (
    <div ref={listRef} role="tablist" aria-label="AXIS" className="relative isolate flex gap-1 rounded-full bg-muted p-1">
      <span
        aria-hidden
        className="slide-indicator pointer-events-none absolute inset-y-1 left-0 z-10 rounded-full bg-card shadow-[0_2px_10px_-6px_rgba(79,70,229,0.5)]"
        style={box ? { width: box.width, transform: `translateX(${box.left}px)` } : { opacity: 0 }}
      />
      {TABS.map((t) => {
        const active = t.key === value
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            data-tab={t.key}
            id={`axis-tab-${t.key}`}
            aria-selected={active}
            aria-controls={`axis-panel-${t.key}`}
            onClick={() => onChange(t.key)}
            className={cn(
              'relative z-20 flex-auto whitespace-nowrap rounded-full px-2 py-2.5 text-[12.5px] font-bold transition-colors duration-200 sm:text-[13.5px]',
              active ? 'text-axis-indigo' : 'text-muted-foreground',
            )}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}

export function AxisScreen({ overview, onNavigate }: ScreenProps) {
  const [tab, setTabState] = useState<AxisTab>(lastTab)
  const setTab = (next: AxisTab) => {
    lastTab = next
    setTabState(next)
  }
  // Desde la conversación, «Ver tu plan» cambia de pestaña sin salir de AXIS.
  const navigate: Navigate = (screen) => (screen === 'plan' ? setTab('plan') : onNavigate(screen))
  const { market, marketState } = useMarketContext(overview)
  const { state: axis, refresh } = useAxis(overview, { ai: true, market, remember: true })
  const chat = useAxisChat(overview, market)
  if (!overview) return <ScreenLoading />

  const engine = axis.status === 'analysis' ? axis.analysis.engine : axis.status === 'no-analysis' ? axis.engine : null

  const footer = (
    <div className="space-y-2 border-t border-border pt-3">
      {market && marketState.freshness && (
        <p className="text-[11.5px] font-medium text-muted-foreground text-pretty">
          Mercado · {formatShortDate(market.asOf.slice(0, 10))} · {FRESHNESS_LABEL[marketState.freshness]}
          {market.sources.length > 0 && ` · fuentes: ${market.sources.slice(0, 4).join(', ')}`}
        </p>
      )}
      <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground text-pretty">
        <LightbulbIcon className="h-4 w-4 shrink-0 text-axis-violet" />
        {engineNote(engine)}
      </p>
      {axis.status === 'analysis' && (
        <button type="button" onClick={refresh} className="tap text-[12px] font-semibold text-axis-indigo transition-colors hover:underline">
          Actualizar lectura
        </button>
      )}
    </div>
  )

  const insight =
    axis.status === 'loading' ? (
      <FinancialCard>
        <p className="text-[13.5px] font-medium leading-snug text-muted-foreground text-pretty">Leyendo tus números…</p>
      </FinancialCard>
    ) : axis.status === 'no-analysis' ? (
      <FinancialCard>
        <p className="text-[15px] font-bold text-grafito">Lo que veo en tus números</p>
        <p className="mt-2 text-[13.5px] font-medium leading-snug text-grafito/85 text-pretty">{axis.message}</p>
        {axis.facts.length > 0 && (
          <div className="mt-3">
            <Bullets items={axis.facts} />
          </div>
        )}
        <p className="mt-3 text-[12.5px] font-semibold text-grafito">Para empezar a razonar necesito:</p>
        <ul className="mt-1.5 space-y-1.5">
          {axis.needs.map((n) => (
            <li key={n.label}>
              <button
                type="button"
                onClick={() => n.to && navigate(n.to)}
                className="flex w-full items-center gap-2 text-left text-[12.5px] font-medium text-muted-foreground"
              >
                <span className="mt-[1px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
                <span className="flex-1 text-pretty">{n.label}</span>
                {n.to && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />}
              </button>
            </li>
          ))}
        </ul>
        <NextStepButton step={axis.nextStep} onNavigate={navigate} />
      </FinancialCard>
    ) : (
      <Insight analysis={axis.analysis} onNavigate={navigate} footer={footer} />
    )

  return (
    <div className="pb-8">
      {/* Cabecera: una sola, con el símbolo de AXIS, el saludo y lo más importante en una frase. */}
      <header className="relative px-5 pb-5 pt-4">
        <div
          aria-hidden
          className="pointer-events-none absolute left-0 top-[-8px] h-[112px] w-[112px]"
          style={{ background: 'radial-gradient(closest-side, rgba(129,140,248,0.22), rgba(129,140,248,0))' }}
        />
        <div className="relative flex items-center gap-3">
          <AxisMark size={44} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-extrabold leading-tight tracking-tight text-grafito">{greeting()}</h1>
            <p className="text-[12px] font-semibold text-muted-foreground">AXIS · tu consultor financiero</p>
          </div>
          <IconButton label="Ajustes" className="lg:hidden" onClick={() => onNavigate('ajustes')}>
            <SettingsIcon className="h-5 w-5" />
          </IconButton>
        </div>
        <p className="relative mt-4 rounded-2xl bg-axis-soft px-4 py-3 text-[13px] font-semibold leading-snug text-axis-indigo text-pretty lg:max-w-[560px]">{axisHeadline(axis)}</p>
      </header>

      <div className="px-5 lg:max-w-[560px]">
        <AxisTabs value={tab} onChange={setTab} />
      </div>

      {tab === 'conversacion' ? (
        <div id="axis-panel-conversacion" role="tabpanel" aria-labelledby="axis-tab-conversacion" className="content-swap mt-5 px-5 lg:max-w-[760px]">
          <AxisConversation
            status={chat.status}
            online={chat.online}
            messages={chat.messages}
            memories={chat.memories}
            onSend={chat.send}
            onRetry={chat.retry}
            onResolveProposal={chat.resolveProposal}
            onClear={chat.clear}
            onForget={chat.forget}
            onNavigate={navigate}
          />
        </div>
      ) : tab === 'herramientas' ? (
        <div id="axis-panel-herramientas" role="tabpanel" aria-labelledby="axis-tab-herramientas" className="content-swap mt-5 px-5">
          <ToolsPanel overview={overview} onNavigate={navigate} />
        </div>
      ) : tab === 'progreso' ? (
        <div id="axis-panel-progreso" role="tabpanel" aria-labelledby="axis-tab-progreso" className="content-swap mt-5 px-5">
          <ProgressPanel overview={overview} onNavigate={navigate} insight={insight} />
        </div>
      ) : (
        <div id="axis-panel-plan" role="tabpanel" aria-labelledby="axis-tab-plan" className="content-swap mt-5 px-5">
          <PlanPanel overview={overview} onNavigate={navigate} />
        </div>
      )}
    </div>
  )
}
