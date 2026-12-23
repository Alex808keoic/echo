/**
 * Etapas de «Tu plan a 10 años»: los próximos años partidos por lo que cambia en tu vida (estudios, primer trabajo,
 * independizarte). La etapa de ahora sale siempre de tus datos; las siguientes son SUPUESTOS que se dicen en pantalla
 * y que puedes cambiar (se guardan en la configuración: `AppConfig.decade`). Todo en euros de hoy.
 *
 * Solo se proponen etapas cuando la edad o los estudios las justifican. A quien ya trabaja no se le inventa ninguna:
 * las añade él. Referencias (consultadas el 2026-12-23): sueldo neto joven, ~1.190 € al mes (Observatorio de
 * Emancipación del CJE, cierre de 2025, según prensa); habitación en piso compartido, ~430 € (idealista, 1.er trimestre
 * de 2026). Los gastos de estudiante y el gasto total viviendo por tu cuenta son estimaciones nuestras.
 */
import type { ReconciledProfile } from '../profile/types'

export const DECADE_MONTHS = 120
export const STAGE_KINDS = ['study', 'work', 'independent', 'other'] as const
export type StageKind = (typeof STAGE_KINDS)[number]

export interface DecadeStage {
  id: string
  kind: StageKind
  label: string
  /** Mes en que empieza, `YYYY-MM`. */
  from: string
  /** Al mes, en euros de hoy. */
  incomeCents: number
  spendingCents: number
  /** Gasto de una vez al empezar (fianza, muebles…). */
  upfrontCents: number
}

/** Lo que has cambiado tú. Ausente: se usan las etapas propuestas. */
export interface DecadeSettings {
  /** Extras de media al mes ahora (trabajos sueltos, regalos). */
  extraMonthlyCents: number
  /** Ausente: las propuestas. Vacío: ninguna, sigue todo como ahora. */
  stages?: DecadeStage[]
}

export const MAX_STAGES = 8
export const MAX_STAGE_CENTS = 100_000_000
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isCents = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= MAX_STAGE_CENTS

export function isDecadeStage(v: unknown): v is DecadeStage {
  return (
    isRecord(v) &&
    typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 64 &&
    (STAGE_KINDS as readonly unknown[]).includes(v.kind) &&
    typeof v.label === 'string' && v.label.trim().length > 0 && v.label.length <= 60 &&
    typeof v.from === 'string' && MONTH.test(v.from) &&
    isCents(v.incomeCents) && isCents(v.spendingCents) && isCents(v.upfrontCents)
  )
}

export function isDecadeSettings(v: unknown): v is DecadeSettings {
  if (!isRecord(v) || !isCents(v.extraMonthlyCents)) return false
  if (v.stages === undefined) return true
  if (!Array.isArray(v.stages) || v.stages.length > MAX_STAGES || !v.stages.every(isDecadeStage)) return false
  return new Set(v.stages.map((s) => s.id)).size === v.stages.length && new Set(v.stages.map((s) => s.from)).size === v.stages.length
}

/** Meses entre dos `YYYY-MM` (negativo si `to` es anterior). */
export const monthDiff = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7))
export function addMonths(month: string, n: number): string {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** Supuestos de partida, al mes y en céntimos de hoy. */
export const STAGE_DEFAULTS = {
  studyIncome: 30_000,
  studySpending: 25_000,
  workIncome: 120_000,
  workSpending: 50_000,
  /** Una habitación (~430 €) más comida, suministros, transporte y ocio. */
  independentIncome: 130_000,
  independentSpending: 105_000,
  /** Fianza, primer mes y lo básico para la habitación. */
  independentUpfront: 150_000,
} as const
/** Edad al acabar los estudios y al independizarse. La media en España es de unos 30 años: es prudente contar con ello antes. */
const WORK_AGE = 22
const INDEPENDENT_AGE = 25

/** Etapas propuestas según edad y situación; vacío si no hay base para proponer ninguna. */
export function defaultStages(profile: Pick<ReconciledProfile, 'birthDate' | 'adult' | 'work' | 'age'>, asOf: string, now: { incomeCents: number; spendingCents: number }): DecadeStage[] {
  const month = asOf.slice(0, 7)
  const minor = profile.adult === false
  if (!minor && profile.work !== 'student') return []
  const studySpending = Math.max(STAGE_DEFAULTS.studySpending, now.spendingCents)
  const study: DecadeStage = {
    id: 'study', kind: 'study', label: 'Estudias (viviendo en casa)',
    from: addMonths(month, 24),
    incomeCents: Math.max(STAGE_DEFAULTS.studyIncome, now.incomeCents, studySpending), spendingCents: studySpending, upfrontCents: 0,
  }
  // Con fecha de nacimiento, el curso empieza en septiembre del año en que cumples la edad.
  const born = profile.birthDate
  const septemberAt = (age: number) => {
    const year = Number(born!.slice(0, 4)) + age
    return `${year}-09`
  }
  if (born) study.from = septemberAt(18)
  let workFrom = born ? septemberAt(WORK_AGE) : addMonths(minor ? study.from : month, minor ? 48 : 24)
  // Sigues estudiando después de esa edad: se cuenta con un año más.
  if (monthDiff(month, workFrom) <= 0) workFrom = addMonths(month, 12)
  const independentFrom = born && monthDiff(workFrom, septemberAt(INDEPENDENT_AGE)) >= 12 ? septemberAt(INDEPENDENT_AGE) : addMonths(workFrom, 36)
  const work: DecadeStage = {
    id: 'work', kind: 'work', label: 'Primer trabajo (aún en casa)', from: workFrom,
    incomeCents: Math.max(STAGE_DEFAULTS.workIncome, now.incomeCents), spendingCents: Math.max(STAGE_DEFAULTS.workSpending, now.spendingCents), upfrontCents: 0,
  }
  const independent: DecadeStage = {
    id: 'independent', kind: 'independent', label: 'Te independizas (piso compartido)', from: independentFrom,
    incomeCents: Math.max(STAGE_DEFAULTS.independentIncome, now.incomeCents), spendingCents: Math.max(STAGE_DEFAULTS.independentSpending, now.spendingCents), upfrontCents: STAGE_DEFAULTS.independentUpfront,
  }
  return futureStages([...(minor ? [study] : []), work, independent], month)
}

/** Solo las que empiezan dentro de los próximos 10 años, en orden. Una etapa que ya ha empezado son tus datos de ahora. */
export function futureStages(stages: readonly DecadeStage[], month: string): DecadeStage[] {
  return stages
    .filter((s) => {
      const at = monthDiff(month, s.from)
      return at > 0 && at < DECADE_MONTHS
    })
    .sort((a, b) => (a.from < b.from ? -1 : 1))
}
