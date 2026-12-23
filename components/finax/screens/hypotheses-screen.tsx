'use client'

import { useAllocationPlan } from '@/hooks/use-allocation-plan'
import { useMarketContext } from '@/hooks/use-market-context'
import { buildHypotheses, type HypothesesView, type Hypothesis, type HypothesisSignal } from '@/lib/axis/plan/hypotheses'
import { formatWholeCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { FinancialCard } from '../card'
import { ScreenLoading } from '../loading'
import { SubPageHeader } from '../page-header'
import type { ScreenProps } from './types'

const SIGNAL: Record<HypothesisSignal, { label: string; tone: string }> = {
  signs: { label: 'Hoy hay señales', tone: 'bg-axis-soft text-axis-indigo' },
  none: { label: 'Hoy sin señales claras', tone: 'bg-muted text-grafito/75' },
  always: { label: 'Puede pasar siempre', tone: 'bg-muted text-grafito/75' },
}
const signedMoney = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${formatWholeCurrency(Math.abs(cents) / 100)}`

/** «Qué podría pasar»: hipótesis con las señales de hoy, lo que supondrían en tus euros y qué hacer (`plan/hypotheses.ts`). */
export function HypothesesScreen({ overview, onNavigate, onBack }: ScreenProps) {
  const result = useAllocationPlan(overview)
  const { market } = useMarketContext(overview)
  // Recomendación personal: solo en la cuenta del dueño.
  if (!result || result.plan.generic) return <ScreenLoading />
  return (
    <div className="space-y-5 px-5 pb-8 pt-3">
      <SubPageHeader title="Qué podría pasar" subtitle="Cuatro hipótesis y qué harías en cada una" onBack={onBack} />
      <HypothesesContent view={buildHypotheses(result.plan, result.decision, market)} />
      <button type="button" onClick={() => onNavigate('mercados')} className="tap text-[12.5px] font-bold text-axis-indigo hover:underline">
        Ver cómo van las inversiones →
      </button>
    </div>
  )
}

export function HypothesesContent({ view }: { view: HypothesesView }) {
  return (
    <>
      <FinancialCard className="space-y-2">
        <p className={cn('text-[16px] font-extrabold leading-snug text-pretty', view.verdict.ok ? 'text-grafito' : 'text-negative')}>{view.verdict.title}</p>
        <p className="text-[13px] font-medium leading-snug text-grafito/85 text-pretty">{view.verdict.text}</p>
      </FinancialCard>

      {view.changes.length > 0 && (
        <FinancialCard className="space-y-3">
          <p className="text-[15px] font-bold text-grafito">Lo que sí cambia hoy</p>
          {view.changes.map((c) => (
            <div key={c.title} className="space-y-0.5">
              <p className="text-[13px] font-bold leading-snug text-grafito">{c.title}</p>
              <p className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">{c.text}</p>
            </div>
          ))}
        </FinancialCard>
      )}

      {!view.hasData && <p className="rounded-2xl bg-muted px-4 py-3 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">Ahora no hay datos de mercado recientes: las hipótesis valen igual, pero sin decirte cuáles tienen señales.</p>}

      <ul className="space-y-3">
        {view.hypotheses.map((h) => (
          <HypothesisCard key={h.id} h={h} />
        ))}
      </ul>

      <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
        Son hipótesis, no previsiones: nadie sabe cuál pasará, y pueden mezclarse. Los porcentajes son supuestos, del orden de lo que ha ocurrido otras veces
        {view.baseCents > 0 ? `, sobre los ${formatWholeCurrency(view.baseCents / 100)} que tendrías invertidos en un año siguiendo tu plan` : ''}.
      </p>
    </>
  )
}

function HypothesisCard({ h }: { h: Hypothesis }) {
  const signal = SIGNAL[h.signal]
  return (
    <li>
      <FinancialCard className="space-y-3">
        <div className="space-y-1.5">
          <span className={cn('inline-block rounded-full px-2.5 py-0.5 text-[11.5px] font-bold', signal.tone)}>{signal.label}</span>
          <p className="text-[15px] font-bold leading-snug text-grafito text-pretty">{h.title}</p>
          <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">{h.what}</p>
        </div>
        {h.changeCents !== null && (
          <div className="flex items-baseline justify-between gap-3 rounded-xl bg-muted px-3 py-2">
            <span className="text-[12.5px] font-semibold text-grafito/80">Tu dinero invertido, en un año</span>
            <span className={cn('whitespace-nowrap text-[15px] font-extrabold tabular-nums', h.changeCents < 0 ? 'text-negative' : 'text-finax-dark')}>{signedMoney(h.changeCents)}</span>
          </div>
        )}
        {h.evidence.length > 0 && (
          <div>
            <p className="text-[12px] font-bold text-grafito">Lo que se ve hoy</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
              {h.evidence.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <p className="text-[12px] font-bold text-grafito">Qué haría</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
            {h.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      </FinancialCard>
    </li>
  )
}
