'use client'

import { useState, type ReactNode } from 'react'
import { formatCents } from '@/lib/money'
import { PERIODS, type PeriodId } from '@/lib/finance/summary'
import { useSlidingIndicator } from '../use-sliding-indicator'
import { seriesDelta } from '@/lib/finance/patrimonio'
import { useAllocationPlan } from '@/hooks/use-allocation-plan'
import { useMonthReview, usePlanChecklist } from '@/hooks/use-plan-checklist'
import { formatDayHeading, todayISO } from '@/lib/dates'
import { dueReminders } from '@/lib/reminders'
import { useLiveQuery } from 'dexie-react-hooks'
import { dismissRecurringHint, getLastBackupAt, getRecurringHintDismissedAt } from '@/lib/db/meta'
import { useRecurring } from '@/hooks/use-recurring'

/** Días al principio del mes en los que Inicio anuncia la revisión del mes anterior. */
const REVIEW_NOTICE_DAYS = 10
import { planHeadline } from '@/lib/axis/plan/describe'
import { Wordmark } from '../wordmark'
import { IconButton, SectionHeader } from '../page-header'
import { UserIcon, ArrowUp, ArrowDown, ChevronRight } from '../icons'
import { EvolutionChart, seriesForRange } from '../charts/evolution-chart'
import { AxisCard } from '../axis-card'
import { AxisMark } from '../axis-mark'
import { GoalCard } from '../goal-card'
import { FinancialCard } from '../card'
import { TransactionRow } from '../transaction-row'
import { MOVEMENT_DETAIL_TITLE, MovementDetail } from '../forms/movement-detail'
import { EmptyState } from '../empty-state'
import { Button } from '../button'
import { ScreenLoading } from '../loading'
import { useSheet } from '../sheet'
import { Onboarding, ONBOARDING_TITLE } from '../forms/onboarding'
import { RecurringForm } from '../forms/recurring-form'
import { RecurringPending } from '../recurring-pending'
import { ObjectiveForm } from '../forms/objective-form'
import { WALLET_TITLE, WalletSheet } from '../forms/wallet-sheet'
import { cn } from '@/lib/utils'
import type { ScreenProps } from './types'

export function HomeScreen({ overview, onNavigate }: ScreenProps) {
  const [range, setRange] = useState<PeriodId>('1A')
  const plan = useAllocationPlan(overview)
  const checklist = usePlanChecklist(plan?.plan, plan?.decision.context.objectives, overview?.positions)
  const review = useMonthReview(overview?.axisSnapshot, plan?.plan, checklist)
  const lastBackupAt = useLiveQuery(getLastBackupAt, [], undefined)
  const fixed = useRecurring()
  const hintDismissedAt = useLiveQuery(getRecurringHintDismissedAt, [], undefined)
  const today = todayISO()
  const created = overview ? [...overview.movements, ...overview.positions].map((r) => r.createdAt).concat(overview.config ? [overview.config.configuredAt] : []) : []
  // Los primeros días del mes, la revisión del anterior se anuncia en Inicio.
  const showReview = review && Number(todayISO().slice(8, 10)) <= REVIEW_NOTICE_DAYS
  const reminders =
    overview && plan
      ? dueReminders({
          today,
          checklist: checklist ? { items: checklist.items.length, done: checklist.doneCount } : null,
          hasRecurringIncome: (plan.decision.profile.fields.recurringIncomes?.length ?? 0) > 0,
          incomeThisMonth: plan.decision.context.flows.current.incomeCents,
          positionsUpdatedAt: overview.positions.map((p) => p.updatedAt),
          // Mientras carga la fecha de la última copia, no se avisa.
          firstDataAt: lastBackupAt === undefined || created.length === 0 || overview.config?.demo ? null : Math.min(...created),
          lastBackupAt: lastBackupAt ?? null,
          hasLastYearData: overview.movements.some((m) => m.date.startsWith(String(Number(today.slice(0, 4)) - 1))),
        })
      : []
  const { open, close } = useSheet()

  if (!overview) return <ScreenLoading />

  // Quien ya usaba Finax antes de los fijos (o se saltó ese paso): una tarjeta que se puede cerrar.
  const showFixedHint = !overview.isEmpty && !overview.config?.demo && fixed?.recurring.length === 0 && hintDismissedAt === null

  const delta = seriesDelta(seriesForRange(overview.series, range))
  // El primero del reparto que aún no está cubierto; si no, el primero de la lista.
  const items = overview.objectivesAllocation.items
  const firstGoal = items.find((i) => i.status === 'in-progress') ?? items[0]

  /*
   * Las piezas de Inicio, una vez. El móvil las pone en una columna; el ordenador, en un
   * panel que se entiende de un vistazo (patrimonio y plan arriba, tres cifras debajo).
   */
  const settings = (
    <IconButton label="Ajustes" onClick={() => onNavigate('ajustes')}>
      <UserIcon className="h-5 w-5" />
    </IconButton>
  )

  const demoNote = overview.config?.demo ? (
    <p className="rounded-2xl border border-axis-violet/20 bg-axis-soft px-4 py-2.5 text-[12px] font-semibold text-axis-indigo">
      Datos de demostración: no son datos financieros reales.
    </p>
  ) : null

  const patrimonio = (
    <button type="button" onClick={() => onNavigate('dinero')} aria-label="Ver tu dinero" className="block w-full text-left">
      <p className="text-[13px] font-medium text-muted-foreground">Tu patrimonio</p>
      <p className="mt-1 text-[38px] font-extrabold leading-none tracking-tight text-grafito tabular-nums lg:text-[44px]">
        {formatCents(overview.patrimonioCents)}
      </p>
      {delta ? (
        <p className={cn('mt-2 flex items-center gap-1 text-[13px] font-semibold', delta.cents >= 0 ? 'text-finax-dark' : 'text-negative')}>
          {delta.cents >= 0 ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
          {/* En euros: un % sobre un saldo inicial pequeño se leería como rentabilidad. */}
          {formatCents(delta.cents, true)}
          <span className="font-medium text-muted-foreground">en el periodo</span>
        </p>
      ) : (
        <p className="mt-2 text-[13px] font-medium text-muted-foreground">
          {overview.config ? 'Sin variación registrada en el periodo' : 'Configura tu saldo inicial para empezar'}
        </p>
      )}
    </button>
  )

  const wallet = !overview.isEmpty ? (
    <button
      type="button"
      onClick={() => open(WALLET_TITLE, <WalletSheet />)}
      className="mt-3 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-muted/60 px-4 py-2.5 text-left text-[12.5px] font-medium text-muted-foreground transition-opacity active:opacity-70"
    >
      <span className="whitespace-nowrap">
        Tarjeta <span className="font-bold text-grafito tabular-nums">{formatCents(overview.wallets.bankCents)}</span>
      </span>
      <span className="whitespace-nowrap">
        Efectivo <span className="font-bold text-grafito tabular-nums">{formatCents(overview.wallets.cashCents)}</span>
      </span>
      <ChevronRight className="ml-auto h-4 w-4 shrink-0" />
    </button>
  ) : null

  const empty = (
    <EmptyState
      title="Aquí empieza tu historia"
      description="Indica tu saldo inicial y registra tu primer movimiento."
      action={<Button onClick={() => open(ONBOARDING_TITLE, <Onboarding />)}>Empezar</Button>}
    />
  )

  const chart = (className: string) => <EvolutionChart series={overview.series} range={range} className={className} />
  const periodTabs = <PeriodTabs range={range} onChange={setRange} />

  // Una sola voz: lo que AXIS te dice en Inicio es tu plan del mes.
  const axisCard = (
    <AxisCard
      title="AXIS · Tu plan del mes"
      text={plan ? planHeadline(plan.plan, plan.decision.context.objectives) : 'Preparando tu plan…'}
      onClick={() => onNavigate('plan')}
      extra={
        <>
          {showReview && <span className="mt-1 block text-[12px] font-semibold text-axis-indigo">Revisión de {review.label} lista</span>}
          {checklist && checklist.items.length > 0 && (
            <span className="mt-1 block text-[12px] font-medium text-muted-foreground tabular-nums">
              Tu decisión del mes: {checklist.doneCount} de {checklist.items.length} hechas
            </span>
          )}
        </>
      }
    />
  )

  const reminderList =
    reminders.length > 0 ? (
      <ul className="space-y-2" aria-label="Recordatorios">
        {reminders.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onNavigate(r.to)}
              className="flex w-full items-center gap-3 rounded-2xl bg-axis-soft px-4 py-3 text-left text-[13px] font-semibold leading-snug text-axis-indigo transition-opacity active:opacity-70"
            >
              <span className="min-w-0 flex-1 text-pretty">{r.text}</span>
              <ChevronRight className="h-4 w-4 shrink-0" />
            </button>
          </li>
        ))}
      </ul>
    ) : null

  const pending = fixed ? <RecurringPending pending={fixed.pending} onSeeAll={() => onNavigate('fijos')} /> : null

  const fixedHint = showFixedHint ? (
    <FinancialCard className="space-y-3">
      <div>
        <p className="text-[15px] font-bold text-grafito">¿Tienes ingresos o gastos fijos?</p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
          Tu nómina, el alquiler, las suscripciones… Apúntalos una vez y te los propondremos cada vez que toquen, para confirmarlos con un toque.
        </p>
      </div>
      <div className="flex gap-2">
        <Button className="flex-1 px-4 py-2.5 text-[13px]" onClick={() => open('Nuevo fijo', <RecurringForm onDone={close} />)}>
          Añadir un fijo
        </Button>
        <Button variant="ghost" className="px-4 py-2.5 text-[13px] text-muted-foreground" onClick={() => void dismissRecurringHint()}>
          Ahora no
        </Button>
      </div>
    </FinancialCard>
  ) : null

  const goal = firstGoal ? (
    <GoalCard item={firstGoal} onClick={() => open('Editar objetivo', <ObjectiveForm objective={firstGoal.objective} onDone={close} />)} />
  ) : (
    <div className="flex items-center justify-between gap-3">
      <p className="text-[13px] font-medium text-muted-foreground text-pretty">Todavía no tienes objetivos. Define para qué ahorras.</p>
      <Button variant="secondary" className="shrink-0 px-4 py-2 text-[12.5px]" onClick={() => open('Nuevo objetivo', <ObjectiveForm onDone={close} />)}>
        Crear
      </Button>
    </div>
  )

  const recent = overview.movements.slice(0, 5)

  const income = formatCents(overview.today.incomeCents, true)
  const expense = formatCents(-overview.today.expenseCents, true)

  return (
    <>
      {/* Móvil: una columna. */}
      <div className="space-y-6 px-5 pb-8 pt-3 lg:hidden">
        <div className="flex items-center justify-between">
          <Wordmark />
          {settings}
        </div>
        {demoNote}
        <section>
          {patrimonio}
          {wallet}
        </section>
        {overview.isEmpty ? (
          empty
        ) : (
          <>
            {chart('h-[150px] w-full')}
            {periodTabs}
          </>
        )}
        {axisCard}
        {reminderList}
        {pending}
        {fixedHint}
        <section>
          <SectionHeader title="Tus objetivos" actionLabel="Ver todos" onAction={() => onNavigate('objetivos')} />
          <FinancialCard>{goal}</FinancialCard>
        </section>
        <section>
          <h2 className="mb-3 text-[17px] font-bold tracking-tight text-grafito">Resumen de hoy</h2>
          <FinancialCard>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-[19px] font-bold text-finax-dark tabular-nums">{income}</p>
                <p className="mt-0.5 text-[12px] font-medium text-muted-foreground">Ingresos</p>
              </div>
              <div className="border-l border-border pl-4">
                <p className="text-[19px] font-bold text-negative tabular-nums">{expense}</p>
                <p className="mt-0.5 text-[12px] font-medium text-muted-foreground">Gastos</p>
              </div>
            </div>
          </FinancialCard>
        </section>
      </div>

      {/*
        Ordenador: un panel. Arriba lo que más importa (cuánto tienes y su evolución, y tu plan
        del mes); debajo, tres cifras del mismo tamaño; los avisos, al lado del plan.
      */}
      <div className="hidden px-5 pb-6 pt-3 lg:block">
        <div className="flex items-center justify-between">
          <h1 className="text-[30px] font-extrabold leading-tight tracking-tight text-grafito">Inicio</h1>
          {overview.config?.demo && (
            <span className="rounded-full bg-axis-soft px-3 py-1.5 text-[12px] font-semibold text-axis-indigo">Datos de demostración</span>
          )}
        </div>

        <div className="mt-6 grid grid-cols-12 gap-5">
          <FinancialCard className="col-span-8 p-6">
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">{patrimonio}</div>
              {!overview.isEmpty && <div className="w-[340px] shrink-0 pt-1">{periodTabs}</div>}
            </div>
            {overview.isEmpty ? <div className="mt-4">{empty}</div> : chart('mt-6 h-[230px] w-full')}
            {wallet}
          </FinancialCard>

          {/* A la derecha, de arriba abajo: el plan de AXIS (ocupa lo que sobra), avisos y tu objetivo. */}
          <div className="col-span-4 row-span-2 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => onNavigate('plan')}
              className="flex flex-1 flex-col rounded-3xl border border-axis-violet/15 bg-axis-soft p-6 text-left transition-colors hover:bg-[#e7eaff]"
            >
              <span className="flex items-center gap-2.5">
                <AxisMark size={32} />
                <span className="text-[13px] font-bold text-axis-indigo">AXIS · Tu plan del mes</span>
              </span>
              <span className="mt-5 block text-[20px] font-bold leading-snug tracking-tight text-grafito text-pretty">
                {plan ? planHeadline(plan.plan, plan.decision.context.objectives) : 'Preparando tu plan…'}
              </span>
              {showReview && <span className="mt-3 block text-[13px] font-semibold text-axis-indigo">Revisión de {review.label} lista</span>}
              <span className="mt-auto block pt-6">
                {checklist && checklist.items.length > 0 && (
                  <>
                    <span className="flex items-baseline justify-between text-[12.5px] font-medium text-muted-foreground tabular-nums">
                      Tu decisión del mes
                      <span className="font-bold text-grafito">
                        {checklist.doneCount} de {checklist.items.length}
                      </span>
                    </span>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/70">
                      <span className="block h-full rounded-full bg-axis-violet" style={{ width: `${Math.round((checklist.doneCount / checklist.items.length) * 100)}%` }} />
                    </span>
                  </>
                )}
                <span className="mt-4 flex items-center gap-1 text-[13px] font-bold text-axis-indigo">
                  Ver tu plan
                  <ChevronRight className="h-4 w-4" />
                </span>
              </span>
            </button>
            {reminderList}
            {pending}
            <FinancialCard>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[13px] font-medium text-muted-foreground">Tu objetivo</p>
                <button type="button" onClick={() => onNavigate('objetivos')} className="text-[12.5px] font-semibold text-finax-dark hover:underline">
                  Ver todos
                </button>
              </div>
              {goal}
            </FinancialCard>
          </div>

          <div className="col-span-8 grid grid-cols-2 gap-5">
            <DeskTile label="Ingresos de hoy" value={income} tone="text-finax-dark" />
            <DeskTile label="Gastos de hoy" value={expense} tone="text-negative" />
          </div>

          {/* Lo último apuntado, sin salir de Inicio: en el móvil se ve en Movimientos. */}
          {recent.length > 0 && (
            <FinancialCard className="col-span-12 px-6">
              <SectionHeader title="Últimos movimientos" actionLabel="Ver todos" onAction={() => onNavigate('movimientos')} />
              {recent.map((m) => (
                <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_112px] items-center gap-4">
                  <TransactionRow
                    movement={m}
                    fixedName={fixed?.recurring.find((r) => r.id === m.recurringId)?.name}
                    onClick={() => open(MOVEMENT_DETAIL_TITLE, <MovementDetail movement={m} onDone={close} />)}
                  />
                  <span className="text-right text-[13px] font-medium text-muted-foreground">{formatDayHeading(m.date).replace(/ \d{4}$/, '')}</span>
                </div>
              ))}
            </FinancialCard>
          )}

          {fixedHint && <div className="col-span-12">{fixedHint}</div>}
        </div>
      </div>
    </>
  )
}

/** Una cifra del panel del ordenador: la etiqueta pequeña y el valor grande. */
function DeskTile({ label, value, tone }: { label: string; value: ReactNode; tone: string }) {
  return (
    <FinancialCard>
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      <p className={cn('mt-2 text-[28px] font-extrabold leading-none tracking-tight tabular-nums', tone)}>{value}</p>
    </FinancialCard>
  )
}

/** Periodos de la gráfica de Inicio, con el verde deslizándose de uno a otro. */
function PeriodTabs({ range, onChange }: { range: PeriodId; onChange: (range: PeriodId) => void }) {
  const { containerRef, style, animate } = useSlidingIndicator<HTMLDivElement>(range)
  return (
    <div ref={containerRef} className="relative isolate flex items-center justify-between gap-1.5">
      <span
        aria-hidden
        className={cn('pointer-events-none absolute inset-y-0 left-0 z-10 rounded-full bg-finax-dark', animate && 'slide-indicator')}
        style={style}
      />
      {PERIODS.map((p) => {
        const active = p.id === range
        return (
          <button
            key={p.id}
            onClick={() => onChange(p.id)}
            aria-pressed={active}
            data-active={active}
            className={cn(
              'relative flex-1 rounded-full py-2 text-[12px] font-semibold transition-colors duration-200 after:absolute after:inset-x-0 after:-inset-y-1',
              active ? 'text-white' : 'bg-muted text-muted-foreground',
            )}
          >
            <span className="relative z-20">{p.id}</span>
          </button>
        )
      })}
    </div>
  )
}
