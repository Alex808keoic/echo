/**
 * Fase 4 — «Esto cambia tu plan así»: aplica los cambios de una nota (`note-impact.ts`) a una COPIA de tus datos
 * y recalcula la decisión, el plan, la proyección y el reparto ideal con las reglas de siempre. Nada se guarda:
 * solo enseña qué sube, qué baja y qué pasa con el ahorro y la inversión del mes. Pura y determinista.
 *
 * Lo que guarda «Aceptar» (`lib/db/note-impact.ts`) produce exactamente estos mismos datos, así que el plan que
 * se ve después es el de la vista previa.
 */
import { buildFinancialContext, type FinancialSnapshot } from '../context'
import { decide } from '../core/decision'
import { formatCents } from '../../money'
import { activeInOrder } from '../../finance/objectives'
import type { AxisMemory, ProfileFactEntry } from '../types'
import type { Movement, Objective } from '../../types'
import { buildAllocationPlan, isCushionObjective, monthlyInvestCents, type AllocationPlan } from './allocation'
import { describeStep } from './describe'
import { idealSplit, type IdealSplit } from './ideal-split'
import { projectWealth } from './projection'
import type { EquityReturn } from './equity-return'
import type { InflationRef } from './inflation'
import type { NoteChange } from './note-impact'

export const PREVIEW_YEARS = 10

export interface NoteSide {
  plan: AllocationPlan
  savingsCents: number | null
  spendingCents: number | null
  investCents: number
  liquidCents: number
  cushionTargetCents: number | null
  projectionCents: number | null
  /** Objetivos con fecha que no llegan a tiempo con tu ahorro. */
  lateObjectives: string[]
  firstStep: string
  split: IdealSplit
}

export type RowTone = 'good' | 'bad' | 'neutral'

export interface PreviewRow {
  label: string
  before: string
  after: string
  direction: 'up' | 'down' | 'same'
  tone: RowTone
}

export interface NotePreview {
  before: NoteSide
  after: NoteSide
  /** Qué cambia en tu plan (ahorro e inversión del mes siempre; el resto, solo si cambia). */
  rows: PreviewRow[]
  /** Reparto ideal de tu patrimonio: solo las partes que cambian. */
  splitRows: PreviewRow[]
  /** Lo del mes, en una frase. */
  headline: string
  /** Avisos: objetivos que dejarían de llegar, primer paso nuevo. */
  notes: string[]
}

const NOTE_ID = 'note-change'

/**
 * Los objetivos activos en el orden en que quedan con los cambios: un gasto cercano (`first`) y «pasa a ser lo
 * primero» van delante, pero detrás del «Fondo de emergencia» si es el primero; el resto, al final. Devuelve los
 * objetivos con `priority` 1..n (los conseguidos, igual que estaban). `newGoal` crea el objetivo nuevo.
 */
export function orderWithChanges(objectives: readonly Objective[], changes: readonly NoteChange[], newGoal: (c: Extract<NoteChange, { kind: 'goal' }>) => Objective): Objective[] {
  const active = activeInOrder([...objectives])
  const achieved = objectives.filter((o) => !active.includes(o))
  const front = () => (active[0] && isCushionObjective(active[0]) ? 1 : 0)
  for (const c of changes) {
    if (c.kind === 'goal') {
      const goal = newGoal(c)
      if (c.first) active.splice(front(), 0, goal)
      else active.push(goal)
    } else if (c.kind === 'first-goal') {
      const from = active.findIndex((o) => o.id === c.objectiveId)
      if (from < 0) continue
      const [moved] = active.splice(from, 1)
      active.splice(front(), 0, moved)
    }
  }
  return [...active.map((o, i) => ({ ...o, priority: i + 1 })), ...achieved]
}

/** Aplica los cambios a una copia de tus datos y de los hechos de tu perfil. */
export function applyNoteChanges(snapshot: FinancialSnapshot, memory: AxisMemory | null, changes: readonly NoteChange[], now: number): { snapshot: FinancialSnapshot; memory: AxisMemory | null } {
  const extra: Movement[] = []
  const adjustments = [...(snapshot.planAdjustments ?? [])]
  let facts: ProfileFactEntry[] = [...(memory?.profileFacts ?? [])]
  changes.forEach((c, i) => {
    if (c.kind === 'expense') extra.push({ id: `${NOTE_ID}-${i}`, type: 'gasto', amountCents: c.cents, date: c.date, category: c.category, motivo: c.motivo, puntual: true, createdAt: now, updatedAt: now })
    if (c.kind === 'income') extra.push({ id: `${NOTE_ID}-${i}`, type: 'ingreso', amountCents: c.cents, date: c.date, category: 'Otros', motivo: c.motivo, puntual: true, createdAt: now, updatedAt: now })
    if (c.kind === 'monthly') adjustments.push(c.adjustment)
    if (c.kind === 'fact') facts = [...facts.filter((f) => f.fact.kind !== c.fact.kind), { id: `${NOTE_ID}-${i}`, updatedAt: now, fact: c.fact }]
  })
  const touchesOrder = changes.some((c) => c.kind === 'goal' || c.kind === 'first-goal')
  const objectives = touchesOrder
    ? orderWithChanges(snapshot.objectives, changes, (c) => ({ id: `${NOTE_ID}-goal`, name: c.name, targetCents: c.cents, targetDate: c.targetDate, currentCents: 0, createdAt: now, updatedAt: now }))
    : snapshot.objectives
  const factsChanged = changes.some((c) => c.kind === 'fact')
  return {
    snapshot: { ...snapshot, movements: [...snapshot.movements, ...extra], objectives, ...(adjustments.length > 0 ? { planAdjustments: adjustments } : {}) },
    memory: factsChanged ? { ...(memory ?? {}), profileFacts: facts } : memory,
  }
}

function side(snapshot: FinancialSnapshot, memory: AxisMemory | null, asOf: string, inflation: InflationRef, equityReturn?: EquityReturn | null): NoteSide {
  const ctx = buildFinancialContext(snapshot, asOf)
  const decision = decide({ context: ctx, ...(memory ? { memory } : {}) })
  const plan = buildAllocationPlan(decision, { inflation, equityReturn })
  const savings = plan.monthly?.savingsCents ?? null
  const late = ctx.objectives
    .filter((o) => o.status === 'in-progress' && o.monthsLeft !== undefined && o.monthsLeft > 0 && o.requiredMonthlyCents !== undefined)
    .filter((o) => plan.status !== 'ready' || savings === null || (o.requiredMonthlyCents ?? 0) > Math.max(0, savings))
    .map((o) => o.name)
  return {
    plan,
    savingsCents: savings,
    spendingCents: plan.monthly?.spendingCents ?? null,
    investCents: monthlyInvestCents(plan),
    liquidCents: ctx.wealth.liquidCents,
    cushionTargetCents: plan.cushion?.targetCents ?? null,
    projectionCents: projectWealth(plan, ctx, PREVIEW_YEARS, inflation)?.midCents ?? null,
    lateObjectives: late,
    firstStep: plan.steps[0] ? describeStep(plan.steps[0], plan, ctx.objectives).title : 'Tu plan está al día',
    split: idealSplit(plan, decision),
  }
}

const money = (cents: number | null) => (cents === null ? '—' : formatCents(cents))

function row(label: string, before: number | null, after: number | null, upIs: RowTone, fmt: (n: number | null) => string = money): PreviewRow {
  const direction = before === null || after === null || before === after ? 'same' : after > before ? 'up' : 'down'
  const flip: Record<RowTone, RowTone> = { good: 'bad', bad: 'good', neutral: 'neutral' }
  return { label, before: fmt(before), after: fmt(after), direction, tone: direction === 'same' ? 'neutral' : direction === 'up' ? upIs : flip[upIs] }
}

export function previewNoteChanges(input: { snapshot: FinancialSnapshot; memory: AxisMemory | null; changes: readonly NoteChange[]; asOf: string; equityReturn?: EquityReturn | null; inflation: InflationRef; now?: number }): NotePreview {
  const { snapshot, memory, changes, asOf, inflation } = input
  const now = input.now ?? Date.now()
  const before = side(snapshot, memory, asOf, inflation, input.equityReturn)
  const applied = applyNoteChanges(snapshot, memory, changes, now)
  const after = side(applied.snapshot, applied.memory, asOf, inflation, input.equityReturn)

  const always = [row('Ahorro al mes', before.savingsCents, after.savingsCents, 'good'), row('Inversión al mes', before.investCents, after.investCents, 'neutral')]
  const optional = [
    row('Gasto habitual al mes', before.spendingCents, after.spendingCents, 'bad'),
    row('Dinero líquido hoy', before.liquidCents, after.liquidCents, 'good'),
    row('Colchón (meta)', before.cushionTargetCents, after.cushionTargetCents, 'neutral'),
    row(`Patrimonio en ${PREVIEW_YEARS} años`, before.projectionCents, after.projectionCents, 'good'),
  ].filter((r) => r.before !== r.after)
  const rows = [...always, ...optional]

  const splitRows: PreviewRow[] = []
  if (before.split.kind === 'ready' && after.split.kind === 'ready') {
    const b = before.split
    const a = after.split
    const keys = [...new Set([...b.parts.map((p) => p.key), ...a.parts.map((p) => p.key)])]
    for (const key of keys) {
      const pb = b.parts.find((p) => p.key === key)
      const pa = a.parts.find((p) => p.key === key)
      const r = row((pa ?? pb)!.label, pb?.pct ?? 0, pa?.pct ?? 0, 'neutral', (n) => `${n ?? 0} %`)
      if (r.direction !== 'same') splitRows.push(r)
    }
  }

  const notes: string[] = []
  const newlyLate = after.lateObjectives.filter((n) => !before.lateObjectives.includes(n))
  if (newlyLate.length > 0) notes.push(`${newlyLate.map((n) => `«${n}»`).join(', ')} no llegaría${newlyLate.length === 1 ? '' : 'n'} a tiempo con lo que ahorras: tu plan te dirá cuánto falta.`)
  if (after.firstStep !== before.firstStep) notes.push(`Lo primero de tu plan pasaría a ser: ${after.firstStep}.`)

  const headline =
    after.plan.status === 'blocked'
      ? `Tu plan se pararía en «${after.firstStep}» hasta que vuelva a sobrarte algo.`
      : after.savingsCents === null
        ? 'Tu plan aún no sabe cuánto ahorras al mes: el cambio se nota en lo que tienes hoy y en tus objetivos.'
        : `Este mes ahorrarías ${formatCents(Math.max(0, after.savingsCents))} (ahora ${money(before.savingsCents === null ? null : Math.max(0, before.savingsCents))}) e invertirías ${formatCents(after.investCents)} (ahora ${formatCents(before.investCents)}).`

  return { before, after, rows, splitRows, headline, notes }
}
