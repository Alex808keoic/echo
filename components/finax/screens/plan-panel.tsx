'use client'

import { useAllocationPlan } from '@/hooks/use-allocation-plan'
import { useMonthReview, usePlanChecklist, type PlanChecklist } from '@/hooks/use-plan-checklist'
import type { MonthReview, ReviewVerdict } from '@/lib/axis/plan/review'
import type { SleeveKey } from '@/lib/axis/plan/mix'
import { useSheet } from '../sheet'
import { ChevronDown, ChevronRight } from '../icons'
import { MovementDetail, MOVEMENT_DETAIL_TITLE } from '../forms/movement-detail'
import { ObjectiveForm } from '../forms/objective-form'
import { DebtForm } from '../forms/debt-form'
import { InitialBalanceForm } from '../forms/initial-balance-form'
import { PositionForm } from '../forms/position-form'
import { monthsUntil, type AllocationPlan } from '@/lib/axis/plan/allocation'
import { describeStep, forecastCaption, planDisclaimer, planSegments, SLEEVE_EXPLANATION, type SegmentKind, type StepAction } from '@/lib/axis/plan/describe'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { FinancialCard } from '../card'
import { Button } from '../button'
import { useCushionActions } from '../cushion-actions'
import { stepPicks } from '@/lib/axis/guide/picks'
import { stepReasons } from '@/lib/axis/plan/why'
import { AxisMark } from '../axis-mark'
import { PickBody, PickBox, PicksFootnote } from '../product-pick'
import type { ScreenProps } from './types'
import { useState, type ReactNode } from 'react'
import { FilterTabs } from '../filter-tabs'
import { Row, RowGroup } from '../row-list'
import { equityReturnNote } from '@/lib/axis/plan/equity-return'
import { NET_FEE_PCT, projectWealth, PROJECTION_YEARS, type ProjectionYears } from '@/lib/axis/plan/projection'
import { TAX_NOTICE, whoPaysTax } from '@/lib/axis/plan/tax'
import { inflationFrom, inflationPhrase } from '@/lib/axis/plan/inflation'
import type { FinancialContext } from '@/lib/axis/types'
import { useLiveQuery } from 'dexie-react-hooks'
import { listUserMemories } from '@/lib/db/axis-memories'
import { listPlanChecks } from '@/lib/db/plan-checks'
import { investPot } from '@/lib/axis/plan/pot'
import { ProfileForm } from '../forms/profile-form'
import { PROFILE_QUESTIONS } from '@/lib/axis/profile/questionnaire'
import { UpdateValuesForm } from '../forms/update-values-form'
import { useMarketSignals } from '@/hooks/use-market-signals'
import { MarketSignalsCard } from '../market-signals-card'
import { UpcomingCard } from '../upcoming-card'
import { InvestHabitCard } from '../invest-habit-card'
import { UPDATE_INVESTMENTS_ID, type ChecklistTarget } from '@/lib/axis/plan/checklist'
import type { Position } from '@/lib/types'
import { reviewYear, yearsWithData } from '@/lib/axis/plan/year-review'
import { todayISO } from '@/lib/dates'
import type { FinancialOverview } from '@/hooks/use-financial-overview'
import type { UserMemory } from '@/lib/axis/chat/types'

const PROFILE_KINDS = new Set<string>(PROFILE_QUESTIONS.map((q) => q.id))
/** Hasta este mes (incluido), el resumen que se enseña primero es el del año anterior. */
const LAST_YEAR_UNTIL_MONTH = 3

const SEGMENT_COLOR: Record<SegmentKind, string> = {
  cushion: 'bg-finax-dark',
  'short-term': 'bg-axis-violet',
  'long-term': 'bg-axis-blue',
  'long-term-bonds': 'bg-axis-indigo',
  'long-term-risky': 'bg-negative',
  objectives: 'bg-finax',
  debt: 'bg-grafito',
}

/** Lo que comparten «Plan» y «Cómo vas»: el plan, la lista del mes, la revisión y las señales del mercado. */
function usePlanData(overview: ScreenProps['overview']) {
  const result = useAllocationPlan(overview)
  const checklist = usePlanChecklist(result?.plan, result?.decision.context.objectives, overview?.positions)
  const review = useMonthReview(overview?.axisSnapshot, result?.plan, checklist)
  const memories = useLiveQuery(listUserMemories, [], undefined)
  const market = useMarketSignals(overview, result?.plan)
  return { result, checklist, review, memories, market }
}

function Preparing() {
  return (
    <FinancialCard>
      <p className="text-[13.5px] font-medium leading-snug text-muted-foreground">Preparando tu plan…</p>
    </FinancialCard>
  )
}

/** Título de sección: pequeño y discreto, para ordenar sin competir con las tarjetas. */
function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-1">
      <h2 className="text-[12px] font-bold uppercase tracking-[0.08em] text-muted-foreground">{children}</h2>
      {aside}
    </div>
  )
}

function Disclaimer({ plan }: { plan: AllocationPlan }) {
  return (
    <p className="flex gap-2.5 rounded-2xl bg-muted px-4 py-3 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
      <AxisMark size={16} className="mt-0.5 shrink-0" />
      <span>{planDisclaimer(plan)}</span>
    </p>
  )
}

/**
 * «Plan»: qué hacer este mes con lo que ahorras (`buildAllocationPlan`). Es la
 * pestaña principal de AXIS y la única recomendación que da. Calculado en el
 * dispositivo, sin IA ni mercado. Las únicas escrituras son crear el «Fondo de
 * emergencia» o ponerlo el primero, siempre con confirmación.
 *
 * Orden (2026-12-11): primero «Este mes» (cifras, lo que hay que hacer y los avisos) y después «Paso a paso»
 * (el detalle). En el ordenador, cada bloque en su columna; el seguimiento vive en «Cómo vas».
 */
export function PlanPanel({ overview, onNavigate }: Pick<ScreenProps, 'overview' | 'onNavigate'>) {
  const { result, checklist, memories, market } = usePlanData(overview)
  const cushion = useCushionActions()
  const { open: openSheet, close: closeSheet } = useSheet()
  if (!result || !overview || memories === undefined) return <Preparing />
  const { plan, decision } = result
  const objectives = decision.context.objectives

  const act = (kind: StepAction) => {
    switch (kind) {
      case 'create-spend-goal': {
        const s = plan.steps.find((x) => x.kind === 'create-spend-goal')
        if (s?.kind !== 'create-spend-goal') return
        return openSheet('Nuevo objetivo', <ObjectiveForm initial={{ name: s.name, target: String(s.suggestedCents / 100), ...(s.targetDate ? { date: s.targetDate } : {}) }} onDone={closeSheet} />)
      }
      case 'move-cash':
        return onNavigate('dinero')
      case 'create-cushion':
        return cushion.createCushion(plan.cushion?.targetCents ?? 0)
      case 'move-cushion-first':
        return cushion.moveCushionFirst(plan.cushion?.objectiveId ?? '')
      case 'raise-cushion': {
        const raise = plan.steps.find((s) => s.kind === 'raise-cushion')
        return raise?.kind === 'raise-cushion' ? cushion.raiseCushion(raise.objectiveId, raise.suggestedCents) : undefined
      }
      case 'answer-profile':
        return openSheet('Tu perfil', <ProfileForm memories={memories} onDone={closeSheet} />)
      case 'register-data':
        return onNavigate('movimientos')
      case 'review-spending':
        return onNavigate('estadisticas')
      case 'review-money':
        return onNavigate('dinero')
      case 'review-objectives':
        return onNavigate('objetivos')
      case 'review-memories':
        return onNavigate('memoria')
      case 'review-debts':
        return onNavigate('deudas')
      case 'review-investments':
        return onNavigate('inversiones')
    }
  }

  return (
    <div className="space-y-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
      <section aria-label="Este mes" className="space-y-3">
        <SectionTitle>Este mes</SectionTitle>
        {plan.monthly && <MonthlySummary plan={plan} />}
        <UpcomingCard snapshot={overview.axisSnapshot} plan={plan} decision={decision} />
        {checklist && checklist.items.length > 0 && <MonthChecklist checklist={checklist} overview={overview} memories={memories} onNavigate={onNavigate} />}
        <InvestHabitCard plan={plan} positions={overview.positions} memories={memories} minor={decision.profile.fields.adult === false} />
        {checklist && !checklist.checkedIn && <MonthCheckIn checklist={checklist} memories={memories} onSimulate={() => onNavigate('simulador')} />}
        {market.signals.length > 0 && <MarketSignalsCard signals={market.signals} onDebts={() => onNavigate('deudas')} />}
        <RowGroup title="Y después">
          <Row title="Tu plan a 10 años" description="Qué hacer en cada etapa: cuánto invertir, cuándo bajar y cuánto tendrías." onClick={() => onNavigate('decada')} />
          {!plan.generic && <Row title="Qué podría pasar" description="Si suben los tipos, si cae la bolsa…: qué supondría para ti y qué haría." onClick={() => onNavigate('hipotesis')} />}
        </RowGroup>
      </section>

      <section aria-label="Paso a paso" className="space-y-3">
        <SectionTitle aside={<span className="text-[12px] font-semibold text-muted-foreground tabular-nums">{plan.steps.length === 1 ? '1 paso' : `${plan.steps.length} pasos`}</span>}>
          Paso a paso
        </SectionTitle>
        <ol className="space-y-3">
          {plan.steps.map((step, i) => (
            <li key={`${step.kind}-${i}`}>
              <StepCard step={step} index={i} plan={plan} objectives={objectives} fields={decision.profile.fields} onAction={act} />
            </li>
          ))}
        </ol>
        <Disclaimer plan={plan} />
      </section>
    </div>
  )
}

/**
 * «Cómo vas»: el seguimiento, separado de lo que hay que hacer. La revisión del mes pasado, lo que AXIS lee en tus
 * números (explicación, nunca otra recomendación), cómo podría crecer tu patrimonio y el resumen del año.
 */
export function ProgressPanel({ overview, onNavigate, insight }: Pick<ScreenProps, 'overview' | 'onNavigate'> & { insight: ReactNode }) {
  const { result, review, memories, market } = usePlanData(overview)
  if (!result || !overview || memories === undefined) return <Preparing />
  const { plan, decision } = result
  return (
    <div className="space-y-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
      <section aria-label="Tu situación" className="space-y-3">
        <SectionTitle>Tu situación</SectionTitle>
        {review && <MonthReviewCard review={review} onStats={() => onNavigate('estadisticas')} />}
        {insight}
      </section>
      <section aria-label="Hacia delante" className="space-y-3">
        <SectionTitle>Hacia delante</SectionTitle>
        <ProjectionCard
          plan={plan}
          context={decision.context}
          safeRatePct={market.safeRatePct}
          longHorizon={decision.profile.fields.horizon === 'long'}
          adulthoodDate={decision.profile.fields.age && decision.profile.fields.age.years < 18 ? decision.profile.fields.age.adulthoodDate : undefined}
          taxPayer={whoPaysTax(decision.profile.fields)}
        />
        <YearReviewCard overview={overview} plan={plan} memories={memories} onStats={() => onNavigate('estadisticas')} />
        <Disclaimer plan={plan} />
      </section>
    </div>
  )
}

const SLEEVE_COLOR: Record<SleeveKey, string> = { 'global-equity': 'bg-axis-blue', bonds: 'bg-axis-indigo', risky: 'bg-negative' }

/**
 * Un paso del plan. A la vista: qué hacer, el aviso si lo hay, el reparto en una línea por parte y el botón. Dentro
 * de «¿Por qué?»: las razones y qué es cada parte del reparto.
 */
function StepCard({
  step,
  index,
  plan,
  objectives,
  fields,
  onAction,
}: {
  step: AllocationPlan['steps'][number]
  index: number
  plan: AllocationPlan
  objectives: FinancialContext['objectives']
  fields: Parameters<typeof stepReasons>[2]
  onAction: (kind: StepAction) => void
}) {
  const view = describeStep(step, plan, objectives)
  const why = stepReasons(step, plan, fields)
  const hasMix = (step.kind === 'invest-long-term' || step.kind === 'idle-money' || step.kind === 'invest-goal-money' || step.kind === 'invest-for-goals') && step.mix.length > 0
  // Tras una caída fuerte, lo que se invierte ya (la mitad del dinero parado).
  const mix = hasMix ? (step.kind === 'idle-money' && step.boost ? step.boost.mix : step.mix) : []
  const picks = stepPicks(step, plan)
  // Si un paso anterior ya ha explicado estos mismos productos, basta con nombrarlos.
  const names = picks.map((p) => p.pick.main.name)
  const sameAs = picks.length === 0 ? -1 : plan.steps.slice(0, index).findIndex((s) => stepPicks(s, plan).map((p) => p.pick.main.name).join('|') === names.join('|'))
  const perMonth = step.kind === 'invest-long-term' || step.kind === 'invest-for-goals'
  return (
    <FinancialCard className="space-y-3">
      <div className="flex gap-3">
        <span
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12.5px] font-bold',
            index === 0 ? 'bg-axis-indigo text-white' : 'bg-axis-soft text-axis-indigo',
          )}
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-[14.5px] font-bold leading-snug text-grafito text-pretty">{view.title}</p>
          {view.detail && <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">{view.detail}</p>}
        </div>
      </div>
      {view.warning && <p className="rounded-xl bg-negative/8 px-3 py-2 text-[12.5px] font-semibold leading-snug text-negative text-pretty">{view.warning}</p>}
      {view.note && <p className="rounded-xl bg-axis-soft px-3 py-2 text-[12.5px] font-semibold leading-snug text-axis-indigo text-pretty">{view.note}</p>}
      {mix.length > 0 && (
        <ul className="divide-y divide-border rounded-xl bg-muted px-3">
          {mix.map((p) => (
            <li key={p.key} className="flex items-center justify-between gap-3 py-2 text-[12.5px] font-semibold text-grafito">
              <span className="flex min-w-0 items-center gap-2">
                <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', SLEEVE_COLOR[p.key])} />
                <span className="min-w-0">{p.label}</span>
                <span className="text-muted-foreground tabular-nums">{p.pct} %</span>
              </span>
              <span className="whitespace-nowrap font-bold tabular-nums">
                {formatCents(p.cents)}
                {perMonth ? '/mes' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {sameAs >= 0 && (
        <PickBox title={`${picks.length === 1 ? 'El mismo producto' : 'Los mismos productos'} que en el paso ${sameAs + 1}`}>
          <p className="text-[12.5px] font-bold leading-snug text-grafito text-pretty">{names.join(' y ')}</p>
        </PickBox>
      )}
      {picks.length > 0 && sameAs < 0 && (
        <PickBox title="Cuál elegiría">
          {picks.map((p) => (
            <div key={p.label} className="space-y-1">
              <p className="flex items-baseline justify-between gap-3 text-[11.5px] font-semibold text-muted-foreground">
                <span className="min-w-0">{p.label}</span>
                <span className="whitespace-nowrap tabular-nums">
                  {formatCents(p.cents)}
                  {perMonth ? '/mes' : ''}
                </span>
              </p>
              <PickBody pick={p.pick} />
            </div>
          ))}
          <PicksFootnote products={picks.map((p) => p.pick.main)} />
        </PickBox>
      )}
      {(why.length > 0 || mix.length > 0) && (
        <details className="group rounded-xl border border-border px-3">
          <summary className="flex cursor-pointer list-none items-center justify-between py-2.5 text-[12.5px] font-semibold text-axis-indigo [&::-webkit-details-marker]:hidden">
            ¿Por qué?
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-2.5 pb-3">
            {why.length > 0 && (
              <ul className="list-disc space-y-1 pl-4 text-[12px] font-medium leading-snug text-grafito/80 text-pretty">
                {why.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {mix.map((p) => (
              <p key={p.key} className="text-[12px] font-medium leading-snug text-grafito/80 text-pretty">
                <span className="font-bold text-grafito">{p.label}:</span> {SLEEVE_EXPLANATION[p.key]}
              </p>
            ))}
          </div>
        </details>
      )}
      {view.action && (
        <Button variant={index === 0 ? 'primary' : 'secondary'} fullWidth onClick={() => onAction(view.action!.kind)}>
          {view.action.label}
        </Button>
      )}
    </FinancialCard>
  )
}

const POSITION_NAME: Record<SleeveKey, string> = { 'global-equity': 'Renta variable global', bonds: 'Renta fija', risky: 'Parte arriesgada' }

/**
 * «Tu decisión del mes»: el plan como lista de cosas que hacer, marcables. Marcar no mueve dinero. Si un paso es
 * revisar algo concreto, tocar su texto lleva a ese dato (2026-12-11); la casilla solo marca.
 */
function MonthChecklist({ checklist, overview, memories, onNavigate }: { checklist: PlanChecklist; overview: FinancialOverview; memories: UserMemory[]; onNavigate: ScreenProps['onNavigate'] }) {
  const { open, close } = useSheet()
  const { items, done, doneCount, toggle } = checklist
  // Lo apartado para invertir y lo marcado como invertido sin apuntar (2026-12-12): Finax lleva la cuenta por ti.
  const months = useLiveQuery(listPlanChecks, [], undefined)
  const pot = months ? investPot(months, overview.positions.map((p) => p.date), todayISO().slice(0, 7)) : null
  const register = (sleeve: SleeveKey, cents: number, name?: string) =>
    open('Añadir inversión', <PositionForm initial={{ name: name ?? POSITION_NAME[sleeve], investedCents: cents, assetType: sleeve }} onDone={close} />)
  const go = (t: ChecklistTarget) => {
    switch (t.kind) {
      case 'screen':
        return onNavigate(t.screen)
      case 'movement': {
        const m = overview.movements.find((x) => x.id === t.id)
        return m ? open(MOVEMENT_DETAIL_TITLE, <MovementDetail movement={m} onDone={close} />) : onNavigate('movimientos')
      }
      case 'objective': {
        const o = overview.objectives.find((x) => x.id === t.id)
        return o ? open('Editar objetivo', <ObjectiveForm objective={o} onDone={close} />) : onNavigate('objetivos')
      }
      case 'debt': {
        const d = overview.debts.find((x) => x.id === t.id)
        return d ? open('Editar deuda', <DebtForm debt={d} onDone={close} />) : onNavigate('deudas')
      }
      case 'position': {
        const p = overview.positions.find((x) => x.id === t.id)
        return p ? open('Editar inversión', <PositionForm position={p} onDone={close} />) : onNavigate('inversiones')
      }
      case 'initial-balance':
        return open('Saldo inicial', <InitialBalanceForm currentCents={overview.config?.initialBalanceCents} submitLabel="Guardar" onDone={close} />)
      case 'profile':
        return open('Tu perfil', <ProfileForm memories={memories} onDone={close} />)
    }
  }
  return (
    <FinancialCard className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-bold text-grafito">Tu decisión del mes</p>
        <p className="whitespace-nowrap text-[12px] font-semibold text-muted-foreground tabular-nums">
          {doneCount} de {items.length} hechas
        </p>
      </div>
      <ul className="-my-1.5">
        {items.map((item) => {
          const checked = done.has(item.id)
          // Este paso lo marca Finax al apuntar el valor de todas tus inversiones este mes.
          const auto = item.id === UPDATE_INVESTMENTS_ID
          const textClass = cn('text-[13.5px] font-semibold leading-snug text-pretty', checked ? 'text-muted-foreground line-through' : 'text-grafito')
          return (
            <li key={item.id} className="space-y-1">
              {item.target ? (
                <div className="flex items-start gap-3 py-2.5">
                  <input
                    type="checkbox"
                    aria-label={`Hecho: ${item.text}`}
                    checked={checked}
                    onChange={() => void toggle(item.id)}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-finax"
                  />
                  <button type="button" onClick={() => go(item.target!)} className="group flex min-w-0 flex-1 items-start justify-between gap-2 text-left">
                    <span className={cn(textClass, 'underline-offset-2 group-hover:underline')}>{item.text}</span>
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-axis-indigo" />
                  </button>
                </div>
              ) : (
                <label className="flex cursor-pointer items-start gap-3 py-2.5">
                  <input type="checkbox" checked={checked} disabled={auto} onChange={() => void toggle(item.id)} className="mt-0.5 h-4 w-4 shrink-0 accent-finax" />
                  <span className={textClass}>{item.text}</span>
                </label>
              )}
              {item.product && !checked && <p className="ml-7 select-text break-words pb-1.5 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">Elegiría: {item.product}</p>}
              {auto && !checked && (
                <button type="button" onClick={() => open('Actualizar valores', <UpdateValuesForm positions={overview.positions} onDone={close} />)} className="tap ml-7 pb-2 text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
                  Actualizar valores
                </button>
              )}
              {checked && item.invest && (
                <button type="button" onClick={() => register(item.invest!.sleeve, item.invest!.cents, item.invest!.name)} className="tap ml-7 text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
                  Apuntarlo en Inversiones
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {pot && pot.cents > 0 && (
        <p className="rounded-xl bg-muted px-3 py-2 text-[12.5px] font-semibold leading-snug text-grafito text-pretty">
          {pot.cents >= pot.goalCents
            ? `Llevas ${formatCents(pot.cents)} apartados para invertir: ya puedes invertirlos de una vez y apuntarlo en Inversiones.`
            : `Llevas ${formatCents(pot.cents)} apartados para invertir (de ${formatCents(pot.goalCents)}). Cuando llegues, inviértelos de una vez.`}
        </p>
      )}
      {pot && pot.unrecorded.length > 0 && (
        <div className="space-y-1 rounded-xl bg-axis-soft px-3 py-2">
          <p className="text-[12.5px] font-semibold leading-snug text-grafito text-pretty">
            Marcaste que invertías en {pot.unrecorded.map(monthName).join(', ')}, pero no hay ninguna inversión apuntada desde entonces. Apúntala para que tu plan sepa que ese dinero ya no está quieto.
          </p>
          <button type="button" onClick={() => onNavigate('inversiones')} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
            Ir a Inversiones
          </button>
        </div>
      )}
      <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">Marcar un paso no mueve dinero: es para que lleves la cuenta. Los que tienen flecha te llevan al dato que hay que revisar.</p>
    </FinancialCard>
  )
}

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** «2026-11» → «noviembre» */
const monthName = (key: string) => MONTH_NAMES[Number(key.slice(5, 7)) - 1] ?? key

const VERDICT: Record<ReviewVerdict, { label: string; className: string }> = {
  'on-track': { label: 'Según el plan', className: 'bg-finax-soft text-finax-dark' },
  partial: { label: 'En parte', className: 'bg-axis-soft text-axis-indigo' },
  'off-track': { label: 'Fuera del plan', className: 'bg-negative/8 text-negative' },
}

/** Revisión del mes anterior: lo que pasó frente a lo que decía el plan. */
function MonthReviewCard({ review, onStats }: { review: MonthReview; onStats: () => void }) {
  const v = VERDICT[review.verdict]
  return (
    <FinancialCard className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-bold text-grafito">Revisión de {review.label}</p>
        <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-bold', v.className)}>{v.label}</span>
      </div>
      <ul className="list-disc space-y-1 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        {review.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="rounded-xl bg-muted px-3 py-2 text-[12.5px] font-semibold leading-snug text-grafito text-pretty">{review.next}</p>
      {review.verdict !== 'on-track' && (
        <button type="button" onClick={onStats} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
          Ver en qué se fue el dinero
        </button>
      )}
      {review.usesCurrentPlan && (
        <p className="text-[11.5px] font-medium leading-snug text-muted-foreground">No había plan guardado de ese mes: se compara con lo que propone tu plan ahora.</p>
      )}
    </FinancialCard>
  )
}

/** Una vez al mes: ¿ha cambiado algo que deba cambiar tu plan? Lo respondido se guarda solo para no volver a preguntar este mes. */
function MonthCheckIn({ checklist, memories, onSimulate }: { checklist: PlanChecklist; memories: UserMemory[]; onSimulate: () => void }) {
  const { open, close } = useSheet()
  const reviewProfile = () =>
    open(
      'Tu perfil',
      <ProfileForm
        memories={memories}
        onDone={() => {
          close()
          void checklist.checkIn()
        }}
      />,
    )
  return (
    <FinancialCard className="space-y-3">
      <div>
        <p className="text-[15px] font-bold text-grafito">¿Ha cambiado algo este mes?</p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
          Un cambio de trabajo o de sueldo, un gasto nuevo, otros plazos, o cómo llevas el riesgo. Tu plan es tan bueno como lo que sabe de ti.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" fullWidth onClick={() => void checklist.checkIn()}>
          Nada
        </Button>
        <Button fullWidth onClick={reviewProfile}>
          Revisar perfil
        </Button>
      </div>
      <button type="button" onClick={onSimulate} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
        ¿Un cambio que aún no ha pasado? Pruébalo en «¿Y si…?»
      </button>
    </FinancialCard>
  )
}

/** Resumen del año (el anterior hasta marzo; después, lo que va de año), con lo que conviene hacer. */
function YearReviewCard({ overview, plan, memories, onStats }: { overview: FinancialOverview; plan: AllocationPlan; memories: UserMemory[]; onStats: () => void }) {
  const { open, close } = useSheet()
  const today = todayISO()
  const years = yearsWithData(overview.movements).slice(0, 3)
  const lastYear = String(Number(today.slice(0, 4)) - 1)
  const preferred = Number(today.slice(5, 7)) <= LAST_YEAR_UNTIL_MONTH && years.includes(lastYear) ? lastYear : years[0]
  const [year, setYear] = useState<string | undefined>(undefined)
  const shown = year && years.includes(year) ? year : preferred
  if (!shown) return null
  const answers = memories.filter((m) => m.fact && PROFILE_KINDS.has(m.fact.kind))
  const r = reviewYear({
    snapshot: overview.axisSnapshot,
    year: shown,
    asOf: today,
    inflation: plan.inflation ?? inflationFrom(null),
    profileAnsweredAt: answers.length > 0 ? Math.max(...answers.map((m) => m.updatedAt)) : null,
  })
  if (!r) return null
  return (
    <FinancialCard className="space-y-3">
      <div>
        <p className="text-[15px] font-bold text-grafito">{r.partial ? `Tu ${r.year} hasta ahora` : `Tu ${r.year}`}</p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground">Resumen del año, con {r.months === 1 ? '1 mes' : `${r.months} meses`} de datos.</p>
      </div>
      {years.length > 1 && <FilterTabs options={years} value={shown} onChange={setYear} size="sm" />}
      <ul className="list-disc space-y-1 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        {r.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <div className="space-y-1.5 rounded-xl bg-muted px-3 py-2.5">
        <p className="text-[12.5px] font-bold text-grafito">{r.partial ? 'Para lo que queda de año' : 'Para el año que viene'}</p>
        <ul className="list-disc space-y-1 pl-4 text-[12px] font-medium leading-snug text-grafito/85 text-pretty">
          {r.next.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" fullWidth onClick={onStats}>
          Ver tus gastos
        </Button>
        <Button variant={r.profileStale ? 'primary' : 'secondary'} fullWidth onClick={() => open('Tu perfil', <ProfileForm memories={memories} onDone={close} />)}>
          {r.profileStale ? 'Repetir perfil' : 'Ver perfil'}
        </Button>
      </div>
    </FinancialCard>
  )
}

const YEAR_LABEL = (y: number) => `${y} años`

/** «Cómo podría crecer tu patrimonio»: proyección ilustrativa del plan frente a dejarlo todo quieto. */
const ADULT_LABEL = 'A tus 18'

function ProjectionCard({ plan, context, safeRatePct, longHorizon, adulthoodDate, taxPayer }: { plan: AllocationPlan; context: FinancialContext; safeRatePct: number | null; longHorizon: boolean; adulthoodDate?: string; taxPayer: string | null }) {
  // Empieza por el plazo que importa: tus 18 si eres menor (2026-12-12); si no, 5 años si dijiste que necesitarás el dinero antes (2026-11-11, QA).
  const [choice, setChoice] = useState<ProjectionYears | 'adult'>(adulthoodDate ? 'adult' : longHorizon ? 10 : 5)
  const toAdult = adulthoodDate && adulthoodDate > context.asOf ? monthsUntil(context.asOf, adulthoodDate) / 12 : null
  const years = choice === 'adult' && toAdult !== null ? toAdult : choice === 'adult' ? 5 : choice
  const inflation = plan.inflation ?? inflationFrom(null)
  // El ahorro seguro crece con lo que paga hoy (tipo del BCE vigente); sin dato, con el supuesto de la Guía.
  const p = projectWealth(plan, context, years, inflation, safeRatePct ?? undefined)
  const options = [...(toAdult !== null ? [ADULT_LABEL] : []), ...PROJECTION_YEARS.map(YEAR_LABEL)]
  const label = choice === 'adult' && toAdult !== null ? ADULT_LABEL : YEAR_LABEL(typeof choice === 'number' ? choice : 5)
  if (!p) return null
  const row = (label: string, cents: number, strong = false) => (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[12.5px] font-medium text-grafito/80">{label}</span>
      <span className={cn('whitespace-nowrap tabular-nums', strong ? 'text-[16px] font-bold text-grafito' : 'text-[13px] font-semibold text-grafito')}>{formatCents(cents)}</span>
    </div>
  )
  return (
    <FinancialCard className="space-y-3">
      <div>
        <p className="text-[15px] font-bold text-grafito">Cómo podría crecer tu patrimonio</p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">Con lo que tienes hoy y siguiendo este plan cada mes.</p>
      </div>
      <FilterTabs options={options} value={label} onChange={(l) => setChoice(l === ADULT_LABEL ? 'adult' : (Number(l.split(' ')[0]) as ProjectionYears))} size="sm" />
      <div className="space-y-1.5">
        {row('Si va mal', p.badCents)}
        {row('Normal', p.midCents, true)}
        {row('Si va bien', p.goodCents)}
      </div>
      {p.taxCents > 0 && (
        <div className="space-y-1.5 rounded-xl bg-finax-soft px-3 py-2.5">
          {row('Normal, limpio para ti', p.netCents, true)}
          <p className="text-[11.5px] font-medium leading-snug text-grafito/80 text-pretty">
            Quitando una comisión del {String(NET_FEE_PCT).replace('.', ',')} % al año y unos {formatCents(p.taxCents)} de impuestos por lo ganado.
          </p>
          <details className="text-[11.5px] font-medium leading-snug text-grafito/80">
            <summary className="cursor-pointer font-semibold text-finax-dark">¿Cómo se calculan los impuestos?</summary>
            <p className="mt-1 text-pretty">
              {TAX_NOTICE}
              {taxPayer ? ` ${taxPayer}` : ''}
            </p>
          </details>
        </div>
      )}
      <div className="space-y-1.5 rounded-xl bg-muted px-3 py-2.5">
        {row('Normal, en euros de hoy', p.midTodayCents)}
        {row('Todo quieto en la cuenta, en euros de hoy', p.stillTodayCents)}
        <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
          Habrías puesto {formatCents(p.contributedCents)}. Quieto en la cuenta seguiría siendo esa cifra, pero con {inflationPhrase(inflation)} compraría menos: eso es lo que muestra «en euros de hoy».
        </p>
      </div>
      <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
        Es una aproximación con supuestos generales, no una previsión: las tres primeras cifras van sin comisiones ni impuestos, y el dinero líquido no crece.{safeRatePct !== null ? ` El ahorro seguro, al ${String(safeRatePct).replace('.', ',')} % que paga hoy el BCE.` : ''} «Si va mal» y «si va bien» son 1 de cada 10 casos por abajo y por arriba.{plan.equityReturn ? ` ${equityReturnNote(plan.equityReturn)}` : ''}
      </p>
    </FinancialCard>
  )
}

/** Ahorro y gasto habituales y, si hay reparto, la barra con cómo se divide el ahorro. */
function MonthlySummary({ plan }: { plan: AllocationPlan }) {
  const monthly = plan.monthly!
  const segments = planSegments(plan)
  const total = segments.reduce((t, s) => t + s.cents, 0)
  return (
    <FinancialCard className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-[12px] font-semibold text-muted-foreground">Ahorras al mes</p>
          <p className="mt-0.5 whitespace-nowrap text-[18px] font-bold tabular-nums text-grafito">{formatCents(monthly.savingsCents)}</p>
        </div>
        <div>
          <p className="text-[12px] font-semibold text-muted-foreground">Para gastar</p>
          <p className="mt-0.5 whitespace-nowrap text-[18px] font-bold tabular-nums text-grafito">{formatCents(monthly.spendingCents)}</p>
        </div>
      </div>
      <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">
        {monthly.forecast
          ? forecastCaption(plan)
          : `Lo habitual en tus últimos ${monthly.months} meses completos, sin lo puntual.`}
        {!monthly.forecast && monthly.recurringIncomeCents !== undefined &&
          ` Tu ingreso previsto (${formatCents(monthly.recurringIncomeCents)} al mes) no se suma: mandan tus datos registrados.`}
      </p>
      {total > 0 && (
        <div className="space-y-2">
          <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={segments.map((s) => `${s.label}: ${formatCents(s.cents)}`).join(', ')}>
            {segments.map((s) => (
              <span key={s.kind} className={cn('h-full', SEGMENT_COLOR[s.kind])} style={{ width: `${(s.cents / total) * 100}%` }} />
            ))}
          </div>
          <ul className="space-y-1">
            {segments.map((s) => (
              <li key={s.kind} className="flex items-center justify-between gap-3 text-[12.5px] font-medium text-grafito/80">
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', SEGMENT_COLOR[s.kind])} />
                  {s.label}
                </span>
                <span className="whitespace-nowrap font-semibold tabular-nums text-grafito">{formatCents(s.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </FinancialCard>
  )
}
