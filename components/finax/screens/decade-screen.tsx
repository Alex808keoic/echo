'use client'

import { useMemo, useState } from 'react'
import { useAllocationPlan } from '@/hooks/use-allocation-plan'
import { equityReturnNote } from '@/lib/axis/plan/equity-return'
import { buildDecadePlan, stagesFor, type DecadePhase, type DecadePlan } from '@/lib/axis/plan/decade'
import { MAX_STAGES, type DecadeSettings, type DecadeStage } from '@/lib/axis/plan/decade-stages'
import { DECADE_BLOCKED, DECADE_NOTICE, decadeWarnings, lumpLine, phaseHeadline, phaseNotes, phasePicks, segmentLines, segmentTitle, STAGES_NOTICE } from '@/lib/axis/plan/decade-text'
import { planDisclaimer } from '@/lib/axis/plan/describe'
import { monthsLabel } from '@/lib/axis/guide/scenarios'
import { setDecadeSettings } from '@/lib/db/config'
import { attemptWrite } from '@/lib/db/storage-errors'
import { formatMonthYear } from '@/lib/dates'
import { formatWholeCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AxisMark } from '../axis-mark'
import { Button } from '../button'
import { FinancialCard } from '../card'
import { ScenarioChart } from '../charts/scenario-chart'
import { DecadeExtrasForm, DecadeStageForm } from '../forms/decade-stage-form'
import { ChevronDown } from '../icons'
import { ScreenLoading } from '../loading'
import { SubPageHeader } from '../page-header'
import { CompanionLine, PickBox, PicksFootnote, ProductLine } from '../product-pick'
import { useSheet } from '../sheet'
import type { ScreenProps } from './types'

const money = (cents: number) => formatWholeCurrency(cents / 100)
const linkClass = 'tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline'
const summaryClass = 'flex cursor-pointer list-none items-center justify-between py-2.5 text-[12.5px] font-semibold text-axis-indigo [&::-webkit-details-marker]:hidden'

/**
 * «Tu plan a 10 años»: qué hacer con tu dinero en cada etapa (`plan/decade.ts`). Parte de «Tu plan» de este mes y se
 * recalcula solo con tus datos; lo único que se guarda son las etapas que cambias tú.
 */
export function DecadeScreen({ overview, onNavigate, onBack }: ScreenProps) {
  const result = useAllocationPlan(overview)
  const { open, close } = useSheet()
  const [active, setActive] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const settings = overview?.config?.decade
  const decade = useMemo(() => (result ? buildDecadePlan(result.plan, result.decision, settings) : null), [result, settings])
  if (!overview || !result || !decade) return <ScreenLoading />

  const header = <SubPageHeader title="Tu plan a 10 años" subtitle="Qué hacer con tu dinero en cada etapa" onBack={onBack} />
  if (decade.status === 'blocked') {
    const b = DECADE_BLOCKED[decade.blocker]
    return (
      <div className="space-y-5 px-5 pb-8 pt-3">
        {header}
        <FinancialCard className="space-y-3">
          <p className="text-[15px] font-bold text-grafito">{b.title}</p>
          <p className="text-[13px] font-medium leading-snug text-muted-foreground text-pretty">{b.detail}</p>
          <Button fullWidth onClick={() => onNavigate(b.to)}>
            {b.label}
          </Button>
        </FinancialCard>
      </div>
    )
  }

  const stages = stagesFor(result.plan, result.decision, settings)
  const month = result.decision.context.asOf.slice(0, 7)
  const extra = settings?.extraMonthlyCents ?? 0
  const save = (next: DecadeSettings) => setDecadeSettings(next)
  const saveStages = (next: DecadeStage[]) => save({ extraMonthlyCents: extra, stages: next })
  const editStage = (stage?: DecadeStage) => {
    const others = stages.filter((s) => s.id !== stage?.id)
    open(
      stage ? 'Cambiar etapa' : 'Nueva etapa',
      <DecadeStageForm stage={stage} others={others} month={month} onSave={(s) => saveStages([...others, s])} onRemove={stage ? () => saveStages(others) : undefined} onDone={close} />,
    )
  }
  const editExtras = () =>
    open('Tus extras', <DecadeExtrasForm currentCents={extra} onSave={(cents) => save({ extraMonthlyCents: cents, ...(settings?.stages ? { stages: settings.stages } : {}) })} onDone={close} />)
  const reset = async () => {
    const r = await attemptWrite(() => setDecadeSettings(null))
    setError(r.ok ? null : r.message)
  }

  return (
    <div className="space-y-5 px-5 pb-8 pt-3">
      {header}
      <Summary plan={decade} active={active} onActive={setActive} />

      {decade.phases.map((p, i) => (
        <PhaseCard
            generic={result.plan.generic === true}
          choice={decade.choice}
          key={p.id}
          phase={p}
          prev={decade.phases[i - 1] ?? null}
          index={i}
          extraCents={i === 0 ? extra : 0}
          onEdit={i === 0 ? editExtras : () => editStage(stages.find((s) => s.id === p.id))}
        />
      ))}

      <FinancialCard className="space-y-3">
        <p className="text-[15px] font-bold text-grafito">¿Tu vida será distinta?</p>
        <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
          {decade.assumedStages ? STAGES_NOTICE : 'Añade lo que esperas que cambie: un trabajo, irte de casa, un coche, un hijo. El plan se recalcula.'}
        </p>
        {stages.length < MAX_STAGES && (
          <Button variant="secondary" fullWidth onClick={() => editStage()}>
            Añadir una etapa
          </Button>
        )}
        {settings && (
          <button type="button" onClick={() => void reset()} className={linkClass}>
            Volver a los supuestos de Finax
          </button>
        )}
        {error && (
          <p role="alert" className="text-[12.5px] font-medium text-negative">
            {error}
          </p>
        )}
      </FinancialCard>

      <YearTable plan={decade} />

      <p className="flex gap-2.5 rounded-2xl bg-muted px-4 py-3 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
        <AxisMark size={16} className="mt-0.5 shrink-0" />
        <span>
          {DECADE_NOTICE} {result.plan.equityReturn ? `${equityReturnNote(result.plan.equityReturn)} ` : ''}{planDisclaimer(result.plan)}
        </span>
      </p>
    </div>
  )
}

function Summary({ plan, active, onActive }: { plan: DecadePlan; active: number | null; onActive: (m: number | null) => void }) {
  const at = plan.series[active ?? plan.series.length - 1]
  const warnings = decadeWarnings(plan)
  return (
    <FinancialCard className="space-y-4">
      <div>
        <p className="text-[12px] font-semibold text-muted-foreground">{active === null ? 'En 10 años tendrías unos' : active === 0 ? 'Hoy tienes' : `En ${monthsLabel(active)} tendrías unos`}</p>
        <p className="mt-0.5 text-[26px] font-extrabold leading-tight tabular-nums text-grafito">{money(at.midCents)}</p>
        <p className="mt-0.5 text-[12.5px] font-medium text-muted-foreground tabular-nums text-pretty">
          Si va mal, {money(at.badCents)}; si va bien, {money(at.goodCents)}. En euros de hoy{plan.hasDebts ? ' y descontando tus deudas' : ''}.
        </p>
      </div>
      <ScenarioChart series={plan.series} active={active} onActive={onActive} />
      {plan.assumedStages && (
        <p className="text-[12px] font-medium leading-snug text-muted-foreground text-pretty">La cifra depende sobre todo de los sueldos y gastos futuros, que son supuestos. Lo que toca hacer ahora sí sale de tus datos.</p>
      )}
      {warnings.map((w) => (
        <p key={w} className="rounded-xl bg-negative/8 px-3 py-2 text-[12.5px] font-semibold leading-snug text-negative text-pretty">
          {w}
        </p>
      ))}
    </FinancialCard>
  )
}

function PhaseCard({ generic, phase: p, prev, index, extraCents, choice, onEdit }: { generic: boolean; choice: DecadePlan['choice']; phase: DecadePhase; prev: DecadePhase | null; index: number; extraCents: number; onEdit: () => void }) {
  // Los productos exactos, solo en la cuenta del dueño (lib/access/owner.ts).
  const picks = generic ? [] : phasePicks(p, choice)
  const lump = lumpLine(p)
  const names = (list: typeof picks) => list.map((x) => x.pick.main.name).join(' y ')
  const samePicks = prev !== null && picks.length > 0 && names(phasePicks(prev, choice)) === names(picks)
  return (
    <FinancialCard className="space-y-3">
      <div className="flex gap-3">
        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12.5px] font-bold', index === 0 ? 'bg-axis-indigo text-white' : 'bg-axis-soft text-axis-indigo')}>{index + 1}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-snug text-grafito text-pretty">{p.label}</p>
          <p className="text-[12px] font-medium text-muted-foreground text-pretty">
            De {formatMonthYear(p.from)} a {formatMonthYear(p.to)}
            {p.ageFrom !== null ? ` · desde los ${p.ageFrom} años` : ''}
          </p>
        </div>
      </div>
      <p className="rounded-xl bg-axis-soft px-3 py-2 text-[13px] font-semibold leading-snug text-axis-indigo text-pretty">
        {lump && `${lump} `}
        {phaseHeadline(p, prev)}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ['Ingresas al mes', p.incomeCents],
            ['Gastas al mes', p.spendingCents],
          ] as const
        ).map(([label, cents]) => (
          <div key={label}>
            <p className="text-[12px] font-semibold text-muted-foreground">{label}</p>
            <p className="text-[15px] font-bold tabular-nums text-grafito">{money(cents)}</p>
          </div>
        ))}
      </div>
      <button type="button" onClick={onEdit} className={linkClass}>
        {index > 0 ? 'Cambiar esta etapa' : extraCents > 0 ? `Incluye ${money(extraCents)} de extras: cambiar` : '¿Ganas extras? Añádelos'}
      </button>

      <div className="space-y-2.5 border-t border-border pt-3">
        {p.segments.map((s) => (
          <div key={s.from}>
            <p className="text-[12.5px] font-bold text-grafito">{segmentTitle(s)}</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
              {segmentLines(s).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {samePicks && (
        <p className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
          En el mismo sitio que antes: <span className="font-bold text-grafito">{names(picks)}</span>.
        </p>
      )}
      {picks.length > 0 && !samePicks && (
        <PickBox title="En qué invertir">
          {picks.map((x) => (
            <div key={x.label} className="space-y-1">
              <p className="flex items-baseline justify-between gap-3 text-[11.5px] font-semibold text-muted-foreground">
                <span className="min-w-0">{x.label}</span>
                <span className="whitespace-nowrap tabular-nums">{money(x.cents)}/mes</span>
              </p>
              <ProductLine product={x.pick.main} strong />
              {x.pick.companion && <CompanionLine companion={x.pick.companion} />}
            </div>
          ))}
          <PicksFootnote products={picks.map((x) => x.pick.main)} />
        </PickBox>
      )}

      <ul className="list-disc space-y-1 pl-4 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
        {phaseNotes(p, prev).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p className="flex items-baseline justify-between gap-3 rounded-xl bg-muted px-3 py-2 text-[12.5px] font-semibold text-grafito">
        <span>Al acabar tendrías</span>
        <span className="text-right tabular-nums">
          {money(p.end.midCents)} <span className="font-medium text-muted-foreground">({money(p.investedEndCents)} invertidos)</span>
        </span>
      </p>
    </FinancialCard>
  )
}

function YearTable({ plan }: { plan: DecadePlan }) {
  return (
    <FinancialCard>
      <details className="group">
        <summary className={cn(summaryClass, 'py-0 text-[14px]')}>
          Año a año
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-right text-[12px] tabular-nums">
            <thead className="text-[11px] font-semibold text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 text-left font-semibold">{plan.years[0].age !== null ? 'Desde' : 'Año'}</th>
                <th scope="col" className="px-1.5 font-semibold">Invertir</th>
                <th scope="col" className="px-1.5 font-semibold">Guardar</th>
                <th scope="col" className="px-1.5 font-semibold">Sacar</th>
                <th scope="col" className="pl-1.5 font-semibold">Tendrías</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-semibold text-grafito">
              {plan.years.map((y, i) => (
                <tr key={y.from}>
                  <th scope="row" className="whitespace-nowrap py-2 text-left font-semibold">
                    {y.age !== null ? `${y.age} años` : `Año ${i + 1}`}
                  </th>
                  <td className="whitespace-nowrap px-1.5">{money(y.investCents)}</td>
                  <td className="whitespace-nowrap px-1.5">{money(y.safeCents)}</td>
                  <td className="whitespace-nowrap px-1.5">{y.outCents > 0 ? money(y.outCents) : '—'}</td>
                  <td className="whitespace-nowrap pl-1.5 font-bold">{money(y.endCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">«Guardar» es el colchón, el ahorro seguro y, si las tienes, las deudas caras. Son importes al mes, de media en cada año, y en euros de hoy. «Tendrías» es al acabar ese año.</p>
      </details>
    </FinancialCard>
  )
}
