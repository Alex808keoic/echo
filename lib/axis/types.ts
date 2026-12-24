/**
 * Contrato de AXIS: la capa de inteligencia financiera personal de Finax.
 *
 *   INPUT      FinancialContext (+ AxisMemory + MarketContext + UserProfile)
 *      ↓
 *   ANÁLISIS   AxisEngine  →  señales priorizadas  →  composición
 *      ↓
 *   OUTPUT     AxisResult: AxisAnalysis validado, o «sin análisis» explicado
 *
 * Orden oficial de un análisis (D-26):
 *   DATOS → INTERPRETACIÓN → RECOMENDACIÓN → ALTERNATIVAS → INCERTIDUMBRE
 *   → CONCLUSIÓN / SIGUIENTE PASO
 *
 * AXIS analiza y recomienda; NUNCA ejecuta operaciones. Este módulo no
 * depende de React ni de Dexie: puede ejecutarse y probarse en Node.
 */

/* ================================ INPUT ================================= */

/** Totales de un periodo (mes natural). Importes en céntimos. */
export interface PeriodStats {
  /** `YYYY-MM` */
  key: string
  incomeCents: number
  expenseCents: number
  /** Ingresos − gastos. Puede ser negativo. */
  savingsCents: number
  /** Ahorro / ingresos × 100. `null` cuando no hay ingresos (no es calculable). */
  savingsRatePct: number | null
  movementCount: number
  /** Distribución por categoría, de mayor a menor; los `pct` suman 100. */
  expensesByCategory: CategoryShare[]
  incomeByCategory: CategoryShare[]
  /** Parte puntual (incluida en `incomeCents`/`expenseCents`). Solo existe cuando es mayor que 0. */
  oneOffIncomeCents?: number
  oneOffExpenseCents?: number
}

export interface CategoryShare {
  label: string
  cents: number
  pct: number
}

/**
 * Totales de un mes CERRADO (anterior al mes de `asOf`) con al menos un
 * movimiento. Dato interno para reglas y previsiones: no va a ningún prompt.
 */
export interface ClosedMonth {
  /** `YYYY-MM` */
  key: string
  incomeCents: number
  expenseCents: number
  movementCount: number
  /** Parte puntual (incluida en `incomeCents`/`expenseCents`): no cuenta como habitual. Solo existe cuando es mayor que 0. */
  oneOffIncomeCents?: number
  oneOffExpenseCents?: number
  /**
   * El mes en que empezaste a usar Finax, si fue a mitad de mes y no apuntaste nada de antes: lo anterior está
   * en el saldo inicial, así que sus cifras no son las de un mes normal y no cuentan como habituales (2026-11-07).
   */
  partial?: true
  /** Solo en un mes `partial`: días desde que empezaste hasta fin de mes (su gasto cuenta como ritmo diario, 2026-11-08). */
  trackedDays?: number
  /**
   * Ingresos fijos (paga, nómina) que tocaban ese mes y siguen pendientes de confirmar. No son dinero real
   * (no están en `incomeCents`), pero sí cuentan para lo habitual: el ingreso existe aunque no lo hayas confirmado.
   */
  pendingFixedIncomeCents?: number
}

export interface WealthPoint {
  /** `YYYY-MM-DD` */
  date: string
  /** Patrimonio líquido al cierre de ese día. */
  cents: number
}

/**
 * Estado de un objetivo en el reparto automático (`allocateObjectives`):
 * - `in-progress`: activo y el líquido aún no llega a su meta;
 * - `covered`: activo y el reparto actual llega a la meta (puede dejar de
 *   estarlo si baja el líquido);
 * - `achieved`: marcado a mano como conseguido; fuera del reparto, al 100 %.
 */
export type ObjectiveStatus = 'in-progress' | 'covered' | 'achieved'

export interface ObjectiveContext {
  id: string
  name: string
  targetCents: number
  /** Lo asignado por el reparto automático (la meta si está conseguido); nunca el `currentCents` guardado. */
  currentCents: number
  /** De `currentCents`, lo que sale de tus inversiones (solo objetivos lejanos; ausente si es 0). Puede subir o bajar. */
  investedCents?: number
  /** De `currentCents`, lo que sale de lo que tienes en ahorro seguro (solo objetivos con fecha; ausente si es 0). */
  safeCents?: number
  remainingCents: number
  /** 0–100, nunca por encima de la meta. */
  progressPct: number
  /** Sin nada pendiente ahora: cubierto o conseguido. Para distinguirlos, `status`. */
  completed: boolean
  /** Ausente en contextos de clientes anteriores a la fase B1: se deriva de `completed`. */
  status?: ObjectiveStatus
  /** Posición en el reparto (1 = el primero); `null` si está conseguido. */
  rank?: number | null
  /** Lo que falta a los objetivos que van antes en el reparto (para el ritmo en cascada). */
  aheadRemainingCents?: number
  /** `YYYY-MM-DD`, cuando existe. */
  targetDate?: string
  /** Meses (aprox., puede ser fraccionario) hasta la fecha objetivo; negativo si ya pasó. */
  monthsLeft?: number
  /** «Al llegar la fecha, sigue creciendo»: largo plazo aunque quede poco (finance/objectives `isLongGoal`). */
  keepGrowing?: true
  /**
   * Ahorro mensual necesario para llegar a tiempo, en cascada: incluye lo que
   * falta a los objetivos que van antes (el ahorro llega primero a ellos).
   */
  requiredMonthlyCents?: number
  /** Días desde su creación. */
  ageDays: number
}

export interface PositionContext {
  id: string
  name: string
  investedCents: number
  valueCents: number
  /** Peso sobre el valor total invertido, 0–100 (los pesos suman 100). */
  weightPct: number
  /** Fecha de la aportación, solo si salió de tu líquido: con ella el plan sabe qué meses ya cumpliste. */
  investedOn?: string
  /** Tipo de inversión (el guardado o, si no hay, el deducido del nombre). */
  assetType?: PositionAssetType
  /** Comisión anual en %, si la has indicado. */
  feePct?: number
  /** Subida o bajada sobre lo aportado, en % (plan/performance.ts). */
  changePct?: number
  /** Frente al valor apuntado hace un mes, en %; ausente si no lo hay. */
  monthChangePct?: number
  /** Frente al valor apuntado hace un año, en %; ausente si no lo hay. */
  yearChangePct?: number
  /** Días desde el último valor apuntado. */
  valueAgeDays?: number
}

export interface DebtContext {
  id: string
  name: string
  /** Lo que queda por devolver. */
  balanceCents: number
  /** Interés anual (TAE), en %. */
  aprPct: number
  monthlyPaymentCents: number
  /** Meses que faltan con la cuota actual; `null` si con ella no se termina. */
  monthsLeft: number | null
}

export type ContextLevel = 'none' | 'limited' | 'sufficient'

/** Qué sabe AXIS sobre la fiabilidad del contexto. Hechos, no inferencias. */
export interface ContextQuality {
  level: ContextLevel
  hasInitialBalance: boolean
  movementCount: number
  /** Días distintos con movimientos (puntos reales de evolución). */
  historyDays: number
  /** Meses distintos con movimientos. */
  monthsWithData: number
  hasPreviousPeriod: boolean
  hasObjectives: boolean
  hasInvestments: boolean
  /** Los datos proceden de la carga de demostración. */
  isDemo: boolean
}

/** Contexto financiero preparado para AXIS. Sale íntegro de los datos locales. */
export interface FinancialContext {
  /** Fecha de referencia `YYYY-MM-DD`. */
  asOf: string
  wealth: {
    totalCents: number
    liquidCents: number
    investedCents: number
    /** Parte del líquido que el usuario tiene reservada en objetivos (lo que cuenta de las inversiones no entra). */
    reservedForObjectivesCents: number
    initialBalanceCents: number
  }
  flows: {
    current: PeriodStats
    previous: PeriodStats
    /** Variación % vs. periodo anterior; `null` sin base válida. */
    incomeChangePct: number | null
    expenseChangePct: number | null
    /** Evolución real del patrimonio líquido (un punto por día con movimientos). */
    history: WealthPoint[]
    /**
     * Últimos meses cerrados con datos (como mucho 6, del más reciente al más
     * antiguo). Solo para cálculos internos (gasto habitual de las previsiones):
     * `minimalContext` lo quita antes de enviar el contexto al modelo.
     */
    closedMonths: ClosedMonth[]
    /** Ingresos fijos mensuales apuntados en «Fijos» (paga, nómina): base del plan provisional. Solo si hay alguno. */
    fixedMonthlyIncomeCents?: number
    /** Gastos fijos de «Fijos» al mes (los anuales, entre 12): suelo del gasto del plan provisional. Solo si hay alguno. */
    fixedMonthlyExpenseCents?: number
  }
  objectives: ObjectiveContext[]
  investments: {
    positions: PositionContext[]
    totalInvestedCents: number
    totalValueCents: number
    /** Peso de las inversiones sobre el patrimonio total, 0–100. */
    shareOfWealthPct: number
  }
  /** Deudas, de la más cara a la más barata. Solo existe si hay alguna (contextos anteriores no la traen). */
  debts?: DebtContext[]
  quality: ContextQuality
}

/**
 * Memoria de AXIS. Contexto adicional aportado por el usuario o por
 * análisis anteriores. NUNCA es fuente de verdad financiera: los importes
 * salen siempre de `FinancialContext`.
 */
export interface AxisMemory {
  preferences?: {
    /** Horizonte o actitud declarada por el usuario, en sus palabras. */
    riskAttitude?: string
    notes?: string[]
  }
  previousConclusions?: Array<{ generatedAt: string; summary: string }>
  /**
   * Memorias que el usuario ha aceptado guardar en conversaciones con AXIS
   * (preferencias, decisiones, planes). Vista reducida de `UserMemory`
   * (lib/axis/chat/types.ts); la `id` permite actualizarlas sin duplicar.
   */
  userMemories?: Array<{ id: string; content: string; category: string; importance: string; fecha: string; hecho?: MemoryFact }>
  /**
   * Hechos estructurados de las memorias aceptadas (`UserMemory.fact`), con lo
   * justo para derivar el perfil (`profileFromMemory`): id y fecha de
   * actualización para desempatar. No va a ningún prompt. Viene del cliente:
   * se valida al derivar, nunca se confía en su forma.
   */
  profileFacts?: ProfileFactEntry[]
}

/** Un hecho de perfil tal y como viaja en `AxisMemory.profileFacts`. */
export interface ProfileFactEntry {
  id: string
  updatedAt: number
  fact: MemoryFact
}

/**
 * Contexto de mercado: vista reducida de la investigación pública, personalizada
 * en el dispositivo (ver lib/market). Opcional: AXIS funciona igual sin él.
 */
import type { MarketContext } from '../market/types'
import type { PositionAssetType } from '../types'
import type { DecisionProfile, MemoryFact, ProfileInfluence, UserProfile } from './profile/types'

export type { MarketContext }

export interface AxisInput {
  context: FinancialContext
  memory?: AxisMemory
  market?: MarketContext | null
  /**
   * Perfil estructurado del usuario (lib/axis/profile). Si falta, `decide()`
   * lo deriva de `memory.profileFacts`; sin hechos, decide exactamente igual
   * que con un perfil vacío. Se reconcilia con el contexto dentro de
   * `decide()`; nunca aporta cifras del FinancialContext.
   */
  profile?: UserProfile
}

/* =============================== ANÁLISIS =============================== */

export type Priority = 'critical' | 'high' | 'medium' | 'low'

/** `forecast`: previsiones (fase 5). Siempre detrás de todo lo demás, para no desplazar ninguna señal existente. */
export type SignalDomain = 'income' | 'expenses' | 'savings' | 'debts' | 'objectives' | 'investments' | 'market' | 'forecast'

/** Pantalla de Finax donde continuar. AXIS solo propone; nunca ejecuta. */
export type AxisDestination = 'inicio' | 'dinero' | 'movimientos' | 'estadisticas' | 'objetivos' | 'inversiones' | 'plan' | 'guia'

export interface AxisNextStep {
  label: string
  to?: AxisDestination
}

/**
 * Una señal detectada por una regla. Cada señal conecta un dato objetivo con
 * su lectura y, si procede, con una recomendación concreta.
 */
export interface Signal {
  id: string
  domain: SignalDomain
  priority: Priority
  /** DATO: observación objetiva, con cifras reales. */
  fact: string
  /** INTERPRETACIÓN: qué significa ese dato. */
  interpretation: string
  recommendation?: DecidedRecommendation
  alternative?: AxisAlternative
  uncertainty?: AxisUncertainty
  /**
   * Cómo ha influido el perfil del usuario en esta señal, si lo ha hecho.
   * Solo existe cuando hay influencia real (nunca vacío ni `undefined`
   * explícito): sin perfil, la señal es idéntica a la de siempre.
   */
  profileInfluence?: ProfileInfluence[]
}

/* ================================ OUTPUT ================================ */

export type Confidence = 'alta' | 'media' | 'baja'

/* =============================== DECISIÓN =============================== */

/**
 * Decisión de AXIS: qué ha concluido sobre la situación ANTES de que nadie
 * la redacte. La produce `decide()` (lib/axis/core/decision.ts) solo con
 * reglas deterministas; nunca un modelo de lenguaje. Es serializable y es la
 * única fuente de «qué recomendar»: la redacción local (`render`) y, en fases
 * posteriores, el modelo de lenguaje se limitan a expresarla.
 *
 * Con `level === 'none'` no hay situación que interpretar: `facts` son los
 * datos que sí se conocen y `missing` lo que hace falta para razonar.
 */
export interface AxisDecision {
  context: FinancialContext
  level: ContextLevel
  /** Todas las señales, ya priorizadas por las reglas. */
  signals: Signal[]
  /** Señal que lidera la lectura (la de mayor prioridad), si hay alguna. */
  lead: Signal | null
  /** Señales que llegan a la lectura, acotadas para limitar el ruido. */
  relevant: Signal[]
  /** Hechos con cifras reales, ya seleccionados y acotados. */
  facts: string[]
  /** Una única recomendación principal; `null` = no actuar también es una decisión. */
  recommendation: DecidedRecommendation | null
  alternatives: AxisAlternative[]
  /** Incertidumbres concretas (de las señales) y de calidad de los datos, acotadas. Puede estar vacía. */
  uncertainties: AxisUncertainty[]
  confidence: Confidence
  /** Qué necesita AXIS para poder razonar (solo sin análisis). */
  missing: Array<{ label: string; to?: AxisDestination }>
  /** Siguiente paso decidido, si lo hay. */
  nextStep?: AxisNextStep
  basedOnDemoData: boolean
  /**
   * Perfil del usuario tal y como se ha aplicado: campos reconciliados con el
   * contexto y toda su influencia (trazable por señal). Siempre presente:
   * «sin perfil» es un estado declarado (campos vacíos, influencia vacía).
   */
  profile: DecisionProfile
}

export interface AxisData {
  /** Observaciones objetivas con cifras reales, ya priorizadas. */
  facts: string[]
}

export interface AxisInterpretation {
  summary: string
  /** Señales que sustentan la lectura, en orden de relevancia. */
  signals: Array<{ id: string; priority: Priority; text: string }>
}

/**
 * ACCIÓN de una recomendación: qué está recomendando AXIS, en forma cerrada y
 * determinista. La producen las reglas (nunca el modelo de lenguaje) y es lo
 * que licencia los consejos que el modelo puede expresar (lib/text/advice.ts).
 * Hoy ninguna regla produce invertir/comprar/vender: no existen como verbos.
 * `pay-debt`: dedicar el ahorro a devolver antes una deuda cara (auditoría A3).
 */
export const ACTION_VERBS = ['allocate', 'reserve', 'define', 'review', 'register', 'adjust', 'hold', 'complete-cushion', 'pay-debt', 'decide'] as const
export type ActionVerb = (typeof ACTION_VERBS)[number]
export const ACTION_TARGETS = ['objective', 'position', 'category', 'cushion', 'data', 'none'] as const
export type ActionTarget = (typeof ACTION_TARGETS)[number]

export interface AxisAction {
  verb: ActionVerb
  target: ActionTarget
  /** Id del objetivo o posición, o etiqueta de la categoría / clave de clase de activo, cuando la acción apunta a una concreta. */
  targetId?: string
}

export interface AxisRecommendation {
  what: string
  why: string
  nextStep?: AxisNextStep
  /**
   * Presente siempre que la recomendación la ha producido AXIS (reglas, decisión,
   * fusión Decision First). Ausente solo en la salida del modo legacy, donde el
   * modelo redacta la recomendación y no puede fabricar una acción.
   */
  action?: AxisAction
}

/** Recomendación decidida por AXIS: la acción es obligatoria. */
export type DecidedRecommendation = AxisRecommendation & { action: AxisAction }

export interface AxisAlternative {
  name: string
  summary: string
}

export interface AxisUncertainty {
  title: string
  detail: string
}

export interface AxisConclusion {
  summary: string
  nextStep?: AxisNextStep
}

export interface AxisEngineInfo {
  id: 'local-rules' | 'external-ai'
  label: string
  /** `true` solo cuando el análisis lo ha producido un modelo de IA real. */
  isAI: boolean
}

export interface AxisAnalysis {
  /** Frase corta para las tarjetas de Inicio / Mi Dinero / Estadísticas. */
  headline: string
  data: AxisData
  interpretation: AxisInterpretation
  /** Ausente cuando la conclusión es no actuar: también es una respuesta válida. */
  recommendation: AxisRecommendation | null
  alternatives: AxisAlternative[]
  uncertainty: {
    items: AxisUncertainty[]
    confidence: Confidence
  }
  conclusion: AxisConclusion
  /** El análisis se ha hecho sobre datos de demostración. */
  basedOnDemoData: boolean
  generatedAt: string
  engine: AxisEngineInfo
}

/** Resultado del motor: un análisis validado, o una explicación de por qué no. */
export type AxisResult =
  | { status: 'analysis'; analysis: AxisAnalysis }
  | {
      status: 'no-analysis'
      message: string
      /** Datos que sí se conocen, para seguir siendo útil sin análisis. */
      facts: string[]
      /** Qué necesita AXIS para poder razonar. */
      needs: Array<{ label: string; to?: AxisDestination }>
      /** Acción más útil ahora mismo. */
      nextStep: AxisNextStep
      engine: AxisEngineInfo
    }

export interface AxisEngine {
  info: AxisEngineInfo
  analyze(input: AxisInput): Promise<AxisResult>
}
