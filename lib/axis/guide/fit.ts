/**
 * «Revisar una opción»: ¿encaja este TIPO de producto con tu plan? Reglas
 * deterministas sobre el plan de reparto y tu perfil. Nunca dice «cómpralo»:
 * dice si encaja con la parte del plan para la que lo miras, por qué y qué
 * comprobar. El producto concreto y la decisión son tuyos.
 */
import type { AllocationPlan } from '../plan/allocation'
import type { ReconciledProfile } from '../profile/types'
import { LONG_TERM_CATEGORY, planSleeves } from '../plan/allocation'
import { RISKY_MAX_PCT } from '../plan/mix'
import type { ProductType } from './products'

export type FitVerdict = 'fits' | 'fits-short-term' | 'not-now' | 'not-for-horizon' | 'partial' | 'outside-plan'

export interface ProductFit {
  product: string
  verdict: FitVerdict
  /** Una frase con el veredicto. */
  headline: string
  reasons: string[]
  /** Qué comprobar antes de decidir (de la guía y, si la has dado, la comisión). */
  checks: string[]
}

/** Comisión anual a partir de la cual merece una alerta, por familia (orientativo, información general). */
export const HIGH_FEE_PCT = { 'diversified-equity': 0.5, 'concentrated-equity': 1.5, 'short-debt': 0.5, bonds: 1, cash: 0, speculative: 1 } as const

export const FIT_LABEL: Record<FitVerdict, string> = {
  fits: 'Encaja con tu parte a largo plazo',
  'fits-short-term': 'Encaja con tu colchón u objetivos cercanos',
  'not-now': 'Todavía no es el momento en tu plan',
  'not-for-horizon': 'No es para dinero que vas a necesitar pronto',
  partial: 'Encaja solo en parte con tu plan',
  'outside-plan': 'Queda fuera de tu plan',
}

export function productFit(product: ProductType, plan: AllocationPlan, profile: Pick<ReconciledProfile, 'horizon' | 'adult'>, annualFeePct?: number): ProductFit {
  const reasons: string[] = []
  const checks = [...product.compare]
  let verdict: FitVerdict
  const equity = product.family === 'diversified-equity' || product.family === 'concentrated-equity'
  const safe = product.family === 'cash' || product.family === 'short-debt'

  if (plan.status === 'blocked') {
    verdict = safe && plan.blocker === 'insufficient-data' ? 'fits-short-term' : 'not-now'
    reasons.push(plan.blocker === 'insufficient-data' ? 'Todavía no hay datos suficientes para preparar tu plan.' : 'Tu plan dice que primero hay que resolver otra cosa (mira el primer paso de «Tu plan»).')
  } else if (safe) {
    verdict = 'fits-short-term'
    reasons.push('Es una opción de poco riesgo: la que encaja con tu colchón y con los objetivos que necesitas pronto.')
  } else if (profile.horizon === 'short') {
    verdict = 'not-for-horizon'
    reasons.push('Indicaste que necesitarás tu dinero en menos de 2 años, y este tipo de producto puede estar en pérdidas justo entonces.')
  } else if (plan.longTerm.reason === 'debt-first') {
    verdict = 'not-now'
    reasons.push('Tu plan dice que primero conviene devolver tus deudas caras: devolverlas es una rentabilidad segura, y esta no lo es.')
  } else if (plan.longTerm.reason === 'cushion-incomplete') {
    verdict = 'not-now'
    reasons.push('Tu plan dice que primero conviene completar el colchón; después, una parte puede ir a largo plazo.')
  } else if (plan.longTerm.reason === 'paused') {
    verdict = 'not-now'
    reasons.push('Dijiste que, por ahora, prefieres no invertir: tu plan lo respeta.')
  } else if (product.fitOverride) {
    // Planes de pensiones, seguros de ahorro, vivienda para alquilar: su encaje no es el de su familia.
    verdict = product.fitOverride.verdict
    reasons.push(...product.fitOverride.reasons)
  } else if (product.family === 'bonds' && (product.risk === 'alto' || product.risk === 'muy-alto')) {
    verdict = 'partial'
    reasons.push('Es renta fija, pero con bastante más riesgo que la de tu plan (bonos de calidad de estados y empresas): como mucho una parte pequeña, y nunca en lugar de esa.')
  } else if ((product.family === 'speculative' || product.family === 'concentrated-equity') && planSleeves(plan).has('risky')) {
    verdict = 'fits'
    reasons.push(`Encaja con la parte arriesgada de tu plan: como mucho el ${RISKY_MAX_PCT} % de lo que inviertes.`)
    reasons.push('Es dinero que podrías perder entero: si no te sientes cómodo, ponlo también en renta variable global.')
  } else if (product.family === 'bonds' && planSleeves(plan).has('bonds')) {
    verdict = 'fits'
    reasons.push('Tu plan reparte una parte del largo plazo en renta fija, según tu perfil: este tipo encaja ahí.')
  } else if (product.family === 'speculative') {
    verdict = 'outside-plan'
    reasons.push(`La parte a largo plazo de tu plan es ${LONG_TERM_CATEGORY.label.toLowerCase()}; este tipo de producto no lo es.`)
    reasons.push('Si aun así lo consideras, que sea solo dinero que podrías perder entero.')
  } else if (product.family === 'concentrated-equity') {
    verdict = 'partial'
    reasons.push(`Es renta variable, como la parte a largo plazo de tu plan, pero no es ${LONG_TERM_CATEGORY.label.toLowerCase()}: depende de menos empresas o de un gestor, y suele costar más.`)
  } else if (product.family === 'bonds') {
    verdict = 'partial'
    reasons.push('Tiene menos riesgo que la parte a largo plazo de tu plan; puede servir para equilibrar, según el plazo del bono.')
  } else if (plan.longTerm.reason === 'no-profile') {
    verdict = 'not-now'
    reasons.push('Responde «Tu perfil» para saber qué parte de tu ahorro tendría sentido a largo plazo.')
  } else if (plan.longTerm.monthlyCents > 0 || planSleeves(plan).has('global-equity')) {
    // Cualquier paso de inversión del plan cuenta, también los de tus objetivos lejanos (2026-11-08).
    verdict = 'fits'
    reasons.push(`Es del tipo que indica tu plan para el largo plazo: ${LONG_TERM_CATEGORY.label.toLowerCase()}.`)
  } else {
    verdict = 'not-now'
    reasons.push('Este mes tu plan no deja margen para el largo plazo (tus objetivos cercanos lo necesitan).')
  }

  if (equity) checks.push('Que solo inviertas dinero que no vas a necesitar en más de 5 años')
  // Plazo de menos de 5 años: la renta fija, de corto plazo (2026-11-08). Una Obligación a 10–30 años cayó un 20 % en 2022.
  if (product.family === 'bonds' && profile.horizon !== 'long' && verdict !== 'not-for-horizon') {
    checks.push('Que sea de corto plazo (bonos que vencen en 1 a 3 años): necesitas el dinero en menos de 5 años')
    if (product.id === 'bonos-estado') reasons.push('Con tu plazo, mejor Bonos a 3 años o Letras que Obligaciones a 10 años o más: si suben los tipos, estas pueden caer bastante y no te da tiempo a esperar al vencimiento.')
  }
  if (annualFeePct !== undefined && Number.isFinite(annualFeePct) && annualFeePct >= 0) {
    const limit = HIGH_FEE_PCT[product.family]
    if (limit > 0 && annualFeePct > limit) reasons.push(`Una comisión anual del ${String(annualFeePct).replace('.', ',')} % es alta para este tipo de producto: a largo plazo se come una parte importante de lo que ganes.`)
  }
  if (profile.adult === false && !safe) reasons.push('Como eres menor de edad, tendría que hacerlo un adulto a tu nombre.')
  checks.push('Que la entidad esté registrada en la CNMV o el Banco de España')

  return { product: product.name, verdict, headline: FIT_LABEL[verdict], reasons, checks }
}
