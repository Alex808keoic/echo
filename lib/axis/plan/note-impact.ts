/**
 * Fase 4 — «Esto cambia tu plan así»: una nota SIN cifras («he tenido un imprevisto con el coche», «este mes me
 * voy de viaje») cambia el plan igual que un dato numérico.
 *
 *   1. `interpretNote`: reglas fijas leen la nota y dicen qué tipo de cambio es (imprevisto, cambio de ingresos,
 *      gasto que viene, cambio de prioridades o de situación), estiman el importe aunque no haya cifras («un
 *      imprevisto con el coche suele ser 200–800 €») y qué cambiaría en tus datos. Ante la duda, `null`: el usuario
 *      elige el tipo (`readingForChoice`).
 *   2. `buildNoteChanges`: con el importe y la fecha que el usuario acepta (o ajusta), los cambios concretos.
 *   3. `note-preview.ts` los aplica a una COPIA para enseñar el antes y el después; solo «Aceptar» los guarda
 *      (`lib/db/note-impact.ts`), por las mismas vías de siempre (movimiento, objetivo, dato de perfil) o, si es
 *      un cambio de cada mes, como ajuste de la nota (`PlanAdjustment`).
 *
 * Pura y determinista: la IA no decide nada. Nunca cambia el plan sin confirmación.
 */
import { formatCents } from '../../money'
import { extractFigures } from '../core/figures'
import { monthKeyOf } from '../context'
import type { ExpenseCategory } from '../../types'
import type { Horizon, MemoryFact } from '../profile/types'
import type { PlanAdjustment } from '../chat/types'

export type NoteKind = 'imprevisto' | 'ingresos' | 'gasto-futuro' | 'prioridades' | 'situacion' | 'plazo'

export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  imprevisto: 'Imprevisto',
  ingresos: 'Cambio de ingresos',
  'gasto-futuro': 'Gasto que viene',
  prioridades: 'Cambio de prioridades',
  situacion: 'Situación personal',
  plazo: 'Tu plazo',
}

/** Qué cambiaría en tus datos (sin importe todavía). */
export type NoteAction =
  | { kind: 'one-off-expense'; category: ExpenseCategory; motivo: string }
  | { kind: 'one-off-income'; motivo: string }
  | { kind: 'goal'; name: string }
  | { kind: 'monthly'; side: 'income' | 'expense'; sign: 1 | -1 }
  | { kind: 'fact'; fact: MemoryFact }
  /** Un objetivo pasa a ser el primero del reparto (`objectiveId` vacío: lo elige el usuario). */
  | { kind: 'first-goal'; objectiveId: string; name: string }

export interface NoteEstimate {
  lowCents: number
  highCents: number
  /** De dónde sale: un coste típico, o un % de lo que ingresas o gastas al mes. */
  basis: 'typical' | 'income' | 'spending'
}

export interface NoteReading {
  kind: NoteKind
  topic: string
  /** Lo que ha pasado, en pocas palabras («Imprevisto con el coche»). */
  title: string
  /** Lo que significa para tu plan, como lo diría un asesor. Sin cifras: las pone la propuesta. */
  meaning: string
  estimate: NoteEstimate | null
  /** Importe propuesto: la cifra de la nota o el centro de la estimación. `null`: hay que preguntarlo. */
  amountCents: number | null
  amountFromNote: boolean
  /** Etiqueta del importe en el formulario; `null` si el cambio no lleva importe. */
  amountLabel: string | null
  /** Solo en un gasto que viene: en cuántos meses hace falta el dinero (0 = este mes). */
  monthsAhead: number | null
  actions: NoteAction[]
}

/** Lo que la interpretación necesita de tus datos: ingreso y gasto habituales y tus objetivos activos. */
export interface NoteBasis {
  asOf: string
  incomeCents: number | null
  spendingCents: number | null
  objectives: ReadonlyArray<{ id: string; name: string }>
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Redondeo amable: a 10 € por debajo de 200 €, a 50 € hasta 2.000 € y a 100 € por encima. */
export function roundEstimate(cents: number): number {
  const step = cents < 20_000 ? 1_000 : cents < 200_000 ? 5_000 : 10_000
  return Math.max(step, Math.round(cents / step) * step)
}

type EstimateRule = { euros: [number, number] } | { pct: [number, number]; of: 'income' | 'spending' }

interface Topic {
  id: string
  kind: NoteKind
  test: RegExp
  title: string
  meaning: string
  estimate?: EstimateRule
  /** Sin estimación: el importe es todo tu ingreso (te quedas sin él). */
  wholeIncome?: true
  amountLabel?: string
  actions: NoteAction[]
  /** Un imprevisto con fecha futura se planifica como gasto que viene, con este nombre de objetivo. */
  goalName?: string
  /** Meses por defecto si es un gasto que viene y la nota no dice cuándo. */
  defaultMonths?: number
}

const SOON = /\b(el mes que viene|la semana que viene|proxim[oa]s? (mes|semana|ano)|dentro de|voy a tener que|en (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|verano|navidad|semana santa|primavera|otono))\b/

/**
 * Temas, en orden: el primero que encaja gana. Las estimaciones son costes típicos en España, redondos y
 * prudentes; se enseñan como rango y el usuario siempre puede cambiar el importe.
 */
const TOPICS: readonly Topic[] = [
  // Situación personal y laboral (primero: pesan más que cualquier gasto).
  {
    id: 'job-loss',
    kind: 'situacion',
    test: /\b(me he quedado sin (trabajo|curro|empleo)|me quedo sin (trabajo|curro|empleo)|me (han )?despedido|me despiden|estoy en (el )?paro|me he quedado en (el )?paro|desemplead[oa])\b/,
    title: 'Te has quedado sin trabajo',
    meaning: 'Sin sueldo, manda el colchón: tu plan deja de invertir lo nuevo, pide un colchón más grande y te dice cuánto aguantas con lo que tienes.',
    wholeIncome: true,
    amountLabel: 'Lo que dejas de ingresar al mes',
    actions: [
      { kind: 'fact', fact: { kind: 'work', value: 'unemployed' } },
      { kind: 'monthly', side: 'income', sign: -1 },
    ],
  },
  {
    id: 'allowance-loss',
    kind: 'ingresos',
    test: /\b(ya no me dan (la )?paga|me (han )?quitado la paga|me quitan la paga|sin paga)\b/,
    title: 'Ya no tienes paga',
    meaning: 'Sin ese ingreso, lo que te sobra cada mes baja: tu plan reparte menos y cuida antes el colchón.',
    wholeIncome: true,
    amountLabel: 'Lo que dejas de ingresar al mes',
    actions: [{ kind: 'monthly', side: 'income', sign: -1 }],
  },
  {
    id: 'raise',
    kind: 'ingresos',
    test: /\b(me (han )?sub\w* (el sueldo|la paga|el salario)|subida de (sueldo|salario)|aumento de (sueldo|salario)|me (han )?ascendido|un ascenso|cobro mas|gano mas|me dan mas paga)\b/,
    title: 'Te han subido el sueldo',
    meaning: 'Una subida es la mejor ocasión para ahorrar más sin notarlo: tu plan la reparte antes de que se vaya en gasto.',
    estimate: { pct: [3, 10], of: 'income' },
    amountLabel: 'Cuánto más al mes (neto)',
    actions: [{ kind: 'monthly', side: 'income', sign: 1 }],
  },
  {
    id: 'pay-cut',
    kind: 'ingresos',
    test: /\b(me (han )?baj\w* (el sueldo|la paga|el salario)|cobro menos|gano menos|reduccion de (jornada|sueldo|salario)|media jornada|erte|me dan menos paga)\b/,
    title: 'Te han bajado el sueldo',
    meaning: 'Con menos ingreso, lo primero es que te siga sobrando algo: tu plan reparte menos y no toca tu colchón.',
    estimate: { pct: [10, 30], of: 'income' },
    amountLabel: 'Cuánto menos al mes (neto)',
    actions: [{ kind: 'monthly', side: 'income', sign: -1 }],
  },
  {
    id: 'windfall',
    kind: 'ingresos',
    test: /\b(paga extra|bonus|herencia|me ha tocado|loteria|premio|me devuelve hacienda|devolucion de (hacienda|la renta)|me (han )?regalado dinero)\b/,
    title: 'Has recibido un dinero extra',
    meaning: 'Un dinero que no se repite no cambia lo de cada mes: tu plan lo reparte una vez (colchón, deudas caras, objetivos y, lo que sobre, inversión).',
    amountLabel: 'Cuánto has recibido',
    actions: [{ kind: 'one-off-income', motivo: 'Dinero extra' }],
  },
  {
    id: 'dependents',
    kind: 'situacion',
    test: /\b(voy a ser (padre|madre)|(estoy|esta|esta) embarazad[oa]|un bebe|mi hij[oa]|nuestro hij[oa]|a mi cargo|dependen de mi|cuido de mis padres|me hago cargo de)\b/,
    title: 'Alguien depende ahora de ti',
    meaning: 'Un imprevisto ya no te afecta solo a ti: tu plan pide 3 meses más de colchón y cuenta con el gasto nuevo de cada mes.',
    estimate: { euros: [200, 500] },
    amountLabel: 'Gasto nuevo al mes',
    actions: [
      { kind: 'fact', fact: { kind: 'dependents', value: true } },
      { kind: 'monthly', side: 'expense', sign: 1 },
    ],
  },
  {
    id: 'move-out',
    kind: 'situacion',
    test: /\b(me independizo|me voy a vivir sol[oa]|me voy a vivir con|me voy de casa|alquilo un piso|piso de alquiler|empiezo a pagar (el )?alquiler)\b/,
    title: 'Te independizas',
    meaning: 'El alquiler y los gastos de la casa pesan todos los meses: tu plan cuenta con ellos y ajusta lo que te sobra y el colchón.',
    estimate: { euros: [500, 900] },
    amountLabel: 'Gasto nuevo al mes (alquiler, luz, internet…)',
    actions: [{ kind: 'monthly', side: 'expense', sign: 1 }],
  },
  {
    id: 'self-employed',
    kind: 'situacion',
    test: /\b(me hago autonom[oa]|soy autonom[oa]|freelance|por mi cuenta|ingresos (variables|irregulares)|cobro (irregular|cuando)|mis ingresos cambian)\b/,
    title: 'Tus ingresos cambian de un mes a otro',
    meaning: 'Con ingresos que suben y bajan, el colchón tiene que ser de 6 meses de gasto en vez de 3.',
    actions: [{ kind: 'fact', fact: { kind: 'irregularIncome', value: true } }],
  },
  {
    id: 'new-fixed',
    kind: 'situacion',
    test: /\b(gimnasio|me he apuntado a|suscripcion|cuota (mensual|nueva)|seguro nuevo|un seguro de)\b/,
    title: 'Un gasto fijo nuevo',
    meaning: 'Un gasto de cada mes pesa todo el año: tu plan cuenta con él en lo que te sobra.',
    estimate: { euros: [20, 50] },
    amountLabel: 'Cuánto al mes',
    actions: [{ kind: 'monthly', side: 'expense', sign: 1 }],
  },
  // Prioridades.
  {
    id: 'less-risk',
    kind: 'prioridades',
    test: /\b(no quiero arriesgar|prefiero no arriesgar|menos riesgo|me da miedo (la bolsa|invertir|perder)|no quiero perder (dinero|nada)|algo mas seguro)\b/,
    title: 'Prefieres no arriesgar',
    meaning: 'Tu plan invierte una parte más pequeña a largo plazo (un 20 % de lo que te sobra) y deja el resto a salvo.',
    actions: [{ kind: 'fact', fact: { kind: 'riskAttitude', value: 'conservative' } }],
  },
  {
    id: 'more-risk',
    kind: 'prioridades',
    test: /\b(quiero arriesgar mas|mas riesgo|quiero invertir mas|invertir mas|me da igual (el riesgo|los altibajos))\b/,
    title: 'Quieres invertir más',
    meaning: 'Con un perfil dinámico, tu plan lleva más de lo que te sobra a largo plazo (un 60 %), siempre después del colchón y tus objetivos cercanos.',
    actions: [{ kind: 'fact', fact: { kind: 'riskAttitude', value: 'dynamic' } }],
  },
  {
    id: 'bigger-cushion',
    kind: 'prioridades',
    test: /\b(mas colchon|colchon mas grande|mas (reserva|fondo de emergencia)|tener mas ahorrado por si)\b/,
    title: 'Quieres un colchón más grande',
    meaning: 'Tu plan llenará el colchón hasta esa cifra antes de invertir.',
    estimate: { pct: [600, 600], of: 'spending' },
    amountLabel: 'Mínimo que quieres tener siempre',
    actions: [{ kind: 'fact', fact: { kind: 'minLiquidity', cents: 0 } }],
  },
  {
    id: 'save-more',
    kind: 'prioridades',
    test: /\b(quiero ahorrar mas|ahorrar mas|gastar menos|recortar (gastos|en)|voy a recortar|apretarme el cinturon)\b/,
    title: 'Quieres gastar menos',
    meaning: 'Si recortas, te sobra más cada mes y tu plan lo reparte: primero el colchón y tus objetivos, luego la inversión.',
    estimate: { pct: [5, 15], of: 'spending' },
    amountLabel: 'Cuánto menos al mes',
    actions: [{ kind: 'monthly', side: 'expense', sign: -1 }],
  },
  // Compras planificadas (antes que los imprevistos del mismo tema).
  {
    id: 'car-purchase',
    kind: 'gasto-futuro',
    test: /\bcomprar\w* (un |una |el |la |otro |otra )?(coche|moto)\b/,
    title: 'Quieres comprar un coche',
    meaning: 'Un gasto grande con fecha es un objetivo: tu plan aparta dinero para él cada mes y te dice si llega a tiempo.',
    estimate: { euros: [6_000, 15_000] },
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Coche' }],
    defaultMonths: 12,
  },
  // Imprevistos (gasto ya o casi ya).
  {
    id: 'car',
    kind: 'imprevisto',
    test: /\b(coche|taller|itv|neumatic\w*|ruedas?|moto|embrague|frenos|grua|chapa)\b/,
    title: 'Imprevisto con el coche',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [200, 800] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Transporte', motivo: 'Imprevisto con el coche' }],
    goalName: 'Coche (reparación)',
  },
  {
    id: 'health',
    kind: 'imprevisto',
    test: /\b(dentista|muelas?|empaste|ortodoncia|medic[oa]|fisio\w*|gafas|lentillas|hospital|operacion|urgencias|farmacia|me he puesto malo)\b/,
    title: 'Un gasto de salud',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [80, 600] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Salud', motivo: 'Gasto de salud' }],
    goalName: 'Salud',
  },
  {
    id: 'home-repair',
    kind: 'imprevisto',
    test: /\b(caldera|lavadora|nevera|frigorifico|electrodomestic\w*|horno|calentador|termo|gotera|fontanero|cerrajero|averia en casa)\b/,
    title: 'Una avería en casa',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [150, 700] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Vivienda', motivo: 'Avería en casa' }],
    goalName: 'Arreglo de casa',
  },
  {
    id: 'device-broken',
    kind: 'imprevisto',
    test: /\b(movil|telefono|ordenador|portatil|tablet|pantalla)\b.*\b(roto|rota|rompi\w*|se me ha caido|perdido|robado|estropead[oa]|no funciona|averiad[oa])\b|\b(roto|rota|rompi\w*|se me ha caido|perdido|robado|estropead[oa])\b.*\b(movil|telefono|ordenador|portatil|tablet)\b/,
    title: 'Se te ha roto el móvil o el ordenador',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [150, 700] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Otros', motivo: 'Móvil u ordenador' }],
  },
  {
    id: 'device-purchase',
    kind: 'gasto-futuro',
    test: /\b(movil|telefono|ordenador|portatil|tablet|consola)\b/,
    title: 'Quieres un móvil u ordenador nuevo',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta dinero para él y te dice si llega a tiempo.',
    estimate: { euros: [200, 900] },
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Móvil u ordenador' }],
    defaultMonths: 3,
  },
  {
    id: 'fine',
    kind: 'imprevisto',
    test: /\b(multa|sancion|recargo)\b/,
    title: 'Una multa',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [100, 600] },
    amountLabel: 'Cuánto es',
    actions: [{ kind: 'one-off-expense', category: 'Otros', motivo: 'Multa' }],
  },
  {
    id: 'pet',
    kind: 'imprevisto',
    test: /\b(veterinari\w*|perro|perra|gato|gata|mascota)\b/,
    title: 'Un gasto con tu mascota',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [80, 400] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Otros', motivo: 'Veterinario' }],
    goalName: 'Veterinario',
  },
  // Gastos que vienen.
  {
    id: 'getaway',
    kind: 'gasto-futuro',
    test: /\b(escapada|fin de semana fuera|un finde fuera)\b/,
    title: 'Una escapada',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue, sin tocar tu colchón.',
    estimate: { euros: [150, 400] },
    amountLabel: 'Cuánto te gastarás',
    actions: [{ kind: 'goal', name: 'Escapada' }],
    defaultMonths: 1,
  },
  {
    id: 'trip',
    kind: 'gasto-futuro',
    test: /\b(viaje|viajar|vacaciones|me voy de|vuelos?|hotel|irme a)\b/,
    title: 'Un viaje',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue, sin tocar tu colchón.',
    estimate: { euros: [300, 1_200] },
    amountLabel: 'Cuánto te gastarás',
    actions: [{ kind: 'goal', name: 'Viaje' }],
    defaultMonths: 3,
  },
  {
    id: 'wedding',
    kind: 'gasto-futuro',
    test: /\b(boda|bautizo|comunion|despedida)\b/,
    title: 'Una celebración',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue (regalo, ropa, viaje…).',
    estimate: { euros: [150, 500] },
    amountLabel: 'Cuánto te gastarás',
    actions: [{ kind: 'goal', name: 'Celebración' }],
    defaultMonths: 3,
  },
  {
    id: 'gifts',
    kind: 'gasto-futuro',
    test: /\b(regalos?|navidad|reyes|cumpleanos)\b/,
    title: 'Regalos',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue.',
    estimate: { euros: [100, 400] },
    amountLabel: 'Cuánto te gastarás',
    actions: [{ kind: 'goal', name: 'Regalos' }],
    defaultMonths: 1,
  },
  {
    id: 'driving',
    kind: 'gasto-futuro',
    test: /\b(autoescuela|carne?t de conducir|sacarme el carne?t)\b/,
    title: 'El carnet de conducir',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta dinero para él y te dice si llega a tiempo.',
    estimate: { euros: [600, 1_200] },
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Carnet de conducir' }],
    defaultMonths: 6,
  },
  {
    id: 'studies',
    kind: 'gasto-futuro',
    test: /\b(matricula|master|universidad|academia|curso|libros de texto|estudios)\b/,
    title: 'Un gasto de estudios',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta dinero para él y te dice si llega a tiempo.',
    estimate: { euros: [300, 1_200] },
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Estudios' }],
    defaultMonths: 3,
  },
  {
    id: 'moving',
    kind: 'gasto-futuro',
    test: /\b(mudanza|me mudo)\b/,
    title: 'Una mudanza',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue, sin tocar tu colchón.',
    estimate: { euros: [300, 1_000] },
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Mudanza' }],
    defaultMonths: 2,
  },
  // Genéricos: entienden el tipo, pero no el tema.
  {
    id: 'future-generic',
    kind: 'gasto-futuro',
    test: /\b(voy a (tener que )?gastar|tendre que pagar|me toca pagar|un gasto grande)\b/,
    title: 'Un gasto que viene',
    meaning: 'Un gasto con fecha es un objetivo: tu plan aparta el dinero antes de que llegue, sin tocar tu colchón.',
    amountLabel: 'Cuánto costará',
    actions: [{ kind: 'goal', name: 'Gasto previsto' }],
    defaultMonths: 3,
  },
  {
    id: 'unexpected',
    kind: 'imprevisto',
    test: /\b(imprevisto|inesperad[oa]|se me ha roto|averia|me ha surgido|un susto)\b/,
    title: 'Un imprevisto',
    meaning: 'Un imprevisto sale de tu dinero de hoy, no de lo de cada mes: baja lo que tienes y tu plan vuelve a llenar primero el colchón.',
    estimate: { euros: [100, 500] },
    amountLabel: 'Cuánto crees que te costará',
    actions: [{ kind: 'one-off-expense', category: 'Otros', motivo: 'Imprevisto' }],
    goalName: 'Imprevisto',
  },
  // Lo que todavía no cambia tus números (2026-12-11): se entiende, pero no suma nada.
  {
    id: 'aspiration',
    kind: 'situacion',
    test: /\b(cuanto mas dinero|lo maximo (posible|que pueda)|maximizar|tener mas dinero|ahorrar (todo )?lo (que pueda|maximo)|no preocuparme (tanto )?(del|por el) dinero)\b/,
    title: 'Quieres que tu dinero crezca lo más posible',
    meaning: 'Es lo que ya busca tu plan, con el riesgo y el plazo de tu perfil: no cambia tus números.',
    actions: [],
  },
]

/**
 * Ingresos que esperas pero aún no cobras («espero que me suban la paga», «planeo hacer trabajos»): prudencia de
 * asesor, no cuentan hasta que lleguen. Va antes que los demás temas: «espero un aumento de mi paga» no es una subida.
 */
const FUTURE_INCOME: Topic = {
  id: 'future-income',
  kind: 'ingresos',
  test: /\b(espero|planeo|pienso|quiero|me gustaria|voy a intentar|cuando (cumpla|tenga)|en el futuro|mas adelante|a los \d{1,2} anos)\b[^.]*\b(ingres\w*|paga|sueldo|salario|trabaj\w*|cobrar|ganar)\b/,
  title: 'Ingresos que esperas más adelante',
  meaning: 'Lo que todavía no ha pasado no cuenta: tu plan usará ese dinero cuando lo cobres. Cuando llegue, apúntalo y el plan se ajusta solo.',
  actions: [],
}

const HORIZON_LABEL: Record<Horizon, string> = { short: 'menos de 2 años', medium: 'de 2 a 5 años', long: 'más de 5 años' }
const HORIZON_MEANING: Record<Horizon, string> = {
  short: 'Si necesitas el dinero en menos de 2 años, tu plan no lo pone en bolsa: va a ahorro seguro.',
  medium: 'Si lo necesitas en unos 2 a 5 años, tu plan limita la bolsa (como mucho la mitad) para que una caída no te pille sin tiempo.',
  long: 'Si no vas a tocar la mayor parte de tu dinero en más de 5 años, tu plazo es largo: tu plan puede invertir más a largo plazo.',
}
const NO_TOUCH = /\b(no (lo |la |los |las )?(tocaria|tocare|voy a tocar|pienso tocar)|no lo necesitare|largo plazo|para (mi )?jubilacion)\b/
const MONEY_WORDS = /\b(dinero|ahorr\w*|patrimonio|objetivo|tener|invert\w*|inversion)\b/

/** «En 3 años», «dentro de 3 o 4 años», «no lo tocaría»: tu plazo. Sin plazo claro, `null`. */
function horizonReading(t: string): NoteReading | null {
  if (!MONEY_WORDS.test(t)) return null
  const span = t.match(/\b(?:en|dentro de|de aqui a) (\d{1,2})(?: (?:o|a|-) (\d{1,2}))? anos?\b/)
  const years = span ? Number(span[2] ?? span[1]) : null
  const value: Horizon | null = NO_TOUCH.test(t) ? 'long' : years === null ? null : years < 2 ? 'short' : years <= 5 ? 'medium' : 'long'
  if (!value) return null
  return {
    kind: 'plazo',
    topic: 'horizon',
    title: `Tu plazo: ${HORIZON_LABEL[value]}`,
    meaning: HORIZON_MEANING[value],
    estimate: null,
    amountCents: null,
    amountFromNote: false,
    amountLabel: null,
    monthsAhead: null,
    actions: [{ kind: 'fact', fact: { kind: 'horizon', value } }],
  }
}

/**
 * Las notas del chat se guardan en tercera persona («El usuario se ha quedado sin trabajo»): se pasan a primera
 * persona antes de buscar el tema, para que valgan las mismas reglas (2026-12-11). Recibe el texto ya plegado.
 */
const THIRD_PERSON: ReadonlyArray<[RegExp, string]> = [
  [/\b(el|la) usuari[oa] /g, ''],
  [/\bse ha quedado\b/g, 'me he quedado'],
  [/\bse queda\b/g, 'me quedo'],
  [/\bse va a vivir\b/g, 'me voy a vivir'],
  [/\bse va de casa\b/g, 'me voy de casa'],
  [/\bse independiza\b/g, 'me independizo'],
  [/\bse hace autonom/g, 'me hago autonom'],
  [/\bes autonom/g, 'soy autonom'],
  [/\besta en (el )?paro\b/g, 'estoy en el paro'],
  [/\ble han\b/g, 'me han'],
  [/\ble ha\b/g, 'me ha'],
  [/\ble (dan|quitan|despiden|suben|bajan|toca)\b/g, 'me $1'],
  [/\bha tenido\b/g, 'he tenido'],
  [/\btiene\b/g, 'tengo'],
  [/\bplanea\b/g, 'planeo'],
  [/\bespera\b/g, 'espero'],
  [/\bquiere\b/g, 'quiero'],
  [/\bpiensa\b/g, 'pienso'],
  [/\bva a\b/g, 'voy a'],
  [/\bcobra\b/g, 'cobro'],
  [/\bgana\b/g, 'gano'],
  [/\bsus\b/g, 'mis'],
  [/\bsu\b/g, 'mi'],
]

export function toFirstPerson(folded: string): string {
  return THIRD_PERSON.reduce((t, [re, to]) => t.replace(re, to), folded)
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const SEASONS: Record<string, number> = { verano: 6, navidad: 11, 'semana santa': 3, primavera: 3, otono: 9 }

/** En cuántos meses hace falta el dinero, si la nota lo dice; `null` si no. */
export function monthsAheadOf(text: string, asOf: string): number | null {
  const t = fold(text)
  if (/\b(este mes|esta semana|la semana que viene|hoy|manana|en unos dias|ya mismo|ahora)\b/.test(t)) return 0
  if (/\b(el mes que viene|proximo mes)\b/.test(t)) return 1
  if (/\b(el ano que viene|proximo ano)\b/.test(t)) return 12
  const n = t.match(/\b(?:en|dentro de) (\d{1,2}) meses\b/)
  if (n) return Math.min(60, Number(n[1]))
  const current = Number(asOf.slice(5, 7)) - 1
  const named = t.match(/\ben (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|verano|navidad|semana santa|primavera|otono)\b/)
  if (named) {
    const target = SEASONS[named[1]] ?? MONTHS.indexOf(named[1])
    return (target - current + 12) % 12
  }
  return null
}

/** Cifra de la nota, si tiene exactamente una (en céntimos). */
function noteAmount(text: string): number | null {
  const money = extractFigures(text).filter((f) => f.kind === 'money')
  if (money.length !== 1) return null
  const cents = Math.round(Number(money[0].key.slice(2)) * 100)
  return Number.isFinite(cents) && cents > 0 ? cents : null
}

function estimateOf(rule: EstimateRule | undefined, basis: NoteBasis): NoteEstimate | null {
  if (!rule) return null
  if ('euros' in rule) return { lowCents: rule.euros[0] * 100, highCents: rule.euros[1] * 100, basis: 'typical' }
  const base = rule.of === 'income' ? basis.incomeCents : basis.spendingCents
  if (!base || base <= 0) return null
  return { lowCents: roundEstimate((base * rule.pct[0]) / 100), highCents: roundEstimate((base * rule.pct[1]) / 100), basis: rule.of }
}

function readingOf(topic: Topic, text: string, basis: NoteBasis): NoteReading {
  const folded = fold(text)
  const future = topic.kind === 'imprevisto' && topic.goalName && SOON.test(folded)
  const kind: NoteKind = future ? 'gasto-futuro' : topic.kind
  const actions: NoteAction[] = future ? [{ kind: 'goal', name: topic.goalName as string }] : topic.actions
  const estimate = estimateOf(topic.estimate, basis)
  const fromNote = noteAmount(text)
  const whole = topic.wholeIncome && basis.incomeCents && basis.incomeCents > 0 ? basis.incomeCents : null
  const amountCents = fromNote ?? whole ?? (estimate ? roundEstimate((estimate.lowCents + estimate.highCents) / 2) : null)
  const hasAmount = actions.some((a) => a.kind !== 'fact' && a.kind !== 'first-goal') || actions.some((a) => a.kind === 'fact' && a.fact.kind === 'minLiquidity')
  const isGoal = actions.some((a) => a.kind === 'goal')
  return {
    kind,
    topic: topic.id,
    title: future ? `${topic.title} (más adelante)` : topic.title,
    meaning: future ? 'Si ya sabes que va a llegar, es un objetivo: tu plan aparta el dinero antes, sin tocar tu colchón.' : topic.meaning,
    estimate,
    amountCents: hasAmount ? amountCents : null,
    amountFromNote: hasAmount && fromNote !== null,
    amountLabel: hasAmount ? (isGoal && future ? 'Cuánto crees que costará' : (topic.amountLabel ?? 'Importe')) : null,
    monthsAhead: isGoal ? (monthsAheadOf(text, basis.asOf) ?? topic.defaultMonths ?? 3) : null,
    actions,
  }
}

/** «Lo más importante ahora es el piso»: un objetivo tuyo nombrado en la nota pasa a ser el primero. */
const PRIORITY = /\b(lo (mas )?importante|mi prioridad|prioridad|lo primero|antes que nada|primero quiero|me centro en|quiero centrarme en)\b/
const STOP = new Set(['para', 'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'mi', 'mis', 'y', 'en', 'con'])

function priorityReading(text: string, basis: NoteBasis): NoteReading | null {
  const t = fold(text)
  if (!PRIORITY.test(t)) return null
  const words = (name: string) => fold(name).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 3 && !STOP.has(w))
  const match = basis.objectives.find((o) => words(o.name).some((w) => new RegExp(`\\b${w}`).test(t)))
  return {
    kind: 'prioridades',
    topic: 'first-goal',
    title: match ? `«${match.name}» pasa a ser lo primero` : 'Un objetivo pasa a ser lo primero',
    meaning: 'El reparto automático da el dinero por orden: tu prioridad irá la primera (después del colchón) y los demás objetivos esperarán.',
    estimate: null,
    amountCents: null,
    amountFromNote: false,
    amountLabel: null,
    monthsAhead: null,
    actions: [{ kind: 'first-goal', objectiveId: match?.id ?? '', name: match?.name ?? '' }],
  }
}

/** Qué cambio parece la nota. Determinista; ante la duda, `null` (elige el usuario con `readingForChoice`). */
export function interpretNote(text: string, basis: NoteBasis): NoteReading | null {
  const t = toFirstPerson(fold(text).trim())
  if (t.length < 3) return null
  if (FUTURE_INCOME.test.test(t)) return readingOf(FUTURE_INCOME, t, basis)
  const priority = priorityReading(t, basis)
  if (priority) return priority
  const topic = TOPICS.find((x) => x.test.test(t) && x.id !== 'aspiration')
  if (topic) return readingOf(topic, t, basis)
  const horizon = horizonReading(t)
  if (horizon) return horizon
  const aspiration = TOPICS.find((x) => x.id === 'aspiration')!
  return aspiration.test.test(t) ? readingOf(aspiration, t, basis) : null
}

/* ------------------------- cuando AXIS no lo entiende ------------------------ */

export type NoteChoice = 'imprevisto' | 'gasto-futuro' | 'ingresos-suben' | 'ingresos-bajan' | 'gasto-fijo' | 'prioridad' | 'sin-cifras'

export const NOTE_CHOICE_LABEL: Record<NoteChoice, string> = {
  imprevisto: 'Un imprevisto',
  'gasto-futuro': 'Un gasto que viene',
  'ingresos-suben': 'Ingreso más',
  'ingresos-bajan': 'Ingreso menos',
  'gasto-fijo': 'Gasto nuevo cada mes',
  prioridad: 'Un objetivo es lo primero',
  'sin-cifras': 'No cambia mis números',
}

/** Lectura genérica para el tipo que elige el usuario cuando AXIS no ha entendido la nota. */
export function readingForChoice(choice: NoteChoice, text: string, basis: NoteBasis): NoteReading {
  const amountCents = noteAmount(text)
  const base = { estimate: null, amountCents, amountFromNote: amountCents !== null, monthsAhead: null }
  switch (choice) {
    case 'imprevisto':
      return { ...base, kind: 'imprevisto', topic: 'choice', title: 'Un imprevisto', meaning: TOPICS.find((t) => t.id === 'unexpected')!.meaning, amountLabel: 'Cuánto crees que te costará', actions: [{ kind: 'one-off-expense', category: 'Otros', motivo: 'Imprevisto' }] }
    case 'gasto-futuro':
      return { ...base, kind: 'gasto-futuro', topic: 'choice', title: 'Un gasto que viene', meaning: TOPICS.find((t) => t.id === 'future-generic')!.meaning, amountLabel: 'Cuánto costará', monthsAhead: monthsAheadOf(text, basis.asOf) ?? 3, actions: [{ kind: 'goal', name: 'Gasto previsto' }] }
    case 'ingresos-suben':
      return { ...base, kind: 'ingresos', topic: 'choice', title: 'Ingresas más cada mes', meaning: TOPICS.find((t) => t.id === 'raise')!.meaning, amountLabel: 'Cuánto más al mes (neto)', actions: [{ kind: 'monthly', side: 'income', sign: 1 }] }
    case 'ingresos-bajan':
      return { ...base, kind: 'ingresos', topic: 'choice', title: 'Ingresas menos cada mes', meaning: TOPICS.find((t) => t.id === 'pay-cut')!.meaning, amountLabel: 'Cuánto menos al mes (neto)', actions: [{ kind: 'monthly', side: 'income', sign: -1 }] }
    case 'gasto-fijo':
      return { ...base, kind: 'situacion', topic: 'choice', title: 'Un gasto nuevo cada mes', meaning: TOPICS.find((t) => t.id === 'new-fixed')!.meaning, amountLabel: 'Cuánto al mes', actions: [{ kind: 'monthly', side: 'expense', sign: 1 }] }
    case 'prioridad':
      return { ...base, amountCents: null, amountFromNote: false, kind: 'prioridades', topic: 'first-goal', title: 'Un objetivo pasa a ser lo primero', meaning: 'El reparto automático da el dinero por orden: tu prioridad irá la primera (después del colchón) y los demás objetivos esperarán.', amountLabel: null, actions: [{ kind: 'first-goal', objectiveId: '', name: '' }] }
    case 'sin-cifras':
      return { ...base, amountCents: null, amountFromNote: false, kind: 'situacion', topic: 'context', title: 'Algo que AXIS debe saber', meaning: 'No cambia tus números: AXIS lo recordará como contexto cuando converse contigo.', amountLabel: null, actions: [] }
  }
}

/* ------------------------------ cambios concretos ----------------------------- */

export type NoteChange =
  | { kind: 'expense'; cents: number; category: ExpenseCategory; motivo: string; date: string }
  | { kind: 'income'; cents: number; motivo: string; date: string }
  | { kind: 'goal'; name: string; cents: number; targetDate: string; first: boolean }
  | { kind: 'monthly'; adjustment: PlanAdjustment }
  | { kind: 'fact'; fact: MemoryFact }
  | { kind: 'first-goal'; objectiveId: string; name: string }

/** Un gasto que viene en 3 meses o menos va el primero del reparto (detrás del colchón). */
export const NEAR_GOAL_MONTHS = 3

const lastDayOfMonth = (asOf: string) => {
  const [y, m] = asOf.split('-').map(Number)
  return `${asOf.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

/** Fecha de un gasto que viene: fin de este mes, o el día 1 del mes en que hace falta. */
export function goalDateFor(monthsAhead: number, asOf: string): string {
  if (monthsAhead <= 0) return lastDayOfMonth(asOf)
  return `${monthKeyOf(asOf, monthsAhead)}-01`
}

export interface NoteChangeInput {
  amountCents: number | null
  monthsAhead: number | null
  objectiveId?: string | null
}

export type NoteChangesResult = { ok: true; changes: NoteChange[] } | { ok: false; error: string }

/** Cambios concretos de una lectura con lo que el usuario acepta. Cada importe es entero y mayor que 0. */
export function buildNoteChanges(reading: NoteReading, input: NoteChangeInput, basis: NoteBasis): NoteChangesResult {
  const needsAmount = reading.amountLabel !== null
  const cents = input.amountCents
  if (needsAmount && (cents === null || !Number.isInteger(cents) || cents <= 0)) return { ok: false, error: 'Pon un importe (aunque sea aproximado).' }
  const amount = cents ?? 0
  const changes: NoteChange[] = []
  for (const a of reading.actions) {
    switch (a.kind) {
      case 'one-off-expense':
        changes.push({ kind: 'expense', cents: amount, category: a.category, motivo: a.motivo, date: basis.asOf })
        break
      case 'one-off-income':
        changes.push({ kind: 'income', cents: amount, motivo: a.motivo, date: basis.asOf })
        break
      case 'goal': {
        const months = Math.max(0, Math.min(120, input.monthsAhead ?? reading.monthsAhead ?? 3))
        changes.push({ kind: 'goal', name: a.name, cents: amount, targetDate: goalDateFor(months, basis.asOf), first: months <= NEAR_GOAL_MONTHS })
        break
      }
      case 'monthly': {
        const delta = a.sign * amount
        changes.push({ kind: 'monthly', adjustment: { fromMonth: monthKeyOf(basis.asOf), incomeDeltaCents: a.side === 'income' ? delta : 0, expenseDeltaCents: a.side === 'expense' ? delta : 0 } })
        break
      }
      case 'fact':
        changes.push({ kind: 'fact', fact: a.fact.kind === 'minLiquidity' ? { kind: 'minLiquidity', cents: amount } : a.fact })
        break
      case 'first-goal': {
        const id = input.objectiveId ?? a.objectiveId
        const objective = basis.objectives.find((o) => o.id === id)
        if (!objective) return { ok: false, error: 'Elige qué objetivo pasa a ser lo primero.' }
        changes.push({ kind: 'first-goal', objectiveId: objective.id, name: objective.name })
        break
      }
    }
  }
  return { ok: true, changes }
}

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`
}

const FACT_SUMMARY: Partial<Record<MemoryFact['kind'], (f: MemoryFact) => string>> = {
  work: () => 'ahora no trabajas',
  horizon: (f) => `tu plazo es ${f.kind === 'horizon' ? { short: 'de menos de 2 años', medium: 'de 2 a 5 años', long: 'de más de 5 años' }[f.value] : ''}`,
  dependents: () => 'alguien depende de ti',
  irregularIncome: () => 'tus ingresos cambian de un mes a otro',
  riskAttitude: (f) => (f.kind === 'riskAttitude' && f.value === 'conservative' ? 'prefieres no arriesgar' : 'perfil dinámico'),
  minLiquidity: (f) => `quieres tener siempre ${f.kind === 'minLiquidity' ? formatCents(f.cents) : ''}`,
}

/** Lo que cambia, en frases cortas (para la tarjeta y para recordar qué hizo la nota). */
export function describeChange(c: NoteChange): string {
  switch (c.kind) {
    case 'expense':
      return `Gasto puntual de ${formatCents(c.cents)} (${c.motivo.toLowerCase()}), con fecha de hoy`
    case 'income':
      return `Ingreso puntual de ${formatCents(c.cents)}, con fecha de hoy`
    case 'goal':
      return `Objetivo «${c.name}» de ${formatCents(c.cents)} para el ${shortDate(c.targetDate)}${c.first ? ', el primero del reparto' : ''}`
    case 'monthly': {
      const { incomeDeltaCents: i, expenseDeltaCents: e } = c.adjustment
      if (i !== 0) return `Tus ingresos de cada mes ${i > 0 ? 'suben' : 'bajan'} ${formatCents(Math.abs(i))}`
      return `Tus gastos de cada mes ${e > 0 ? 'suben' : 'bajan'} ${formatCents(Math.abs(e))}`
    }
    case 'fact':
      return `Tu perfil: ${FACT_SUMMARY[c.fact.kind]?.(c.fact) ?? 'cambia'}`
    case 'first-goal':
      return `«${c.name}» pasa a ser el primero del reparto (detrás del colchón)`
  }
}

/** Resumen de todos los cambios para la memoria de la nota (≤ 300 caracteres). */
export function changesSummary(changes: readonly NoteChange[]): string {
  return changes.map(describeChange).join('. ').slice(0, 300)
}
