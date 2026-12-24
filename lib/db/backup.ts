/**
 * Copia de seguridad: exportar e importar todos los datos locales en JSON.
 * Formato versionado para que futuras versiones puedan migrarlo.
 *
 *   v1  configuración, movimientos, objetivos e inversiones.
 *   v2  lo mismo + las memorias de AXIS (`axisMemories`). Nada más de AXIS:
 *       ni conversación, ni conclusiones, ni mercado, ni estado derivado.
 *   v3  lo mismo + las deudas (`debts`).
 *   v4  lo mismo + los movimientos fijos (`recurring`).
 *   v5  lo mismo + los traspasos entre banco y efectivo (`cashTransfers`);
 *       los movimientos pueden llevar `wallet` y la configuración
 *       `initialCashCents`. Una copia anterior conserva los traspasos del dispositivo.
 *       Opcional (2026-11-11, sin subir de versión): `planChecks`, «Tu decisión del mes» y la
 *       foto de lo que proponía el plan cada mes, para que la revisión mensual no se pierda al
 *       cambiar de móvil.
 *
 * Restaurar borra siempre lo que AXIS dedujo de los datos anteriores (conclusiones, conversación
 * y el historial de «Tu decisión del mes»): no corresponde a los datos restaurados (2026-11-11, QA:
 * la revisión de octubre comparaba la copia con lo que proponía el plan de los datos anteriores).
 *
 * Objetivos: `priority` y `achievedAt` son opcionales (las copias anteriores
 * no los tienen). `currentCents` sigue siendo obligatorio por compatibilidad,
 * pero ya no es fuente de verdad: al exportar lleva el progreso calculado en
 * ese momento (`withDerivedCurrentCents`), y al importar se ignora.
 *
 * Se importan las tres. Restaurar una v1 conserva las memorias del dispositivo;
 * restaurar una v2 o v3 las sustituye. Igual con las deudas: una copia anterior
 * a la v3 conserva las del dispositivo; una v3 las sustituye. Y con los fijos: una
 * copia anterior a la v4 conserva los del dispositivo; una v4 los sustituye. Todo o nada: una copia con algo no válido se
 * rechaza entera y restaurar es una única transacción.
 */
import { CONFIG_KEY, db } from './db'
import {
  currentCategory,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  POSITION_ASSET_TYPES,
  RECURRING_FREQUENCIES,
  type AppConfig,
  type CashTransfer,
  type Debt,
  type Movement,
  type Objective,
  type Position,
  type RecurringMovement,
} from '../types'
import { isValidISODate } from '../dates'
import { computeLiquidCents } from '../finance/patrimonio'
import { withDerivedCurrentCents } from '../finance/objectives'
import { validateImportedMemories } from '../axis/chat/memory'
import type { UserMemory } from '../axis/chat/types'
import { isEcosystemSharing } from '../ecosystem/sharing'
import type { PlanChecksEntry } from './plan-checks'
import { INVEST_ANSWERS } from '../axis/plan/habits'
import { isIsin, isUnits } from '../finance/units'
import { isDecadeSettings } from '../axis/plan/decade-stages'

export const BACKUP_FORMAT = 'finax-backup'
export const BACKUP_VERSION = 5
/** Versiones que se pueden importar. */
export const SUPPORTED_BACKUP_VERSIONS: readonly number[] = [1, 2, 3, 4, 5]

export interface Backup {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: string
  config: AppConfig | null
  movements: Movement[]
  objectives: Objective[]
  positions: Position[]
  /** Memorias de AXIS (solo v2). Ausente en una copia v1: al restaurarla se conservan las del dispositivo. */
  memories?: UserMemory[]
  /** Deudas (solo v3). Ausente en una copia anterior: al restaurarla se conservan las del dispositivo. */
  debts?: Debt[]
  /** Movimientos fijos (solo v4). Ausente en una copia anterior: al restaurarla se conservan los del dispositivo. */
  recurring?: RecurringMovement[]
  /** Traspasos banco ↔ efectivo (solo v5). Ausente en una copia anterior: se conservan los del dispositivo. */
  cashTransfers?: CashTransfer[]
  /** «Tu decisión del mes» por mes (opcional). Ausente: el historial del dispositivo se borra igual al restaurar. */
  planChecks?: PlanChecksEntry[]
}

export async function exportBackup(): Promise<Backup> {
  const [config, movements, objectives, positions, memories, debts, recurring, cashTransfers, planChecks] = await Promise.all([
    db.config.get(CONFIG_KEY),
    db.movements.toArray(),
    db.objectives.toArray(),
    db.positions.toArray(),
    db.axisMemories.toArray(),
    db.debts.toArray(),
    db.recurring.toArray(),
    db.cashTransfers.toArray(),
    db.planChecks.toArray(),
  ])
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    config: config ?? null,
    movements,
    objectives: withDerivedCurrentCents(objectives, computeLiquidCents(config?.initialBalanceCents ?? 0, movements, positions)),
    positions,
    memories,
    debts,
    recurring,
    cashTransfers,
    planChecks,
  }
}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
/** Un registro de «Tu decisión del mes»: mes, pasos marcados y, si la hay, la foto del plan. */
function isPlanChecks(v: unknown): v is PlanChecksEntry {
  if (!isRecord(v) || !isStr(v.key) || !MONTH_KEY.test(v.key) || !isInt(v.updatedAt)) return false
  if (!Array.isArray(v.done) || !v.done.every(isStr)) return false
  if (v.checkIn !== undefined && !isInt(v.checkIn)) return false
  if (v.investAnswer !== undefined && !(INVEST_ANSWERS as readonly unknown[]).includes(v.investAnswer)) return false
  if (v.planned === undefined) return true
  const p = v.planned
  return (
    isRecord(p) &&
    isInt(p.savingsCents) &&
    isInt(p.investCents) &&
    isInt(p.items) &&
    Array.isArray(p.mix) &&
    p.mix.every((m) => isRecord(m) && isStr(m.key) && isInt(m.cents))
  )
}

/* ------------------------------- Validación ------------------------------- */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isInt = (v: unknown): v is number => Number.isSafeInteger(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isOptStr = (v: unknown): v is string | undefined => v === undefined || isStr(v)

/**
 * Traduce las categorías que ya no existen a su equivalente actual. Una copia
 * exportada antes de un renombrado sigue siendo importable; se migra al leerla,
 * igual que se migra la base local. No muta la entrada.
 */
function withCurrentCategories<T extends Movement | RecurringMovement>(movements: T[]): T[] {
  return movements.map((m) => {
    const category = currentCategory(m.category)
    return category === m.category ? m : { ...m, category: category as Movement['category'] }
  })
}

function isMovement(v: unknown): v is Movement {
  if (!isRecord(v)) return false
  const cats: readonly string[] = v.type === 'gasto' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
  return (
    isStr(v.id) &&
    (v.type === 'ingreso' || v.type === 'gasto') &&
    isInt(v.amountCents) &&
    v.amountCents > 0 &&
    isStr(v.date) &&
    isValidISODate(v.date) &&
    isStr(v.category) &&
    cats.includes(currentCategory(v.category)) &&
    isOptStr(v.motivo) &&
    isOptStr(v.nota) &&
    (v.puntual === undefined || v.puntual === true) &&
    isOptStr(v.recurringId) &&
    (v.wallet === undefined || v.wallet === 'efectivo') &&
    (v.occurrence === undefined || (isStr(v.occurrence) && isValidISODate(v.occurrence))) &&
    // Adelantos (2026-11-11): campos opcionales, una copia anterior no los tiene.
    (v.porDevolver === undefined || (isRecord(v.porDevolver) && isInt(v.porDevolver.cents) && v.porDevolver.cents > 0 && isOptStr(v.porDevolver.quien))) &&
    isOptStr(v.devolucionDe) &&
    // «Último pago» (2026-12-12): opcional, sin subir de versión.
    (v.ultimoPago === undefined || v.ultimoPago === true) &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isObjective(v: unknown): v is Objective {
  return (
    isRecord(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isInt(v.currentCents) &&
    isInt(v.targetCents) &&
    (v.targetDate === undefined || (isStr(v.targetDate) && isValidISODate(v.targetDate))) &&
    (v.priority === undefined || (isInt(v.priority) && v.priority > 0)) &&
    (v.achievedAt === undefined || isInt(v.achievedAt)) &&
    (v.keepGrowing === undefined || typeof v.keepGrowing === 'boolean') &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isPosition(v: unknown): v is Position {
  return (
    isRecord(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isInt(v.investedCents) &&
    isInt(v.valueCents) &&
    isStr(v.date) &&
    isValidISODate(v.date) &&
    (v.fromLiquid === undefined || typeof v.fromLiquid === 'boolean') &&
    (v.assetType === undefined || (POSITION_ASSET_TYPES as readonly unknown[]).includes(v.assetType)) &&
    (v.feeBp === undefined || (isInt(v.feeBp) && v.feeBp >= 0 && v.feeBp <= 1000)) &&
    (v.isin === undefined || (isStr(v.isin) && isIsin(v.isin))) &&
    (v.units === undefined || isUnits(v.units)) &&
    (v.valueHistory === undefined ||
      (Array.isArray(v.valueHistory) &&
        v.valueHistory.every((h) => isRecord(h) && isStr(h.date) && isValidISODate(h.date) && isInt(h.valueCents) && h.valueCents >= 0))) &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isDebt(v: unknown): v is Debt {
  return (
    isRecord(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isInt(v.balanceCents) &&
    v.balanceCents >= 0 &&
    isInt(v.aprBp) &&
    v.aprBp >= 0 &&
    v.aprBp <= 10_000 &&
    isInt(v.monthlyPaymentCents) &&
    v.monthlyPaymentCents >= 0 &&
    (v.variableSpreadBp === undefined || (isInt(v.variableSpreadBp) && v.variableSpreadBp >= 0 && v.variableSpreadBp <= 1000)) &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isRecurring(v: unknown): v is RecurringMovement {
  if (!isRecord(v)) return false
  const cats: readonly string[] = v.type === 'gasto' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
  return (
    isStr(v.id) &&
    isStr(v.name) &&
    (v.type === 'ingreso' || v.type === 'gasto') &&
    isInt(v.amountCents) &&
    v.amountCents > 0 &&
    isStr(v.category) &&
    cats.includes(currentCategory(v.category)) &&
    (RECURRING_FREQUENCIES as readonly unknown[]).includes(v.frequency) &&
    isStr(v.startDate) &&
    isValidISODate(v.startDate) &&
    (v.doneThrough === undefined || (isStr(v.doneThrough) && isValidISODate(v.doneThrough))) &&
    (v.handled === undefined || (Array.isArray(v.handled) && v.handled.every((d) => isStr(d) && isValidISODate(d)))) &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isCashTransfer(v: unknown): v is CashTransfer {
  return (
    isRecord(v) &&
    isStr(v.id) &&
    (v.direction === 'a-efectivo' || v.direction === 'a-banco') &&
    isInt(v.amountCents) &&
    v.amountCents > 0 &&
    isStr(v.date) &&
    isValidISODate(v.date) &&
    isOptStr(v.nota) &&
    isInt(v.createdAt) &&
    isInt(v.updatedAt)
  )
}

function isConfig(v: unknown): v is AppConfig {
  return (
    isRecord(v) &&
    v.key === CONFIG_KEY &&
    isInt(v.initialBalanceCents) &&
    (v.initialCashCents === undefined || (isInt(v.initialCashCents) && v.initialCashCents >= 0)) &&
    isInt(v.configuredAt) &&
    isInt(v.updatedAt) &&
    (v.ecosystem === undefined || isEcosystemSharing(v.ecosystem)) &&
    // «Tu plan a 10 años» (2026-12-23): opcional, sin subir de versión.
    (v.decade === undefined || isDecadeSettings(v.decade))
  )
}

/** Analiza el JSON de un backup. Lanza un error legible si no es válido. */
export function parseBackup(text: string): Backup {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('El archivo no es un JSON válido.')
  }
  if (!isRecord(raw) || raw.format !== BACKUP_FORMAT) {
    throw new Error('El archivo no es una copia de seguridad de Finax.')
  }
  if (typeof raw.version !== 'number' || !SUPPORTED_BACKUP_VERSIONS.includes(raw.version)) {
    throw new Error(`Versión de copia no compatible (${String(raw.version)}).`)
  }
  const { movements, objectives, positions, config } = raw
  if (!Array.isArray(movements) || !movements.every(isMovement)) {
    throw new Error('La copia contiene movimientos no válidos.')
  }
  if (!Array.isArray(objectives) || !objectives.every(isObjective)) {
    throw new Error('La copia contiene objetivos no válidos.')
  }
  if (!Array.isArray(positions) || !positions.every(isPosition)) {
    throw new Error('La copia contiene inversiones no válidas.')
  }
  if (config !== null && !isConfig(config)) {
    throw new Error('La copia contiene una configuración no válida.')
  }
  // v2: las memorias son obligatorias (puede ser una lista vacía) y se validan todas o ninguna.
  let memories: UserMemory[] | undefined
  if (raw.version >= 2) {
    const checked = validateImportedMemories(raw.memories)
    if (!checked.ok) throw new Error(checked.error)
    memories = checked.memories
  }
  // v3: las deudas son obligatorias (puede ser una lista vacía).
  let debts: Debt[] | undefined
  if (raw.version >= 3) {
    if (!Array.isArray(raw.debts) || !raw.debts.every(isDebt)) throw new Error('La copia contiene deudas no válidas.')
    debts = raw.debts
  }
  // v4: los fijos son obligatorios (puede ser una lista vacía).
  let recurring: RecurringMovement[] | undefined
  if (raw.version >= 4) {
    if (!Array.isArray(raw.recurring) || !raw.recurring.every(isRecurring)) throw new Error('La copia contiene movimientos fijos no válidos.')
    recurring = withCurrentCategories(raw.recurring)
  }
  // v5: los traspasos son obligatorios (puede ser una lista vacía).
  let cashTransfers: CashTransfer[] | undefined
  if (raw.version >= 5) {
    if (!Array.isArray(raw.cashTransfers) || !raw.cashTransfers.every(isCashTransfer)) throw new Error('La copia contiene traspasos de efectivo no válidos.')
    cashTransfers = raw.cashTransfers
  }
  // Opcional en cualquier versión: si viene, entero y válido.
  let planChecks: PlanChecksEntry[] | undefined
  if (raw.planChecks !== undefined) {
    if (!Array.isArray(raw.planChecks) || !raw.planChecks.every(isPlanChecks)) throw new Error('La copia contiene un historial de «Tu decisión del mes» no válido.')
    planChecks = raw.planChecks
  }
  // IDs repetidos dentro de una misma tabla: antes pasaban la validación y la restauración fallaba con un mensaje
  // engañoso (auditoría B1). Se rechazan aquí, con un mensaje que dice qué pasa.
  const tables: Array<[string, ReadonlyArray<{ id: string }> | undefined]> = [
    ['movimientos', movements],
    ['objetivos', objectives],
    ['inversiones', positions],
    ['deudas', debts],
    ['movimientos fijos', recurring],
    ['traspasos de efectivo', cashTransfers],
  ]
  for (const [name, rows] of tables) {
    if (!rows) continue
    const seen = new Set<string>()
    for (const r of rows) {
      if (seen.has(r.id)) throw new Error(`La copia tiene ${name} repetidos (mismo identificador). Puede estar dañada o editada a mano: no se ha cambiado nada.`)
      seen.add(r.id)
    }
  }
  return {
    format: BACKUP_FORMAT,
    version: raw.version,
    exportedAt: isStr(raw.exportedAt) ? raw.exportedAt : '',
    config,
    movements: withCurrentCategories(movements),
    objectives,
    positions,
    ...(memories !== undefined ? { memories } : {}),
    ...(debts !== undefined ? { debts } : {}),
    ...(recurring !== undefined ? { recurring } : {}),
    ...(cashTransfers !== undefined ? { cashTransfers } : {}),
    ...(planChecks !== undefined ? { planChecks } : {}),
  }
}

/**
 * Sustituye los datos locales por los de la copia, en una sola transacción: si
 * algo falla, no cambia ninguna tabla. Las memorias de AXIS se sustituyen solo
 * si la copia las trae (v2); con una v1 se conservan las del dispositivo.
 */
export async function restoreBackup(backup: Backup): Promise<void> {
  // Defensa: aunque `parseBackup` ya las validó, nunca se escriben memorias sin validar.
  if (backup.memories !== undefined) {
    const checked = validateImportedMemories(backup.memories)
    if (!checked.ok) throw new Error(checked.error)
  }
  if (backup.debts !== undefined && !backup.debts.every(isDebt)) throw new Error('La copia contiene deudas no válidas.')
  if (backup.recurring !== undefined && !backup.recurring.every(isRecurring)) throw new Error('La copia contiene movimientos fijos no válidos.')
  if (backup.cashTransfers !== undefined && !backup.cashTransfers.every(isCashTransfer)) throw new Error('La copia contiene traspasos de efectivo no válidos.')
  if (backup.planChecks !== undefined && !backup.planChecks.every(isPlanChecks)) throw new Error('La copia contiene un historial de «Tu decisión del mes» no válido.')
  const tables = [db.config, db.movements, db.objectives, db.positions, db.axisMemories, db.debts, db.recurring, db.cashTransfers, db.planChecks, db.axisMemory, db.axisConversation]
  await db.transaction('rw', tables, async () => {
    await Promise.all([
      db.config.clear(),
      db.movements.clear(),
      db.objectives.clear(),
      db.positions.clear(),
      ...(backup.memories !== undefined ? [db.axisMemories.clear()] : []),
      ...(backup.debts !== undefined ? [db.debts.clear()] : []),
      ...(backup.recurring !== undefined ? [db.recurring.clear()] : []),
      ...(backup.cashTransfers !== undefined ? [db.cashTransfers.clear()] : []),
      // Lo deducido de los datos anteriores nunca sobrevive a una restauración.
      db.planChecks.clear(),
      db.axisMemory.clear(),
      db.axisConversation.clear(),
    ])
    if (backup.config) await db.config.put(backup.config)
    await db.movements.bulkAdd(backup.movements)
    await db.objectives.bulkAdd(backup.objectives)
    await db.positions.bulkAdd(backup.positions)
    if (backup.memories !== undefined) await db.axisMemories.bulkAdd(backup.memories)
    if (backup.debts !== undefined) await db.debts.bulkAdd(backup.debts)
    if (backup.recurring !== undefined) await db.recurring.bulkAdd(backup.recurring)
    if (backup.cashTransfers !== undefined) await db.cashTransfers.bulkAdd(backup.cashTransfers)
    if (backup.planChecks !== undefined) await db.planChecks.bulkAdd(backup.planChecks)
  })
}

/**
 * Borra todos los datos locales: datos financieros, deudas y fijos, caché de mercado y todo
 * lo de AXIS (conclusiones, memorias aceptadas, historial y resumen de la
 * conversación). Nada sobrevive al borrado completo.
 */
export async function clearAllData(): Promise<void> {
  const tables = [db.config, db.movements, db.objectives, db.positions, db.market, db.axisMemory, db.axisMemories, db.axisConversation, db.planChecks, db.debts, db.meta, db.recurring, db.cashTransfers]
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((t) => t.clear()))
  })
}
