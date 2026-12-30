/**
 * Perfil estructurado del usuario (fase 2 · bloque 2).
 *
 * Un `MemoryFact` es un hecho TIPADO ligado a una memoria aceptada por el
 * usuario (`UserMemory.fact`). Nunca se infiere del texto libre: o la
 * memoria trae un hecho válido, o no aporta nada al perfil. `UserProfile` es
 * la vista DERIVADA de esos hechos (un valor por clase, el más reciente):
 * nunca se persiste, se recalcula siempre a partir de las memorias.
 *
 * El perfil es contexto para decidir (umbrales y preferencias), no fuente
 * de verdad financiera: no contiene ni sustituye cifras del FinancialContext.
 */
import type { IncomeCategory } from '../../types'

export const HORIZONS = ['short', 'medium', 'long'] as const
/** < 2 años · 2–5 años · > 5 años. */
export type Horizon = (typeof HORIZONS)[number]

export const RISK_ATTITUDES = ['conservative', 'balanced', 'dynamic'] as const
export type RiskAttitude = (typeof RISK_ATTITUDES)[number]

/** Situación laboral (cuestionario de perfil): cambia el tamaño del colchón. */
export const WORK_SITUATIONS = ['employee', 'self-employed', 'student', 'unemployed', 'retired'] as const
export type WorkSituation = (typeof WORK_SITUATIONS)[number]

/** Experiencia invirtiendo (cuestionario de perfil): sin experiencia, no hay parte arriesgada. */
export const INVESTING_EXPERIENCE = ['none', 'some', 'experienced'] as const
export type InvestingExperience = (typeof INVESTING_EXPERIENCE)[number]

/**
 * Capacidad de asumir pérdidas (cuestionario de perfil), distinta de cómo las
 * llevarías (`riskAttitude`): `low` = una caída obligaría a cambiar tus planes.
 */
export const LOSS_CAPACITIES = ['low', 'high'] as const
export type LossCapacity = (typeof LOSS_CAPACITIES)[number]

/**
 * Cuando llegue la fecha en que dices que necesitarás tu dinero, cuánto gastarás de verdad (2026-12-12, revisión como
 * asesor: «a los 18 quiero gastar algo, pero la mayor parte seguirá invertida»). Con «una parte» o «casi nada», lo que
 * se invierte es a largo plazo: la parte para gastar va a un objetivo con fecha (ver `reconcileProfile`).
 */
export const SPEND_AT_HORIZON = ['most', 'part', 'little'] as const
export type SpendAtHorizon = (typeof SPEND_AT_HORIZON)[number]

/** Solo para menores: a nombre de quién estarán sus inversiones (cambia los avisos, nunca los importes). */
export const INVEST_ACCOUNTS = ['own', 'parents'] as const
export type InvestAccount = (typeof INVEST_ACCOUNTS)[number]

/** Dónde comprará sus inversiones (2026-12-23): decide qué productos puede comprar y cuánto cuesta cada compra. */
export const INVEST_PLATFORMS = ['myinvestor', 'trade-republic', 'bank', 'broker', 'undecided'] as const
export type InvestPlatform = (typeof INVEST_PLATFORMS)[number]

/** Qué bolsa mundial quiere: con países emergentes, solo desarrollados o la que salga mejor. */
export const WORLD_SCOPES = ['whole', 'developed', 'any'] as const
export type WorldScope = (typeof WORLD_SCOPES)[number]

/** Fecha de nacimiento: de 1900 a hoy, `YYYY-MM-DD`. */
const BIRTH_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
export function isValidBirthDate(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const m = BIRTH_DATE_RE.exec(v)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  return y >= 1900 && date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && v <= new Date().toISOString().slice(0, 10)
}

export const MEMORY_FACT_KINDS = ['horizon', 'riskAttitude', 'minLiquidity', 'irregularIncome', 'priorities', 'recurringIncome', 'adult', 'work', 'dependents', 'investingExperience', 'lossCapacity', 'birthDate', 'spendAtHorizon', 'investAccount', 'investPlatform', 'worldScope', 'ethicalInvesting', 'investCap'] as const
export type MemoryFactKind = (typeof MEMORY_FACT_KINDS)[number]

/**
 * Ingreso recurrente declarado: semanal (2026-12-30) o mensual, y solo en paga,
 * regalos u otros (categorías de ingreso de Finax). Las que se añadieron el
 * 2026-10-20 (trabajos extra, ventas, deuda) no se declaran como ingreso de
 * cada mes: son solo para movimientos.
 */
export const RECURRING_INCOME_FREQUENCIES = ['weekly', 'monthly'] as const
export type RecurringIncomeFrequency = (typeof RECURRING_INCOME_FREQUENCIES)[number]
export const RECURRING_INCOME_CATEGORIES = ['Paga', 'Regalos', 'Otros'] as const satisfies readonly IncomeCategory[]
export type RecurringIncomeCategory = (typeof RECURRING_INCOME_CATEGORIES)[number]

export const PROFILE_LIMITS = Object.freeze({
  /** Liquidez mínima deseada: entero en céntimos, de 1 céntimo a 1 M€. */
  MIN_LIQUIDITY_MIN_CENTS: 1,
  MIN_LIQUIDITY_MAX_CENTS: 100_000_000,
  /** Objetivos priorizados como máximo. */
  MAX_PRIORITIES: 5,
  /** Ingreso recurrente: entero en céntimos, de 1 céntimo a 1 M€ por periodo. */
  RECURRING_INCOME_MIN_CENTS: 1,
  RECURRING_INCOME_MAX_CENTS: 100_000_000,
})

/** Exactamente una clase por hecho; cada clase, con su forma. */
export type MemoryFact =
  | { kind: 'horizon'; value: Horizon }
  | { kind: 'riskAttitude'; value: RiskAttitude }
  | { kind: 'minLiquidity'; cents: number }
  | { kind: 'irregularIncome'; value: boolean }
  | { kind: 'priorities'; objectiveIds: string[] }
  | { kind: 'recurringIncome'; cents: number; frequency: RecurringIncomeFrequency; category: RecurringIncomeCategory }
  /** Mayor de edad (cuestionario de perfil). Solo cambia cómo se explica la parte de inversión: un menor invierte a través de un adulto. */
  | { kind: 'adult'; value: boolean }
  /** Las cuatro siguientes solo vienen del cuestionario «Tu perfil»; solo cambian «Tu plan» (colchón y mezcla). */
  | { kind: 'work'; value: WorkSituation }
  /** Alguien depende de tu dinero (hijos, familia…). */
  | { kind: 'dependents'; value: boolean }
  | { kind: 'investingExperience'; value: InvestingExperience }
  | { kind: 'lossCapacity'; value: LossCapacity }
  /** Fecha de nacimiento (2026-12-12): con ella, la edad y la mayoría de edad salen solas y el plan apunta a tus 18. */
  | { kind: 'birthDate'; value: string }
  | { kind: 'spendAtHorizon'; value: SpendAtHorizon }
  | { kind: 'investAccount'; value: InvestAccount }
  /** Las tres siguientes (2026-12-23) solo eligen el producto exacto (`guide/choose.ts`); nunca cambian importes. */
  | { kind: 'investPlatform'; value: InvestPlatform }
  | { kind: 'worldScope'; value: WorldScope }
  | { kind: 'ethicalInvesting'; value: boolean }
  /** Lo que puede invertir de verdad cada mes, como mucho (2026-12-24, `plan/habits.ts`): 0 = por ahora, nada. */
  | { kind: 'investCap'; cents: number }

/**
 * Un ingreso recurrente del perfil. Es una PREVISIÓN declarada por el usuario:
 * nunca es un movimiento, no suma al líquido ni al patrimonio y no toca los
 * objetivos. Registrar el dinero recibido es una operación aparte (Movimientos).
 */
export interface RecurringIncome {
  category: RecurringIncomeCategory
  /** Por periodo (`frequency`): a la semana o al mes. Al mes, siempre con `recurringIncomesOf`. */
  cents: number
  frequency: RecurringIncomeFrequency
  /** Memoria que lo aporta (trazabilidad, como `sources` en el resto de campos). */
  sourceMemoryId: string
}

export type ProfileField =
  | 'horizon'
  | 'riskAttitude'
  | 'minLiquidityCents'
  | 'irregularIncome'
  | 'priorities'
  | 'recurringIncomes'
  | 'adult'
  | 'work'
  | 'dependents'
  | 'investingExperience'
  | 'lossCapacity'
  | 'birthDate'
  | 'spendAtHorizon'
  | 'investAccount'
  | 'investPlatform'
  | 'worldScope'
  | 'ethicalInvesting'
  | 'investCapCents'

export interface ProfileConflict {
  kind: MemoryFactKind
  /** Memoria que ha ganado (la actualizada más recientemente). */
  winnerId: string
  /** Memorias de la misma clase que han perdido, en el mismo orden de desempate. */
  loserIds: string[]
}

export interface UserProfile {
  horizon?: Horizon
  riskAttitude?: RiskAttitude
  minLiquidityCents?: number
  irregularIncome?: boolean
  /** Ids de objetivos, por orden de prioridad. */
  priorities?: string[]
  /** Ingresos recurrentes declarados: como mucho uno por categoría, en el orden de `RECURRING_INCOME_CATEGORIES`. */
  recurringIncomes?: RecurringIncome[]
  /** Mayor de edad, si lo ha indicado (cuestionario de perfil). */
  adult?: boolean
  work?: WorkSituation
  dependents?: boolean
  investingExperience?: InvestingExperience
  lossCapacity?: LossCapacity
  /** `YYYY-MM-DD` */
  birthDate?: string
  spendAtHorizon?: SpendAtHorizon
  investAccount?: InvestAccount
  investPlatform?: InvestPlatform
  worldScope?: WorldScope
  ethicalInvesting?: boolean
  investCapCents?: number
  /** Trazabilidad: id de la memoria que aporta cada campo (los ingresos recurrentes la llevan en cada elemento). */
  sources: Partial<Record<ProfileField, string>>
  conflicts: ProfileConflict[]
}

export const EMPTY_PROFILE: Readonly<UserProfile> = Object.freeze({ sources: Object.freeze({}), conflicts: Object.freeze([]) as unknown as ProfileConflict[] })

export interface DroppedPriority {
  objectiveId: string
  reason: 'missing' | 'completed'
}

/** Perfil contrastado con el FinancialContext: solo quita lo que los datos actuales invalidan. */
export interface ReconciledProfile extends UserProfile {
  droppedPriorities: DroppedPriority[]
  /**
   * Solo si el plazo que usa el plan no es el que respondiste (2026-12-12): dijiste que gastarás solo una parte (o casi
   * nada) cuando llegue la fecha, así que lo que se invierte es a largo plazo. Es el plazo que respondiste.
   */
  declaredHorizon?: Horizon
  /** Con fecha de nacimiento: años cumplidos y el día en que cumples 18 (`YYYY-MM-DD`). */
  age?: { years: number; adulthoodDate: string }
}

/* ------------------------- influencia en la decisión ------------------------ */

/**
 * Cómo ha influido el perfil en una señal (bloque 4). Cada efecto es de una
 * lista cerrada y queda ligado al campo del perfil, a la memoria que lo
 * aporta y a la señal afectada: toda influencia es trazable.
 *
 *   added-signal         la señal existe solo por el perfil (su hecho sigue siendo objetivo)
 *   priority-lowered     la prioridad ha bajado un nivel (nunca sube)
 *   interpretation       cambia solo el texto de la interpretación
 *   uncertainty          cambia o añade la incertidumbre de la señal
 *   alternative-removed  la señal deja de ofrecer su alternativa
 *   target-selected      el perfil elige el destino entre candidatos equivalentes
 *
 * En el paso 1 (plomería) ninguna regla produce influencia: el tipo existe
 * para que la estructura sea estable antes de que haya comportamiento.
 */
export const PROFILE_EFFECTS = ['added-signal', 'priority-lowered', 'interpretation', 'uncertainty', 'alternative-removed', 'target-selected'] as const
export type ProfileEffect = (typeof PROFILE_EFFECTS)[number]

export interface ProfileInfluence {
  field: ProfileField
  /** Memoria que aporta el campo (`UserProfile.sources[field]`). */
  sourceMemoryId: string
  signalId: string
  effect: ProfileEffect
  /** Valor anterior y nuevo cuando el efecto los tiene (p. ej. prioridad). */
  from?: string
  to?: string
}

/** Perfil tal y como lo ha aplicado `decide()`: los campos reconciliados y toda su influencia. */
export interface DecisionProfile {
  fields: ReconciledProfile
  influence: ProfileInfluence[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** Forma estricta de un hecho: clase conocida, campos exactos de su clase, enums y rangos válidos. Sin contexto. */
export function isValidMemoryFact(v: unknown): v is MemoryFact {
  if (!isRecord(v) || typeof v.kind !== 'string') return false
  const keys = Object.keys(v).sort()
  switch (v.kind) {
    case 'horizon':
      return keys.join() === 'kind,value' && HORIZONS.includes(v.value as Horizon)
    case 'riskAttitude':
      return keys.join() === 'kind,value' && RISK_ATTITUDES.includes(v.value as RiskAttitude)
    case 'minLiquidity':
      return keys.join() === 'cents,kind' && Number.isInteger(v.cents) && (v.cents as number) >= PROFILE_LIMITS.MIN_LIQUIDITY_MIN_CENTS && (v.cents as number) <= PROFILE_LIMITS.MIN_LIQUIDITY_MAX_CENTS
    case 'investCap':
      return keys.join() === 'cents,kind' && Number.isInteger(v.cents) && (v.cents as number) >= 0 && (v.cents as number) <= PROFILE_LIMITS.MIN_LIQUIDITY_MAX_CENTS
    case 'irregularIncome':
    case 'adult':
    case 'dependents':
    case 'ethicalInvesting':
      return keys.join() === 'kind,value' && typeof v.value === 'boolean'
    case 'work':
      return keys.join() === 'kind,value' && WORK_SITUATIONS.includes(v.value as WorkSituation)
    case 'investingExperience':
      return keys.join() === 'kind,value' && INVESTING_EXPERIENCE.includes(v.value as InvestingExperience)
    case 'lossCapacity':
      return keys.join() === 'kind,value' && LOSS_CAPACITIES.includes(v.value as LossCapacity)
    case 'birthDate':
      return keys.join() === 'kind,value' && isValidBirthDate(v.value)
    case 'spendAtHorizon':
      return keys.join() === 'kind,value' && SPEND_AT_HORIZON.includes(v.value as SpendAtHorizon)
    case 'investAccount':
      return keys.join() === 'kind,value' && INVEST_ACCOUNTS.includes(v.value as InvestAccount)
    case 'investPlatform':
      return keys.join() === 'kind,value' && INVEST_PLATFORMS.includes(v.value as InvestPlatform)
    case 'worldScope':
      return keys.join() === 'kind,value' && WORLD_SCOPES.includes(v.value as WorldScope)
    case 'priorities': {
      if (keys.join() !== 'kind,objectiveIds' || !Array.isArray(v.objectiveIds)) return false
      const ids = v.objectiveIds
      return ids.length >= 1 && ids.length <= PROFILE_LIMITS.MAX_PRIORITIES && ids.every((id) => typeof id === 'string' && id.trim().length > 0) && new Set(ids).size === ids.length
    }
    case 'recurringIncome':
      return (
        keys.join() === 'category,cents,frequency,kind' &&
        Number.isInteger(v.cents) &&
        (v.cents as number) >= PROFILE_LIMITS.RECURRING_INCOME_MIN_CENTS &&
        (v.cents as number) <= PROFILE_LIMITS.RECURRING_INCOME_MAX_CENTS &&
        RECURRING_INCOME_FREQUENCIES.includes(v.frequency as RecurringIncomeFrequency) &&
        RECURRING_INCOME_CATEGORIES.includes(v.category as RecurringIncomeCategory)
      )
    default:
      return false
  }
}

export function isEmptyProfile(p: UserProfile): boolean {
  return p.horizon === undefined && p.riskAttitude === undefined && p.minLiquidityCents === undefined && p.irregularIncome === undefined && p.priorities === undefined && p.recurringIncomes === undefined && p.adult === undefined && p.work === undefined && p.dependents === undefined && p.investingExperience === undefined && p.lossCapacity === undefined && p.birthDate === undefined && p.spendAtHorizon === undefined && p.investAccount === undefined && p.investPlatform === undefined && p.worldScope === undefined && p.ethicalInvesting === undefined && p.investCapCents === undefined && Object.keys(p.sources).length === 0 && p.conflicts.length === 0
}
