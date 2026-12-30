/**
 * Texto para la interfaz de un hecho de perfil: lo que el usuario confirma
 * al aceptar una memoria con `fact`, porque es lo que cambiará las decisiones.
 */
import { formatCents } from '../../money'
import type { Horizon, InvestAccount, InvestPlatform, WorldScope, InvestingExperience, MemoryFact, RecurringIncomeFrequency, RiskAttitude, SpendAtHorizon, WorkSituation } from './types'

const SPEND_LABEL: Record<SpendAtHorizon, string> = {
  most: 'gastará casi todo cuando llegue la fecha',
  part: 'gastará una parte cuando llegue la fecha; el resto seguirá invertido',
  little: 'no gastará casi nada cuando llegue la fecha: es para seguir creciendo',
}

const PLATFORM_LABEL: Record<InvestPlatform, string> = {
  myinvestor: 'en MyInvestor',
  'trade-republic': 'en Trade Republic',
  bank: 'en su banco',
  broker: 'en otro bróker',
  undecided: 'aún sin decidir dónde',
}

const SCOPE_LABEL: Record<WorldScope, string> = {
  whole: 'con países emergentes',
  developed: 'solo países desarrollados',
  any: 'la opción que mejor salga',
}

const ACCOUNT_LABEL: Record<InvestAccount, string> = {
  own: 'a su nombre, con sus padres o tutores como representantes',
  parents: 'a nombre de sus padres o de otro adulto',
}

/** «29/6/2011» */
const dmy = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}/${iso.slice(0, 4)}`

const WORK_LABEL: Record<WorkSituation, string> = {
  employee: 'trabaja por cuenta ajena',
  'self-employed': 'trabaja por su cuenta',
  student: 'estudia',
  unemployed: 'ahora no trabaja',
  retired: 'jubilación',
}

const EXPERIENCE_LABEL: Record<InvestingExperience, string> = {
  none: 'ninguna',
  some: 'algo',
  experienced: 'bastante',
}

/** «35,00 € a la semana», «Importe al mes». */
export const FREQUENCY_LABEL: Record<RecurringIncomeFrequency, string> = { weekly: 'a la semana', monthly: 'al mes' }

const HORIZON_LABEL: Record<Horizon, string> = {
  short: 'corto plazo (menos de 2 años)',
  medium: 'medio plazo (de 2 a 5 años)',
  long: 'largo plazo (más de 5 años)',
}

const RISK_LABEL: Record<RiskAttitude, string> = {
  conservative: 'conservador',
  balanced: 'equilibrado',
  dynamic: 'dinámico',
}

/** «Liquidez mínima: 300,00 €». `objectiveName` resuelve ids de objetivos; sin nombre, se cuenta. */
export function describeFact(fact: MemoryFact, objectiveName: (id: string) => string | undefined = () => undefined): string {
  switch (fact.kind) {
    case 'horizon':
      return `Horizonte: ${HORIZON_LABEL[fact.value]}`
    case 'riskAttitude':
      return `Perfil de riesgo: ${RISK_LABEL[fact.value]}`
    case 'minLiquidity':
      return `Liquidez mínima: ${formatCents(fact.cents)}`
    case 'irregularIncome':
      return fact.value ? 'Ingresos irregulares' : 'Ingresos estables'
    case 'priorities': {
      const names = fact.objectiveIds.map(objectiveName)
      if (names.every((n): n is string => n !== undefined)) return `Prioridad: ${names.map((n) => `«${n}»`).join(', ')}`
      const n = fact.objectiveIds.length
      return `Prioridad entre ${n} objetivo${n === 1 ? '' : 's'}`
    }
    case 'recurringIncome':
      return `Ingreso recurrente: ${formatCents(fact.cents)} ${FREQUENCY_LABEL[fact.frequency]} · ${fact.category}`
    case 'adult':
      return fact.value ? 'Mayor de edad' : 'Menor de edad'
    case 'work':
      return `Situación: ${WORK_LABEL[fact.value]}`
    case 'dependents':
      return fact.value ? 'Hay personas que dependen de su dinero' : 'Nadie depende de su dinero'
    case 'investingExperience':
      return `Experiencia invirtiendo: ${EXPERIENCE_LABEL[fact.value]}`
    case 'lossCapacity':
      return fact.value === 'low' ? 'Una pérdida le obligaría a cambiar sus planes' : 'Podría asumir una pérdida sin cambiar sus planes'
    case 'birthDate':
      return `Fecha de nacimiento: ${dmy(fact.value)}`
    case 'spendAtHorizon':
      return `Al llegar la fecha: ${SPEND_LABEL[fact.value]}`
    case 'investAccount':
      return `Sus inversiones, ${ACCOUNT_LABEL[fact.value]}`
    case 'investPlatform':
      return `Invertirá ${PLATFORM_LABEL[fact.value]}`
    case 'worldScope':
      return `Bolsa mundial: ${SCOPE_LABEL[fact.value]}`
    case 'ethicalInvesting':
      return fact.value ? 'Quiere evitar sectores como armas o tabaco' : 'No descarta sectores al invertir'
    case 'investCap':
      return fact.cents > 0 ? `Puede invertir como mucho ${formatCents(fact.cents)} al mes` : 'Por ahora prefiere no invertir'
  }
}
