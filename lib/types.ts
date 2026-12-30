/**
 * Modelo de datos de Finax (V1).
 * ------------------------------------------------------------------
 * Importes siempre en céntimos enteros (D-16). Fechas en `YYYY-MM-DD`
 * en hora local y sin componente horario (D-18).
 */
import type { EcosystemSharing } from './ecosystem/sharing'
import type { DecadeSettings } from './axis/plan/decade-stages'

/* ------------------------------ Movimientos ------------------------------ */

export type MovementType = 'ingreso' | 'gasto'

/**
 * Categorías de gasto (D-04, ampliadas el 2026-10-20 por decisión del usuario).
 * El orden es el de los selectores y el de los colores del donut. No renombrar
 * ni quitar sin añadir la equivalencia a `LEGACY_CATEGORIES`.
 */
export const EXPENSE_CATEGORIES = [
  'Supermercado',
  'Restaurantes',
  'Vivienda',
  'Facturas',
  'Transporte',
  'Suscripciones',
  'Caprichos',
  'Ropa',
  'Salud',
  'Deporte',
  'Educación',
  'Viajes',
  'Regalos',
  'Seguros y banco',
  'Otros',
] as const

/**
 * Las que solo se ofrecen a mayores de edad (o a quien no ha dicho su edad).
 * Un menor ve Supermercado, Restaurantes, Transporte, Suscripciones, Caprichos, Ropa, Regalos y Otros
 * (Transporte y Suscripciones desde el 2026-12-12: sin ellas, el tren iba a «Supermercado» y las apps a «Otros»).
 */
export const ADULT_EXPENSE_CATEGORIES: readonly ExpenseCategory[] = Object.freeze([
  'Vivienda',
  'Facturas',
  'Salud',
  'Deporte',
  'Educación',
  'Viajes',
  'Seguros y banco',
])

/** Categorías de ingreso (D-13). Lista independiente de la de gastos; las mismas para todas las edades. */
export const INCOME_CATEGORIES = ['Paga', 'Trabajos extra', 'Ventas', 'Regalos', 'Deuda', 'Otros'] as const

/**
 * Ingreso por una deuda: te devuelven lo que te debían. Es dinero real, pero
 * nunca un ingreso «de cada mes»: cuenta como puntual (`isOneOff`).
 */
export const CATEGORY_DEUDA = 'Deuda'

/**
 * Ingresos que son extras por definición (2026-12-12, revisión como asesor: el regalo de 20 € del abuelo
 * contaba como ingreso de cada mes y el plan proponía invertir 17 € al mes cuando sobraban 9 €). Cuentan como
 * puntuales salvo que vengan de un movimiento fijo (`recurringId`): lo que llega cada mes se apunta en «Fijos».
 */
export const EXTRA_INCOME_CATEGORIES: readonly string[] = Object.freeze(['Trabajos extra', 'Ventas', 'Regalos'])

/** Ingreso que es un extra (trabajo suelto, venta, regalo) y no viene de un movimiento fijo. */
export function isExtraIncome(movement: Pick<Movement, 'type' | 'category' | 'recurringId'>): boolean {
  return movement.type === 'ingreso' && EXTRA_INCOME_CATEGORIES.includes(movement.category) && !movement.recurringId
}

/**
 * Categorías que existieron y ya no: al leer datos antiguos (base local o
 * copia de seguridad) se traducen a la actual. Nunca se ofrecen al usuario.
 * «Comida» se renombró a «Supermercado» y «Salidas» se juntó con
 * «Restaurantes» el 2026-10-20 (decisión del usuario).
 */
export const LEGACY_CATEGORIES: Readonly<Record<string, Category>> = Object.freeze({
  Trabajo: 'Paga',
  Comida: 'Supermercado',
  Salidas: 'Restaurantes',
})

/** Categoría vigente equivalente a una guardada antes, o la misma si ya lo es. */
export function currentCategory(category: string): string {
  return LEGACY_CATEGORIES[category] ?? category
}

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]
export type IncomeCategory = (typeof INCOME_CATEGORIES)[number]
export type Category = ExpenseCategory | IncomeCategory

/** Categoría que obliga a introducir un motivo, en ingresos y en gastos. */
export const CATEGORY_OTROS = 'Otros'

/**
 * Categorías que se ofrecen. `minor` (dijo en «Tu perfil» que es menor de
 * edad) quita las de adulto; sin respuesta se ofrecen todas. `keep` sigue
 * ofreciendo la que ya tenía un movimiento al editarlo, aunque ya no toque.
 */
export function categoriesFor(type: MovementType, options: { minor?: boolean; keep?: string | null } = {}): readonly Category[] {
  if (type === 'ingreso') return INCOME_CATEGORIES
  if (!options.minor) return EXPENSE_CATEGORIES
  return EXPENSE_CATEGORIES.filter((c) => !ADULT_EXPENSE_CATEGORIES.includes(c) || c === options.keep)
}

/**
 * Para qué sirve cada gasto (solo se usa con mayores de edad o sin edad
 * dicha): lo necesario para vivir o lo que se puede recortar. «Otros» no se
 * clasifica: su motivo puede ser cualquier cosa.
 */
export type ExpenseNeed = 'necesario' | 'prescindible'
export const EXPENSE_NEED: Readonly<Record<Exclude<ExpenseCategory, 'Otros'>, ExpenseNeed>> = Object.freeze({
  Supermercado: 'necesario',
  Vivienda: 'necesario',
  Facturas: 'necesario',
  Transporte: 'necesario',
  Salud: 'necesario',
  Educación: 'necesario',
  'Seguros y banco': 'necesario',
  Restaurantes: 'prescindible',
  Suscripciones: 'prescindible',
  Caprichos: 'prescindible',
  Ropa: 'prescindible',
  Deporte: 'prescindible',
  Viajes: 'prescindible',
  Regalos: 'prescindible',
})

export function expenseNeed(category: string): ExpenseNeed | null {
  return (EXPENSE_NEED as Record<string, ExpenseNeed>)[category] ?? null
}

export function requiresMotivo(category: string): boolean {
  return category === CATEGORY_OTROS
}

export interface Movement {
  id: string
  type: MovementType
  /** Magnitud en céntimos, siempre positiva. El signo lo determina `type`. */
  amountCents: number
  /** Fecha local `YYYY-MM-DD`. */
  date: string
  category: Category
  /** Obligatorio cuando la categoría es «Otros». Sustituye a «Otros» en el historial. */
  motivo?: string
  /** Opcional en todas las categorías (D-05). Solo se muestra en el detalle. */
  nota?: string
  /**
   * Ingreso o gasto puntual (no suele pasar). Es dinero real (saldo, patrimonio,
   * objetivos), pero no entra en lo «habitual» de cada mes ni en los avisos de
   * cambio entre meses. Solo se guarda cuando es `true`.
   */
  puntual?: true
  /** Movimiento fijo del que salió al confirmarlo (`RecurringMovement.id`). */
  recurringId?: string
  /** Vez del movimiento fijo que cubre (`YYYY-MM-DD` previsto; `date` es cuándo pasó de verdad). */
  occurrence?: string
  /**
   * Con qué dinero se pagó o dónde se cobró: solo se guarda `'efectivo'`.
   * Ausente = tarjeta o cuenta del banco (todos los movimientos anteriores).
   */
  wallet?: 'efectivo'
  /**
   * Solo en gastos: es un «Adelanto» (2026-11-11). Pagaste tú y alguien te devolverá `cents` (hasta el importe
   * entero). Todo `amountCents` sale de tu dinero, pero la parte que te devolverán no es gasto tuyo: no cuenta como
   * gasto habitual en AXIS ni en tu plan. Lo que ya te han devuelto son ingresos con `devolucionDe` = este id.
   */
  porDevolver?: { cents: number; quien?: string }
  /** Solo en ingresos de «Deuda»: devolución del adelanto con este id (`porDevolver`). */
  devolucionDe?: string
  /**
   * Solo en gastos: «Era el último pago, ya no lo pagaré» (2026-12-12: una suscripción que se deja). Este gasto y los
   * anteriores con el mismo texto (motivo o nota) dejan de contar como gasto habitual: tu plan mira lo que vas a
   * gastar a partir de ahora. Siguen siendo dinero real. Solo se guarda cuando es `true`.
   */
  ultimoPago?: true
  createdAt: number
  updatedAt: number
}

/** Es un adelanto: un gasto del que te devolverán una parte o todo. */
export function isAdvance(movement: Pick<Movement, 'type' | 'porDevolver'>): boolean {
  return movement.type === 'gasto' && movement.porDevolver !== undefined && movement.porDevolver.cents > 0
}

/** Lo que te van a devolver de un adelanto, sin pasar del importe pagado. */
export function advanceCents(movement: Pick<Movement, 'type' | 'amountCents' | 'porDevolver'>): number {
  return isAdvance(movement) ? Math.min(movement.amountCents, movement.porDevolver!.cents) : 0
}

/** Lo que ya te han devuelto de cada adelanto (por id del adelanto). */
export function returnedByAdvance(movements: readonly Pick<Movement, 'type' | 'amountCents' | 'devolucionDe'>[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const m of movements) {
    if (m.type === 'ingreso' && m.devolucionDe) out.set(m.devolucionDe, (out.get(m.devolucionDe) ?? 0) + m.amountCents)
  }
  return out
}

/** Adelantos que aún te deben, con lo que falta, del más antiguo al más reciente. */
export function pendingAdvances(movements: readonly Movement[]): Array<{ movement: Movement; pendingCents: number }> {
  const returned = returnedByAdvance(movements)
  return movements
    .filter(isAdvance)
    .map((movement) => ({ movement, pendingCents: Math.max(0, advanceCents(movement) - (returned.get(movement.id) ?? 0)) }))
    .filter((a) => a.pendingCents > 0)
    .sort((a, b) => (a.movement.date < b.movement.date ? -1 : a.movement.date > b.movement.date ? 1 : 0))
}

/* -------------------------- Efectivo y tarjeta -------------------------- */

/** Dónde está el dinero líquido: en el banco (tarjeta) o en efectivo. */
export type Wallet = 'banco' | 'efectivo'

export function movementWallet(movement: Pick<Movement, 'wallet'>): Wallet {
  return movement.wallet === 'efectivo' ? 'efectivo' : 'banco'
}

/**
 * Dinero que pasa del banco al efectivo (sacar del cajero) o al revés
 * (ingresarlo en la cuenta). No es ingreso ni gasto: el líquido y el
 * patrimonio no cambian, solo dónde está el dinero.
 */
export interface CashTransfer {
  id: string
  /** `'a-efectivo'`: sacas del banco. `'a-banco'`: ingresas efectivo en la cuenta. */
  direction: 'a-efectivo' | 'a-banco'
  /** Céntimos, siempre positivo. */
  amountCents: number
  /** `YYYY-MM-DD` */
  date: string
  nota?: string
  createdAt: number
  updatedAt: number
}

export type CashTransferInput = Omit<CashTransfer, 'id' | 'createdAt' | 'updatedAt'>

/** Datos que el usuario introduce; el resto los genera la capa de datos. */
export type MovementInput = Omit<Movement, 'id' | 'createdAt' | 'updatedAt'>

/** Etiqueta del movimiento en el historial: el motivo sustituye a «Otros». */
export function movementLabel(movement: Movement): string {
  if (requiresMotivo(movement.category) && movement.motivo) return movement.motivo
  return movement.category
}

/**
 * No describe lo «de cada mes»: marcado como puntual, un ingreso por una
 * deuda que te devuelven o un extra (`isExtraIncome`: trabajo suelto, venta,
 * regalo). Sigue siendo dinero real.
 */
export function isOneOff(movement: Pick<Movement, 'type' | 'category' | 'puntual' | 'recurringId'>): boolean {
  return movement.puntual === true || (movement.type === 'ingreso' && movement.category === CATEGORY_DEUDA) || isExtraIncome(movement)
}

/** Aportación del movimiento al patrimonio, con signo, en céntimos. */
export function signedAmountCents(movement: Movement): number {
  return movement.type === 'ingreso' ? movement.amountCents : -movement.amountCents
}

/* -------------------------------- Objetivos ------------------------------- */

/**
 * Objetivo de ahorro. Su progreso NO se guarda: lo calcula `allocateObjectives`
 * repartiendo el líquido real entre los objetivos activos por prioridad.
 */
export interface Objective {
  id: string
  name: string
  /**
   * Solo compatibilidad (datos y copias anteriores): antes era lo apartado a
   * mano. Ya no es fuente de verdad ni se escribe al cambiar movimientos; al
   * exportar una copia lleva el valor calculado en ese momento.
   */
  currentCents: number
  /** Meta en céntimos. */
  targetCents: number
  /** Fecha objetivo `YYYY-MM-DD`, cuando exista. */
  targetDate?: string
  /**
   * Orden en el reparto (1 = el primero en recibir dinero). Ausente en
   * objetivos que nunca se han reordenado: van detrás, por `createdAt` e `id`.
   */
  priority?: number
  /** Marcado a mano como «Conseguido»: sale del reparto. Nunca se pone solo. */
  achievedAt?: number
  /**
   * «Al llegar la fecha, sigue creciendo»: no se gasta en la fecha, así que es largo plazo aunque
   * quede poco (su dinero puede invertirse y no se pasa a ahorro seguro). Ausente = se gasta.
   */
  keepGrowing?: boolean
  createdAt: number
  updatedAt: number
}

/** Lo que el usuario introduce en el formulario: sin cantidad actual. */
export interface ObjectiveInput {
  name: string
  targetCents: number
  targetDate?: string
  keepGrowing?: boolean
}

/* ------------------------------- Inversiones ------------------------------ */

/**
 * Posición de inversión introducida manualmente (D-22: activo, importe y
 * fecha). No hay fuente de cotizaciones conectada: el valor actual lo
 * actualiza el usuario a mano y la interfaz lo indica.
 */
export interface Position {
  id: string
  /** Nombre del activo. */
  name: string
  /** Importe aportado en céntimos. */
  investedCents: number
  /** Valor actual en céntimos, actualizado manualmente. */
  valueCents: number
  /** Fecha de la aportación `YYYY-MM-DD`. */
  date: string
  /**
   * `true` si el importe invertido salió del dinero líquido registrado en
   * Finax: se descuenta del líquido desde `date` y el patrimonio total no
   * cambia al invertir. Ausente o `false` (posiciones anteriores a este campo,
   * o dinero de fuera de Finax): no toca el líquido.
   */
  fromLiquid?: boolean
  /**
   * Tipo de inversión, para comparar tu mezcla real con la del plan. Ausente
   * (posiciones anteriores a este campo): se deduce del nombre.
   */
  assetType?: PositionAssetType
  /** Comisión anual (TER o gastos corrientes) en centésimas de punto: 20 = 0,20 %. Opcional. */
  feeBp?: number
  /** Código exacto del producto (`finance/units.ts`). Opcional, desde el 2026-12-24. */
  isin?: string
  /** Participaciones que tienes, con hasta 6 decimales: con ellas, el valor sale de escribir el precio. Opcional. */
  units?: number
  /**
   * Valores que ha tenido, de antiguo a reciente y uno por día: se apunta cada
   * vez que cambias el valor (desde el 2026-10-20; lo anterior no se conoce).
   * El último es siempre `valueCents`. La gráfica del patrimonio los usa para
   * enseñar cómo han ido tus inversiones con el tiempo.
   */
  valueHistory?: PositionValue[]
  createdAt: number
  updatedAt: number
}

export interface PositionValue {
  /** `YYYY-MM-DD` */
  date: string
  valueCents: number
}

/** Tipos de inversión del plan (plan/mix.ts) más ahorro seguro y «otro». */
export const POSITION_ASSET_TYPES = ['global-equity', 'bonds', 'risky', 'safe', 'other'] as const
export type PositionAssetType = (typeof POSITION_ASSET_TYPES)[number]

/** Importe que una posición descuenta del líquido (0 si no salió de él). */
export function liquidOutflowCents(p: Pick<Position, 'investedCents' | 'fromLiquid'>): number {
  return p.fromLiquid === true ? p.investedCents : 0
}

export type PositionInput = Omit<Position, 'id' | 'createdAt' | 'updatedAt' | 'valueHistory'>

/* --------------------------------- Deudas --------------------------------- */

/**
 * Deuda introducida a mano (préstamo, tarjeta, financiación, hipoteca). Lo que
 * queda por devolver lo actualiza el usuario, como el valor de una inversión.
 * La cuota se registra como gasto al pagarla: aquí solo se guarda para saber
 * cuánto pesa y cuándo terminas.
 */
export interface Debt {
  id: string
  name: string
  /** Lo que queda por devolver, en céntimos. */
  balanceCents: number
  /** Interés anual (TAE) en centésimas de punto: 850 = 8,5 %. */
  aprBp: number
  /** Cuota mensual en céntimos. */
  monthlyPaymentCents: number
  /**
   * Solo si es a tipo variable (una hipoteca o préstamo «Euríbor + X %»): el
   * diferencial X en centésimas de punto (90 = 0,90 %). El interés que se
   * usa en el plan sigue siendo `aprBp`; esto sirve para estimar la cuota de
   * la próxima revisión con el Euríbor de hoy.
   */
  variableSpreadBp?: number
  createdAt: number
  updatedAt: number
}

export type DebtInput = Omit<Debt, 'id' | 'createdAt' | 'updatedAt'>

/* ---------------------------- Movimientos fijos ---------------------------- */

export const RECURRING_FREQUENCIES = ['weekly', 'monthly', 'yearly'] as const
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number]

/**
 * Movimiento fijo (nómina, alquiler, una suscripción): una plantilla, no
 * dinero. Cada vez que toca, Finax la PROPONE y el usuario la confirma (se
 * crea un `Movement` normal) o la omite. Hasta entonces no cuenta en nada:
 * ni líquido, ni patrimonio, ni AXIS.
 */
export interface RecurringMovement {
  id: string
  /** Cómo lo llamas: «Nómina», «Alquiler», «Spotify». */
  name: string
  type: MovementType
  /** Importe habitual en céntimos; al confirmar cada vez se puede cambiar. */
  amountCents: number
  category: Category
  frequency: RecurringFrequency
  /** Primera vez `YYYY-MM-DD`: de aquí salen el día (de la semana, si es semanal; y el mes, si es anual) de las siguientes. */
  startDate: string
  /** Todas las veces hasta esta fecha (incluida) ya están confirmadas u omitidas. */
  doneThrough?: string
  /** Veces posteriores a `doneThrough` ya confirmadas u omitidas (fuera de orden). */
  handled?: string[]
  createdAt: number
  updatedAt: number
}

export type RecurringMovementInput = Pick<RecurringMovement, 'name' | 'type' | 'amountCents' | 'category' | 'frequency' | 'startDate'>

/* ------------------------------ Configuración ----------------------------- */

/**
 * Configuración de la instalación. Registro único con clave "config".
 * El saldo inicial es el punto de partida del patrimonio y NO es un
 * movimiento del historial (D-14).
 */
export interface AppConfig {
  key: 'config'
  initialBalanceCents: number
  /** Parte del saldo inicial que era efectivo. Ausente: 0 (todo en el banco). */
  initialCashCents?: number
  /** Marca que los datos actuales proceden de la carga de demostración. */
  demo?: boolean
  /** Lo que se comparte con la app AXIS del ecosistema. Ausente: nada. */
  ecosystem?: EcosystemSharing
  /** «Tu plan a 10 años»: las etapas y los extras que has cambiado. Ausente: las propuestas. */
  decade?: DecadeSettings
  configuredAt: number
  updatedAt: number
}
