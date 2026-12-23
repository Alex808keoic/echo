/**
 * Cuestionario de perfil («Tu perfil»): preguntas con respuestas cerradas que
 * se guardan como memorias con hecho estructurado, por la misma vía que el
 * resto de memorias (`applyProposals` → `applyProposal`). Es lo que un asesor
 * te preguntaría para conocerte (2026-10-21):
 *
 *   horizon              ¿Cuándo necesitarás el dinero que ahorras?
 *   riskAttitude         Si una inversión tuya bajara un 20 % en un año… (cómo lo llevarías)
 *   lossCapacity         …¿tendrías que cambiar tus planes? (si podrías permitírtelo)
 *   investingExperience  ¿Has invertido alguna vez?
 *   work                 ¿Cuál es tu situación ahora?
 *   dependents           ¿Alguien depende de tu dinero?
 *   irregularIncome      ¿Tus ingresos son parecidos cada mes?
 *   adult                ¿Eres mayor de edad?
 *   spendAtHorizon       Cuando llegue ese momento, ¿cuánto gastarás? (2026-12-12)
 *   investAccount        Solo menores: ¿a nombre de quién estarán tus inversiones? (2026-12-12)
 *
 *   investPlatform, worldScope, ethicalInvesting   Solo para elegir el producto exacto (2026-12-23)
 *
 * La fecha de nacimiento (`birthDate`) va aparte, con su propio campo de fecha (`birthDateProposal`).
 *
 * Nada se infiere: cada respuesta es un botón y produce exactamente un hecho.
 * Las preguntas sin responder no guardan nada; responder otra vez sustituye la
 * respuesta anterior (cada clase de hecho ocupa un solo hueco del perfil).
 */
import type { MemoryProposal } from '../chat/types'
import { isValidBirthDate, type MemoryFact, type UserProfile } from './types'

export type ProfileQuestionId = 'horizon' | 'spendAtHorizon' | 'riskAttitude' | 'lossCapacity' | 'investingExperience' | 'work' | 'dependents' | 'irregularIncome' | 'adult' | 'investAccount' | 'investPlatform' | 'worldScope' | 'ethicalInvesting'

export interface ProfileOption {
  label: string
  fact: Extract<MemoryFact, { kind: ProfileQuestionId }>
  /** Texto de la memoria, en tercera persona como el resto de memorias. */
  content: string
}

export interface ProfileQuestion {
  id: ProfileQuestionId
  title: string
  hint?: string
  options: readonly ProfileOption[]
  /** Solo se pregunta a quien no es mayor de edad (o no lo ha dicho). */
  minorOnly?: true
}

export const PROFILE_QUESTIONS: readonly ProfileQuestion[] = [
  {
    id: 'horizon',
    title: '¿Cuándo crees que necesitarás el dinero que ahorras?',
    options: [
      { label: 'En menos de 2 años', fact: { kind: 'horizon', value: 'short' }, content: 'Espera necesitar el dinero que ahorra en menos de 2 años.' },
      { label: 'Entre 2 y 5 años', fact: { kind: 'horizon', value: 'medium' }, content: 'Espera necesitar el dinero que ahorra en un plazo de 2 a 5 años.' },
      { label: 'En más de 5 años', fact: { kind: 'horizon', value: 'long' }, content: 'Espera no necesitar el dinero que ahorra hasta dentro de más de 5 años.' },
    ],
  },
  {
    id: 'spendAtHorizon',
    title: 'Y cuando llegue ese momento, ¿cuánto de ese dinero crees que gastarás?',
    hint: 'Lo que no vayas a gastar puede invertirse a más largo plazo, aunque la fecha esté cerca.',
    options: [
      { label: 'Casi todo', fact: { kind: 'spendAtHorizon', value: 'most' }, content: 'Cuando llegue la fecha, gastará casi todo lo que ha ahorrado.' },
      { label: 'Una parte; el resto seguirá invertido', fact: { kind: 'spendAtHorizon', value: 'part' }, content: 'Cuando llegue la fecha, gastará una parte; la mayor parte seguirá invertida.' },
      { label: 'Casi nada: es para que siga creciendo', fact: { kind: 'spendAtHorizon', value: 'little' }, content: 'Cuando llegue la fecha, no gastará casi nada: quiere que siga creciendo.' },
    ],
  },
  {
    id: 'riskAttitude',
    title: 'Si una inversión tuya bajara un 20 % en un año, ¿cómo lo llevarías?',
    hint: 'Es normal que una inversión a largo plazo tenga años malos.',
    options: [
      { label: 'Me agobiaría: prefiero no arriesgar', fact: { kind: 'riskAttitude', value: 'conservative' }, content: 'Prefiere no arriesgar su dinero (perfil conservador).' },
      { label: 'Me preocuparía, pero esperaría', fact: { kind: 'riskAttitude', value: 'balanced' }, content: 'Acepta algunos altibajos si el plazo es largo (perfil equilibrado).' },
      { label: 'Tranquilidad: pienso a largo plazo', fact: { kind: 'riskAttitude', value: 'dynamic' }, content: 'Lleva bien los altibajos pensando a largo plazo (perfil dinámico).' },
    ],
  },
  {
    id: 'lossCapacity',
    title: 'Si lo que inviertes bajara un 20 %, ¿tendrías que cambiar tus planes?',
    hint: 'No es si te agobiaría, sino si necesitarías ese dinero: para la casa, los estudios, vivir…',
    options: [
      { label: 'No, no lo necesitaría', fact: { kind: 'lossCapacity', value: 'high' }, content: 'Podría asumir una caída de lo que invierte sin cambiar sus planes.' },
      { label: 'Sí, me obligaría a cambiar cosas', fact: { kind: 'lossCapacity', value: 'low' }, content: 'Una caída de lo que invierte le obligaría a cambiar sus planes.' },
    ],
  },
  {
    id: 'investingExperience',
    title: '¿Has invertido alguna vez?',
    options: [
      { label: 'Nunca', fact: { kind: 'investingExperience', value: 'none' }, content: 'No ha invertido nunca.' },
      { label: 'Un poco (algún fondo o acciones)', fact: { kind: 'investingExperience', value: 'some' }, content: 'Tiene algo de experiencia invirtiendo.' },
      { label: 'Sí, tengo experiencia', fact: { kind: 'investingExperience', value: 'experienced' }, content: 'Tiene bastante experiencia invirtiendo.' },
    ],
  },
  {
    id: 'work',
    title: '¿Cuál es tu situación ahora?',
    options: [
      { label: 'Trabajo por cuenta ajena', fact: { kind: 'work', value: 'employee' }, content: 'Trabaja por cuenta ajena.' },
      { label: 'Trabajo por mi cuenta', fact: { kind: 'work', value: 'self-employed' }, content: 'Trabaja por su cuenta.' },
      { label: 'Estudio', fact: { kind: 'work', value: 'student' }, content: 'Estudia.' },
      { label: 'Ahora no trabajo', fact: { kind: 'work', value: 'unemployed' }, content: 'Ahora no trabaja.' },
      { label: 'Ya me he jubilado', fact: { kind: 'work', value: 'retired' }, content: 'Ya se ha jubilado.' },
    ],
  },
  {
    id: 'dependents',
    title: '¿Alguien depende de tu dinero?',
    hint: 'Hijos, pareja o familia a la que ayudas a mantener.',
    options: [
      { label: 'Sí', fact: { kind: 'dependents', value: true }, content: 'Hay personas que dependen de su dinero.' },
      { label: 'No', fact: { kind: 'dependents', value: false }, content: 'Nadie depende de su dinero.' },
    ],
  },
  {
    id: 'irregularIncome',
    title: '¿Tus ingresos son parecidos cada mes?',
    options: [
      { label: 'Sí, bastante estables', fact: { kind: 'irregularIncome', value: false }, content: 'Sus ingresos son parecidos cada mes.' },
      { label: 'No, cambian bastante', fact: { kind: 'irregularIncome', value: true }, content: 'Sus ingresos cambian bastante de un mes a otro.' },
    ],
  },
  {
    id: 'adult',
    title: '¿Eres mayor de edad?',
    hint: 'Solo sirve para explicarte bien la parte de inversión: si no lo eres, invertir lo hace un adulto a tu nombre.',
    options: [
      { label: 'Sí', fact: { kind: 'adult', value: true }, content: 'Es mayor de edad.' },
      { label: 'No', fact: { kind: 'adult', value: false }, content: 'Es menor de edad.' },
    ],
  },
  {
    id: 'investAccount',
    title: '¿A nombre de quién estarán tus inversiones?',
    hint: 'Siendo menor, las abre un adulto. Cambia lo que te explicamos, no lo que te proponemos.',
    minorOnly: true,
    options: [
      { label: 'A mi nombre, con mis padres como representantes', fact: { kind: 'investAccount', value: 'own' }, content: 'Sus inversiones estarán a su nombre, con sus padres o tutores como representantes.' },
      { label: 'A nombre de mis padres o de otro adulto', fact: { kind: 'investAccount', value: 'parents' }, content: 'Sus inversiones estarán a nombre de sus padres o de otro adulto.' },
    ],
  },
  {
    id: 'investPlatform',
    title: '¿Dónde vas a comprar tus inversiones?',
    hint: 'No en todos los sitios se vende lo mismo ni cuesta igual: con esto elijo uno que puedas comprar y calculo lo que te costaría.',
    options: [
      { label: 'MyInvestor', fact: { kind: 'investPlatform', value: 'myinvestor' }, content: 'Compra o comprará sus inversiones en MyInvestor.' },
      { label: 'Trade Republic', fact: { kind: 'investPlatform', value: 'trade-republic' }, content: 'Compra o comprará sus inversiones en Trade Republic.' },
      { label: 'En mi banco de siempre', fact: { kind: 'investPlatform', value: 'bank' }, content: 'Compra o comprará sus inversiones en su banco de siempre.' },
      { label: 'En otro bróker, solo con acciones y ETF', fact: { kind: 'investPlatform', value: 'broker' }, content: 'Compra o comprará sus inversiones en un bróker que solo tiene acciones y ETF.' },
      { label: 'Aún no lo sé: recomiéndame', fact: { kind: 'investPlatform', value: 'undecided' }, content: 'Aún no ha decidido dónde comprar sus inversiones.' },
    ],
  },
  {
    id: 'worldScope',
    title: 'Cuando inviertas en todo el mundo, ¿quieres también países emergentes?',
    hint: 'Son países como China, India o Brasil: más o menos una décima parte de la bolsa mundial. Reparten más, pero se mueven más.',
    options: [
      { label: 'Sí, el mundo entero', fact: { kind: 'worldScope', value: 'whole' }, content: 'Quiere que su inversión mundial incluya países emergentes.' },
      { label: 'No, solo países desarrollados', fact: { kind: 'worldScope', value: 'developed' }, content: 'Prefiere que su inversión mundial tenga solo países desarrollados.' },
      { label: 'Me da igual: lo que salga mejor', fact: { kind: 'worldScope', value: 'any' }, content: 'Le da igual si su inversión mundial incluye países emergentes.' },
    ],
  },
  {
    id: 'ethicalInvesting',
    title: '¿Quieres evitar sectores como armas o tabaco?',
    hint: 'Hay fondos que los dejan fuera. Suelen costar algo más.',
    options: [
      { label: 'Sí, prefiero evitarlos', fact: { kind: 'ethicalInvesting', value: true }, content: 'Prefiere no invertir en sectores como armas o tabaco.' },
      { label: 'No hace falta', fact: { kind: 'ethicalInvesting', value: false }, content: 'No necesita evitar ningún sector al invertir.' },
    ],
  },
]

/** Las preguntas que tocan: la de menores, solo si no eres mayor de edad. */
export function questionsFor(profile: Pick<UserProfile, 'adult'>): readonly ProfileQuestion[] {
  return PROFILE_QUESTIONS.filter((q) => !q.minorOnly || profile.adult !== true)
}

/**
 * Memoria a guardar con la fecha de nacimiento (`YYYY-MM-DD`), si es válida y cambia. Con ella la edad sale sola:
 * `reconcileProfile` decide si eres mayor de edad.
 */
export function birthDateProposal(value: string, current: string | undefined): MemoryProposal | null {
  if (value === current || !isValidBirthDate(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  return {
    content: `Nació el ${d}/${m}/${y}.`,
    category: 'context',
    importance: 'high',
    confidence: 1,
    replacesId: null,
    fact: { kind: 'birthDate', value },
    origin: 'manual',
  }
}

/** Índice de la opción elegida por pregunta (`undefined` = sin responder). */
export type ProfileAnswers = Partial<Record<ProfileQuestionId, number>>

const valueOf = (profile: UserProfile, id: ProfileQuestionId): unknown => profile[id]

/** Respuestas actuales a partir del perfil derivado de las memorias. */
export function answersFromProfile(profile: UserProfile): ProfileAnswers {
  const answers: ProfileAnswers = {}
  for (const q of PROFILE_QUESTIONS) {
    const value = valueOf(profile, q.id)
    const index = q.options.findIndex((o) => o.fact.value === value)
    if (index >= 0) answers[q.id] = index
  }
  return answers
}

/** Cuántas preguntas tiene respondidas el perfil. */
export function answeredCount(profile: UserProfile): number {
  const applicable = new Set(questionsFor(profile).map((q) => q.id))
  return Object.keys(answersFromProfile(profile)).filter((id) => applicable.has(id as ProfileQuestionId)).length
}

/** Una línea con lo respondido de «Tu perfil», para las filas que lo abren. */
export function profileProgress(profile: UserProfile): string {
  const answered = answeredCount(profile)
  const total = questionsFor(profile).length
  if (answered === 0) return `${total} preguntas rápidas para conocerte: deciden tu plan.`
  if (answered === total) return 'Todas respondidas. Puedes cambiarlas cuando quieras.'
  return `${answered} de ${total} preguntas respondidas.`
}

/**
 * Memorias a guardar: una por respuesta que cambia respecto a `current`. Las
 * no respondidas o iguales no generan nada. Sin `replacesId`: la que ocupe el
 * mismo hueco del perfil se sustituye sola (`replacementFor`).
 */
export function profileProposals(answers: ProfileAnswers, current: ProfileAnswers): MemoryProposal[] {
  return PROFILE_QUESTIONS.flatMap((q) => {
    const index = answers[q.id]
    if (index === undefined || index === current[q.id]) return []
    const option = q.options[index]
    if (!option) return []
    return [
      {
        content: option.content,
        category: q.id === 'horizon' || q.id === 'spendAtHorizon' || q.id === 'riskAttitude' || q.id === 'lossCapacity' || q.id === 'worldScope' || q.id === 'ethicalInvesting' ? ('preference' as const) : ('context' as const),
        importance: 'high' as const,
        confidence: 1,
        replacesId: null,
        fact: option.fact,
        origin: 'manual' as const,
      },
    ]
  })
}
