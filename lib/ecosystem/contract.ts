// COPIA de github.com/Alex808keoic/axis · lib/contract/snapshot-v1.ts. No editar aquí:
// se cambia allí y se vuelve a copiar.

/**
 * Contrato axis.snapshot.v1 (docs/CONTRACT_SNAPSHOT_V1.md, docs/METRICS_CATALOG.md).
 *
 * Esta es la copia de referencia. Cada app guarda una copia idéntica; si cambia,
 * se copia otra vez a todas. Solo usa sintaxis de tipos que se pueda borrar (sin
 * enums), para que funcione igual con tsx y con el type stripping nativo de Node.
 */

export const SNAPSHOT_SCHEMA = 'axis.snapshot.v1'

export type SnapshotApp = 'axthletics' | 'finax' | 'mentax'

/** Métricas que cada app puede enviar. Las que no están aquí se descartan al validar (regla 4). */
export const METRIC_KEYS = {
  axthletics: [
    'sessions_completed',
    'sessions_abandoned',
    'training_minutes',
    'volume_kg',
    'sessions_modified',
    'sleep_hours_avg',
    'energy_avg',
    'stress_avg',
    'muscle_fatigue_avg',
    'recovery_score_avg',
    'weight_kg',
    'sessions_planned',
  ],
  finax: [
    'income_cents',
    'expense_cents',
    'expense_habitual_cents',
    'wealth_cents',
    'invested_value_cents',
    'debt_cents',
    'movements_count',
  ],
  mentax: ['entries_count', 'days_with_entry', 'mood_avg', 'mood_min', 'writing_minutes', 'goals_active', 'goals_completed', 'routine_pct', 'streak_days'],
} as const

export type MetricKey<A extends SnapshotApp = SnapshotApp> = (typeof METRIC_KEYS)[A][number]

/** `value: null` es «sin datos», nunca cero. `n` es la cobertura en días (0–7). */
export type MetricValue = { value: number | null; n?: number }

export type SnapshotGoal = {
  id: string
  /** Opcional: Mentax no lo envía salvo que el usuario lo active. */
  title?: string
  /** De 0 a 1. */
  progress: number
  target?: number
  deadline?: string
  status: 'active' | 'completed'
}

export type Snapshot = {
  schema: typeof SNAPSHOT_SCHEMA
  app: SnapshotApp
  appVersion: string
  /** Lunes de la semana, fecha local `YYYY-MM-DD`. */
  weekStart: string
  /** `false` mientras la semana está en curso. */
  complete: boolean
  generatedAt: string
  metrics: Partial<Record<string, MetricValue>>
  goals: SnapshotGoal[]
  /** Solo Mentax, solo en la semana en curso y si se comparte el ánimo: el ánimo de cada día (media de sus entradas), lo que dibuja «Tu ánimo». */
  moodDays?: MoodDay[]
  /** Solo Finax, solo en la semana en curso y si se comparte el patrimonio: los mismos puntos (día, céntimos) que dibuja su gráfica de patrimonio. */
  wealthSeries?: WealthPoint[]
  /** Solo Axthletics, solo en la semana en curso y si se comparten los entrenos: qué entreno toca cada día y si está hecho. Lo usa Mentax para poner el entreno del día en su plan (D-028). */
  trainingDays?: TrainingDay[]
  /** Solo Finax, solo en la semana en curso y si se comparten los movimientos: los días con algo apuntado. Lo usa Mentax para marcar sola la tarea de apuntar los gastos (D-028). */
  movementDays?: string[]
  /**
   * Solo Finax, solo en la semana en curso y si se comparten ingresos y gastos: lo habitual de cada mes natural
   * (ingresos y gastos sin lo puntual), del más antiguo al actual. Con él AXIS calcula el beneficio habitual del
   * mes ÷ 4 y lo compara con los meses anteriores (D-029).
   */
  monthlyHabitual?: MonthlyHabitual[]
  /** Solo Axthletics, en TODAS las semanas y si se comparten los entrenos: los días con algún entreno terminado (D-029). */
  sessionDays?: string[]
  /** Solo Mentax, en TODAS las semanas y si se comparte la rutina: el % de la rutina de cada día con plan (D-029). */
  routineDays?: RoutineDay[]
  /** Solo Axthletics, en TODAS las semanas y si se comparten los minutos: los minutos entrenados cada día con algún entreno terminado (D-030). */
  sessionMinutes?: SessionMinutes[]
}

export interface SessionMinutes {
  date: string
  /** Minutos enteros, de 0 a 1440. */
  minutes: number
}

export interface RoutineDay {
  date: string
  /** De 0 a 100. */
  pct: number
}

export interface MonthlyHabitual {
  /** `YYYY-MM`. */
  month: string
  /** Ingresos del mes sin los puntuales, en céntimos. */
  incomeCents: number
  /** Gastos del mes sin los puntuales (ni lo que te devolvieron), en céntimos. */
  expenseCents: number
  /** `false` en el mes en curso. */
  complete: boolean
  /** El mes en que empezaste a apuntar, si empezaste tarde (día 8 o después): no sirve para comparar. */
  partial?: true
}

export interface TrainingDay {
  date: string
  /** El entreno que toca («Torso · fuerza»), o `null` en un día de descanso. Lo genera la app: nunca es texto libre. */
  title: string | null
  done: boolean
}

export interface WealthPoint {
  date: string
  cents: number
}

export interface MoodDay {
  date: string
  mood: number
}

export type SnapshotValidation = { ok: true; snapshot: Snapshot } | { ok: false; reason: string }

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const MAX_TITLE = 120
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/

function isCents(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_KEY.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function isMonday(dayKey: string): boolean {
  const [y, m, d] = dayKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1
}

function isApp(value: unknown): value is SnapshotApp {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(METRIC_KEYS, value)
}

function readMetric(value: unknown): MetricValue | null {
  if (!isRecord(value)) return null
  const v = value.value
  if (v !== null && !(typeof v === 'number' && Number.isFinite(v))) return null
  if (value.n === undefined) return { value: v }
  if (!(Number.isInteger(value.n) && (value.n as number) >= 0 && (value.n as number) <= 7)) return null
  return { value: v, n: value.n as number }
}

function readGoal(value: unknown): SnapshotGoal | null {
  if (!isRecord(value)) return null
  const { id, title, progress, target, deadline, status } = value
  if (typeof id !== 'string' || id.length === 0) return null
  if (typeof progress !== 'number' || !(progress >= 0 && progress <= 1)) return null
  if (status !== 'active' && status !== 'completed') return null
  if (title !== undefined && !(typeof title === 'string' && title.length > 0 && title.length <= MAX_TITLE)) return null
  if (target !== undefined && !(typeof target === 'number' && Number.isFinite(target))) return null
  if (deadline !== undefined && !isDayKey(deadline)) return null
  return {
    id,
    progress,
    status,
    ...(title !== undefined ? { title: title as string } : {}),
    ...(target !== undefined ? { target: target as number } : {}),
    ...(deadline !== undefined ? { deadline: deadline as string } : {}),
  }
}

/**
 * Valida un snapshot entero: o vale todo, o se rechaza todo (regla 5). Las métricas
 * que la app no tiene en el catálogo se descartan sin rechazar (regla 4).
 */
export function validateSnapshot(value: unknown): SnapshotValidation {
  if (!isRecord(value)) return { ok: false, reason: 'no es un objeto' }
  if (value.schema !== SNAPSHOT_SCHEMA) return { ok: false, reason: `schema desconocido: ${String(value.schema)}` }
  if (!isApp(value.app)) return { ok: false, reason: `app desconocida: ${String(value.app)}` }
  if (typeof value.appVersion !== 'string') return { ok: false, reason: 'falta appVersion' }
  if (!isDayKey(value.weekStart) || !isMonday(value.weekStart)) return { ok: false, reason: 'weekStart debe ser un lunes YYYY-MM-DD' }
  if (typeof value.complete !== 'boolean') return { ok: false, reason: 'complete debe ser booleano' }
  if (typeof value.generatedAt !== 'string' || Number.isNaN(Date.parse(value.generatedAt))) return { ok: false, reason: 'generatedAt no es una fecha' }
  if (!isRecord(value.metrics)) return { ok: false, reason: 'metrics debe ser un objeto' }
  if (!Array.isArray(value.goals)) return { ok: false, reason: 'goals debe ser una lista' }

  const known: readonly string[] = METRIC_KEYS[value.app]
  const metrics: Record<string, MetricValue> = {}
  for (const [key, raw] of Object.entries(value.metrics)) {
    if (!known.includes(key)) continue
    const metric = readMetric(raw)
    if (!metric) return { ok: false, reason: `métrica no válida: ${key}` }
    metrics[key] = metric
  }

  const goals: SnapshotGoal[] = []
  for (const raw of value.goals) {
    const goal = readGoal(raw)
    if (!goal) return { ok: false, reason: 'objetivo no válido' }
    goals.push(goal)
  }

  let wealthSeries: WealthPoint[] | undefined
  if (value.wealthSeries !== undefined) {
    if (!Array.isArray(value.wealthSeries) || value.wealthSeries.length > 20000) return { ok: false, reason: 'wealthSeries debe ser una lista' }
    wealthSeries = []
    for (const raw of value.wealthSeries) {
      if (!isRecord(raw) || !isDayKey(raw.date) || typeof raw.cents !== 'number' || !Number.isFinite(raw.cents)) return { ok: false, reason: 'punto de wealthSeries no válido' }
      wealthSeries.push({ date: raw.date, cents: raw.cents })
    }
  }

  let moodDays: MoodDay[] | undefined
  if (value.moodDays !== undefined) {
    if (!Array.isArray(value.moodDays) || value.moodDays.length > 7) return { ok: false, reason: 'moodDays debe ser una lista de hasta 7 días' }
    moodDays = []
    for (const raw of value.moodDays) {
      if (!isRecord(raw) || !isDayKey(raw.date) || typeof raw.mood !== 'number' || raw.mood < 1 || raw.mood > 5) return { ok: false, reason: 'día de moodDays no válido' }
      moodDays.push({ date: raw.date, mood: raw.mood })
    }
  }

  let trainingDays: TrainingDay[] | undefined
  if (value.trainingDays !== undefined) {
    if (!Array.isArray(value.trainingDays) || value.trainingDays.length > 7) return { ok: false, reason: 'trainingDays debe ser una lista de hasta 7 días' }
    trainingDays = []
    for (const raw of value.trainingDays) {
      if (!isRecord(raw) || !isDayKey(raw.date) || typeof raw.done !== 'boolean') return { ok: false, reason: 'día de trainingDays no válido' }
      if (raw.title !== null && !(typeof raw.title === 'string' && raw.title.length > 0 && raw.title.length <= MAX_TITLE)) return { ok: false, reason: 'día de trainingDays no válido' }
      trainingDays.push({ date: raw.date, title: raw.title as string | null, done: raw.done })
    }
  }

  let movementDays: string[] | undefined
  if (value.movementDays !== undefined) {
    if (!Array.isArray(value.movementDays) || value.movementDays.length > 7 || !value.movementDays.every(isDayKey)) return { ok: false, reason: 'movementDays debe ser una lista de hasta 7 días' }
    movementDays = [...value.movementDays]
  }

  let sessionDays: string[] | undefined
  if (value.sessionDays !== undefined) {
    if (!Array.isArray(value.sessionDays) || value.sessionDays.length > 7 || !value.sessionDays.every(isDayKey)) return { ok: false, reason: 'sessionDays debe ser una lista de hasta 7 días' }
    sessionDays = [...value.sessionDays]
  }

  let routineDays: RoutineDay[] | undefined
  if (value.routineDays !== undefined) {
    if (!Array.isArray(value.routineDays) || value.routineDays.length > 7) return { ok: false, reason: 'routineDays debe ser una lista de hasta 7 días' }
    routineDays = []
    for (const raw of value.routineDays) {
      if (!isRecord(raw) || !isDayKey(raw.date) || typeof raw.pct !== 'number' || !(raw.pct >= 0 && raw.pct <= 100)) return { ok: false, reason: 'día de routineDays no válido' }
      routineDays.push({ date: raw.date, pct: raw.pct })
    }
  }

  let sessionMinutes: SessionMinutes[] | undefined
  if (value.sessionMinutes !== undefined) {
    if (!Array.isArray(value.sessionMinutes) || value.sessionMinutes.length > 7) return { ok: false, reason: 'sessionMinutes debe ser una lista de hasta 7 días' }
    sessionMinutes = []
    for (const raw of value.sessionMinutes) {
      if (!isRecord(raw) || !isDayKey(raw.date) || !Number.isInteger(raw.minutes) || (raw.minutes as number) < 0 || (raw.minutes as number) > 1440) return { ok: false, reason: 'día de sessionMinutes no válido' }
      sessionMinutes.push({ date: raw.date, minutes: raw.minutes as number })
    }
  }

  let monthlyHabitual: MonthlyHabitual[] | undefined
  if (value.monthlyHabitual !== undefined) {
    if (!Array.isArray(value.monthlyHabitual) || value.monthlyHabitual.length > 24) return { ok: false, reason: 'monthlyHabitual debe ser una lista de hasta 24 meses' }
    monthlyHabitual = []
    for (const raw of value.monthlyHabitual) {
      if (
        !isRecord(raw) ||
        typeof raw.month !== 'string' ||
        !MONTH_KEY.test(raw.month) ||
        !isCents(raw.incomeCents) ||
        !isCents(raw.expenseCents) ||
        typeof raw.complete !== 'boolean' ||
        (raw.partial !== undefined && raw.partial !== true)
      ) {
        return { ok: false, reason: 'mes de monthlyHabitual no válido' }
      }
      monthlyHabitual.push({ month: raw.month, incomeCents: raw.incomeCents as number, expenseCents: raw.expenseCents as number, complete: raw.complete, ...(raw.partial ? { partial: true as const } : {}) })
    }
  }

  return {
    ok: true,
    snapshot: {
      schema: SNAPSHOT_SCHEMA,
      app: value.app,
      appVersion: value.appVersion,
      weekStart: value.weekStart,
      complete: value.complete,
      generatedAt: value.generatedAt,
      metrics,
      goals,
      ...(wealthSeries ? { wealthSeries } : {}),
      ...(moodDays ? { moodDays } : {}),
      ...(trainingDays ? { trainingDays } : {}),
      ...(movementDays ? { movementDays } : {}),
      ...(monthlyHabitual ? { monthlyHabitual } : {}),
      ...(sessionDays ? { sessionDays } : {}),
      ...(routineDays ? { routineDays } : {}),
      ...(sessionMinutes ? { sessionMinutes } : {}),
    },
  }
}
