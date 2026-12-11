/**
 * Resúmenes semanales para la app AXIS (contrato axis.snapshot.v1).
 *
 * Función pura: recibe los datos del dispositivo y devuelve un snapshot por semana
 * (lunes a domingo), desde la primera semana con algún dato hasta la actual. Solo
 * lleva las métricas que el usuario activó: importes agregados, nunca movimientos
 * sueltos, conceptos, notas ni nombres de inversiones.
 */
import { allocateObjectives } from '../finance/objectives'
import { buildWealthSeries, computeLiquidCents } from '../finance/patrimonio'
import { revaluationDeltas } from '../finance/position-values'
import { goalInvestedPool } from '../axis/plan/mix'
import { shiftedISO } from '../dates'
import { inMonth, oneOffTotals, reimbursedExpenses, summarize } from '../finance/summary'
import { isOneOff, type Debt, type Movement, type Objective, type Position } from '../types'
import { SNAPSHOT_SCHEMA, type MetricValue, type MonthlyHabitual, type Snapshot, type SnapshotGoal } from './contract'
import type { FinaxMetric } from './sharing'

export interface SnapshotInput {
  data: {
    initialBalanceCents: number
    movements: Movement[]
    positions: Position[]
    objectives: Objective[]
    debts: Debt[]
  }
  metrics: readonly FinaxMetric[]
  /** Hoy, `YYYY-MM-DD`. */
  today: string
  generatedAt: string
  appVersion: string
}

/** Lunes de la semana de `iso` (`YYYY-MM-DD`), sin que la zona horaria lo mueva de día. */
export function mondayOf(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
  return shiftedISO(iso, -weekday)
}

function sum(list: readonly Movement[]): number {
  return list.reduce((total, m) => total + m.amountCents, 0)
}

function weekMetrics(weekStart: string, input: SnapshotInput, reimbursed: ReadonlyMap<string, number>): Partial<Record<FinaxMetric, MetricValue>> {
  const { data, today } = input
  const weekEnd = shiftedISO(weekStart, 6)
  const isCurrent = weekStart === mondayOf(today)
  const inWeek = data.movements.filter((m) => m.date >= weekStart && m.date <= weekEnd)
  const expenses = inWeek.filter((m) => m.type === 'gasto')
  const owned = data.positions.filter((p) => p.date <= weekEnd)

  const all: Record<FinaxMetric, () => MetricValue> = {
    income_cents: () => ({ value: sum(inWeek.filter((m) => m.type === 'ingreso')) }),
    expense_cents: () => ({ value: sum(expenses) }),
    // Como el mes (`monthlyHabitual`): lo que te devolvieron de un gasto no es gasto tuyo. Sin restarlo, AXIS veía 60 € a la semana
    // en noviembre cuando el mes decía 28 € (D-035 de AXIS).
    expense_habitual_cents: () => ({ value: Math.max(0, sum(expenses.filter((m) => !isOneOff(m))) - expenses.reduce((t, m) => t + (isOneOff(m) ? 0 : reimbursed.get(m.id) ?? 0), 0)) }),
    wealth_cents: () => {
      // La misma curva que la gráfica de patrimonio: su último punto dentro de la semana.
      const points = buildWealthSeries(data.initialBalanceCents, data.movements, data.positions, today).filter((p) => p.date <= weekEnd)
      return { value: points.length > 0 ? points[points.length - 1].cents : data.initialBalanceCents }
    },
    invested_value_cents: () => ({
      value: owned.reduce(
        (total, p) => total + p.investedCents + revaluationDeltas(p, today).reduce((acc, d) => (d.date <= weekEnd ? acc + d.cents : acc), 0),
        0,
      ),
    }),
    // Las deudas solo guardan lo que queda hoy: en semanas pasadas no hay dato.
    debt_cents: () => ({ value: isCurrent ? data.debts.reduce((total, d) => total + d.balanceCents, 0) : null }),
    movements_count: () => ({ value: inWeek.length }),
  }

  const metrics: Partial<Record<FinaxMetric, MetricValue>> = {}
  for (const key of input.metrics) metrics[key] = all[key]()
  return metrics
}

/** Los objetivos tal como los ve Finax hoy (mismo reparto que la pantalla). Solo van en la semana actual. */
function currentGoals(input: SnapshotInput): SnapshotGoal[] {
  const { data, today } = input
  const liquid = computeLiquidCents(data.initialBalanceCents, data.movements, data.positions)
  return allocateObjectives(data.objectives, liquid, goalInvestedPool(data.positions, today)).items.map((item) => {
    const target = Math.max(0, item.objective.targetCents)
    return {
      id: item.objective.id,
      title: item.objective.name.slice(0, 120) || 'Objetivo',
      progress: target > 0 ? Math.min(1, Math.round((item.allocatedCents / target) * 100) / 100) : 0,
      target,
      ...(item.objective.targetDate ? { deadline: item.objective.targetDate } : {}),
      status: item.status === 'achieved' ? 'completed' : 'active',
    }
  })
}

function firstWeek(input: SnapshotInput): string {
  const dates = [...input.data.movements.map((m) => m.date), ...input.data.positions.map((p) => p.date)].filter((d) => d <= input.today)
  return mondayOf(dates.length > 0 ? dates.reduce((a, b) => (a < b ? a : b)) : input.today)
}

/** Días de la semana (hasta hoy) con al menos un movimiento, en orden. */
function movementDaysOf(movements: readonly Movement[], weekStart: string, today: string): string[] {
  const end = shiftedISO(weekStart, 6)
  return [...new Set(movements.map((m) => m.date).filter((d) => d >= weekStart && d <= end && d <= today))].sort()
}

/** Meses que viajan en `monthlyHabitual`: el actual y los 12 anteriores. */
const HABITUAL_MONTHS = 13
/** Empezar a apuntar a partir de este día deja el primer mes incompleto (como `PARTIAL_MONTH_FROM_DAY` del plan). */
const PARTIAL_FROM_DAY = 8

/**
 * Lo habitual de cada mes natural (D-029 de AXIS): ingresos y gastos sin lo puntual (`isOneOff`) ni lo que te
 * devolvieron de un gasto (`reimbursedExpenses`), la misma regla que usa Finax para su gasto habitual. AXIS
 * resta, divide entre 4 y lo compara con tus meses anteriores. Un mes sin movimientos no viaja: es falta de datos.
 */
export function monthlyHabitualOf(movements: readonly Movement[], today: string): MonthlyHabitual[] {
  const current = today.slice(0, 7)
  const past = movements.filter((m) => m.date <= today)
  if (past.length === 0) return []
  const first = past.reduce((a, b) => (a.date < b.date ? a : b)).date
  const reimbursed = reimbursedExpenses(past)
  const keys = [...new Set(past.map((m) => m.date.slice(0, 7)))].sort().slice(-HABITUAL_MONTHS)
  return keys.map((month) => {
    const inPeriod = inMonth([...past], month)
    const total = summarize(inPeriod)
    const oneOff = oneOffTotals(inPeriod, reimbursed)
    return {
      month,
      incomeCents: Math.max(0, total.incomeCents - oneOff.incomeCents),
      expenseCents: Math.max(0, total.expenseCents - oneOff.expenseCents),
      complete: month < current,
      ...(month === first.slice(0, 7) && Number(first.slice(8, 10)) >= PARTIAL_FROM_DAY ? { partial: true as const } : {}),
    }
  })
}

export function buildWeeklySnapshots(input: SnapshotInput): Snapshot[] {
  const current = mondayOf(input.today)
  const reimbursed = reimbursedExpenses(input.data.movements.filter((m) => m.date <= input.today))
  const snapshots: Snapshot[] = []
  for (let week = firstWeek(input); week <= current; week = shiftedISO(week, 7)) {
    snapshots.push({
      schema: SNAPSHOT_SCHEMA,
      app: 'finax',
      appVersion: input.appVersion,
      weekStart: week,
      complete: shiftedISO(week, 6) < input.today,
      generatedAt: input.generatedAt,
      metrics: weekMetrics(week, input, reimbursed),
      goals: week === current ? currentGoals(input) : [],
      // La gráfica de patrimonio de Finax, punto por punto, para que AXIS dibuje exactamente la misma.
      ...(week === current && input.metrics.includes('wealth_cents')
        ? { wealthSeries: buildWealthSeries(input.data.initialBalanceCents, input.data.movements, input.data.positions, input.today) }
        : {}),
      // Los días de esta semana con algo apuntado, sin cantidades: Mentax marca sola su tarea de apuntar los gastos (D-028 de AXIS).
      ...(week === current && input.metrics.includes('movements_count') ? { movementDays: movementDaysOf(input.data.movements, week, input.today) } : {}),
      // Lo habitual de cada mes, para la nota de Dinero en AXIS (D-029). Solo si se comparten ingresos y gastos.
      ...(week === current && input.metrics.includes('income_cents') && input.metrics.includes('expense_cents')
        ? { monthlyHabitual: monthlyHabitualOf(input.data.movements, input.today) }
        : {}),
    })
  }
  return snapshots
}
