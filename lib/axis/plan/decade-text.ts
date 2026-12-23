/** Textos de «Tu plan a 10 años» (`decade.ts`): qué hacer en cada etapa, con sus importes. Puros, sin IA. */
import { formatCents } from '../../money'
import { formatMonthYear } from '../../dates'
import type { ChoiceContext } from '../guide/choose'
import { mixPicks, type MixPick } from '../guide/picks'
import { choiceAt } from './choice'
import { monthDiff } from './decade-stages'
import { EXTRAS_MIN_CENTS } from './allocation'
import { splitMix } from './mix'
import type { DecadeBlocker, DecadePhase, DecadePlan, DecadeSegment } from './decade'

/** Por debajo de esto al mes no se nombra: es redondeo. */
const NOTABLE_CENTS = 100
const eur = (cents: number) => formatCents(cents).replace(/,00(?=\s)/, '')

export const DECADE_BLOCKED: Record<DecadeBlocker, { title: string; detail: string; to: 'movimientos' | 'plan' | 'memoria'; label: string }> = {
  'no-data': { title: 'Faltan datos', detail: 'Para mirar a 10 años necesito saber cuánto ingresas y gastas en un mes normal. Apunta tus movimientos y vuelve.', to: 'movimientos', label: 'Registrar movimientos' },
  'fix-first': { title: 'Primero, lo de este mes', detail: 'Ahora mismo gastas más de lo que tienes o de lo que ingresas. Con eso sin arreglar, un plan a 10 años no serviría.', to: 'plan', label: 'Ver tu plan' },
  'no-profile': { title: 'Falta tu perfil', detail: 'Necesito saber cuánto riesgo aceptas y cuándo necesitarás el dinero para decirte cuánto invertir.', to: 'memoria', label: 'Responder «Tu perfil»' },
}

/** Lo que se invierte al mes en el tramo más largo de la etapa en que se invierte (0 si en ninguno). */
export function phaseInvestCents(p: DecadePhase): number {
  const investing = p.segments.filter((s) => s.investCents >= NOTABLE_CENTS)
  return investing.reduce<DecadeSegment | null>((a, b) => (!a || b.months > a.months ? b : a), null)?.investCents ?? 0
}

/** La idea de la etapa en una frase, comparada con la anterior. */
export function phaseHeadline(p: DecadePhase, prev: DecadePhase | null): string {
  const now = phaseInvestCents(p)
  const before = prev ? phaseInvestCents(prev) : 0
  if (p.average.withdrawnCents >= NOTABLE_CENTS) return `Gastas más de lo que ingresas: no inviertas dinero nuevo. Saca unos ${eur(p.average.withdrawnCents)} al mes de lo ahorrado y deja quieto el resto.`
  if (now === 0) return p.incomeCents <= p.spendingCents ? 'No te sobra nada al mes: no inviertas dinero nuevo, pero tampoco vendas lo que ya tienes.' : 'Aún no toca invertir dinero nuevo: primero, el colchón y lo que vas a necesitar pronto.'
  if (p.lump) return `Cada mes, además, invierte unos ${eur(now)}.`
  if (!prev || before === 0) return `Invierte unos ${eur(now)} al mes${prev ? ': aquí empieza a sobrarte para ello' : ''}.`
  if (now >= before * 1.1) return `Te sobra más: sube la inversión de ${eur(before)} a unos ${eur(now)} al mes.`
  if (now <= before * 0.9) return `Te queda menos libre: baja la inversión de ${eur(before)} a unos ${eur(now)} al mes, pero no la pares.`
  return `Sigue igual: unos ${eur(now)} al mes a invertir.`
}

/** El dinero que ya tienes sin destino: es lo primero que hay que mover. */
export function lumpLine(p: DecadePhase): string | null {
  if (!p.lump) return null
  const perMonth = Math.floor(p.lump.cents / p.lump.spreadMonths / 100) * 100
  return `Primero, invierte los ${eur(p.lump.cents)} que ya tienes de sobra: unos ${eur(perMonth)} al mes durante ${p.lump.spreadMonths} meses.`
}

/** Un tramo: qué hacer cada mes, en orden. */
export function segmentLines(s: DecadeSegment): string[] {
  const lines: string[] = []
  // Un resto del mes del cambio, repartido en años, no es algo que hacer cada mes («3 € al mes al colchón»).
  const total = s.debtCents + s.cushionCents + s.reserveCents + s.investCents + s.safeCents + s.withdrawnCents + s.soldCents
  const notable = Math.max(NOTABLE_CENTS, total * 0.03)
  const add = (cents: number, text: (amount: string) => string) => {
    if (cents >= notable) lines.push(text(eur(cents)))
  }
  add(s.withdrawnCents, (x) => `Saca ${x} al mes: primero del ahorro seguro y después de lo invertido.`)
  add(s.debtCents, (x) => `${x} al mes a devolver lo que debes, además de las cuotas.`)
  add(s.cushionCents, (x) => `${x} al mes al colchón.`)
  add(s.reserveCents, (x) => `${x} al mes a ahorro seguro, para lo que pagarás pronto (la próxima etapa o un objetivo con fecha).`)
  add(s.soldCents, (x) => `Pasa ${x} al mes de lo invertido a ahorro seguro: lo necesitarás pronto y una caída no tendría tiempo de recuperarse.`)
  if (s.investCents >= notable) {
    const every = Math.ceil(EXTRAS_MIN_CENTS / s.investCents)
    lines.push(`${eur(s.investCents)} al mes a invertir${every > 1 ? ` (júntalo e inviértelo cada ${every} meses, de ${eur(EXTRAS_MIN_CENTS)} en ${eur(EXTRAS_MIN_CENTS)} más o menos)` : ''}.`)
  }
  add(s.safeCents, (x) => `${x} al mes a ahorro seguro, para gastos que aún no conoces.`)
  return lines.length > 0 ? lines : ['Nada que mover: vive con lo que ingresas y deja lo demás como está.']
}

export const segmentTitle = (s: DecadeSegment) => `Desde ${formatMonthYear(s.from)}, ${s.months === 1 ? '1 mes' : `${s.months} meses`}`

/** Los productos de la etapa, con la mezcla y el importe de su inversión. */
export function phasePicks(p: DecadePhase, choice?: ChoiceContext): MixPick[] {
  const cents = phaseInvestCents(p)
  if (!p.weights || cents <= 0) return []
  const mix = splitMix(cents, p.weights)
  return mixPicks(mix, p.longHorizon, undefined, choice && choiceAt(choice, monthDiff(choice.asOf.slice(0, 7), p.from), mix))
}

/** Lo que hay que saber de la etapa, aparte de los importes. */
export function phaseNotes(p: DecadePhase, prev: DecadePhase | null): string[] {
  const notes = [`Colchón: ${eur(p.cushionTargetCents)} siempre a mano. No se invierte.`]
  for (const g of p.goals) notes.push(`En ${formatMonthYear(g.at)} usas ${eur(g.cents)} para «${g.name}».`)
  if (p.upfrontCents > 0) notes.push(`Al empezar gastas ${eur(p.upfrontCents)} de una vez.${p.missingCents === 0 ? ' Con este plan lo tienes apartado a tiempo.' : ''}`)
  if (p.weights && prev?.weights && p.weights.bonds !== prev.weights.bonds) notes.push(`La mezcla pasa a ${p.weights['global-equity']} % en bolsa mundial${p.weights.bonds > 0 ? ` y ${p.weights.bonds} % en renta fija` : ''}.`)
  if (p.kind === 'study') notes.push('Si trabajas en verano o los fines de semana, cada euro extra cuenta más que elegir mejor la inversión.')
  if (p.kind === 'work') notes.push('Es tu mejor momento para ahorrar: sueldo entero y pocos gastos. Programa la inversión para el día en que cobras.')
  if (p.kind === 'independent') notes.push('Antes de firmar, ten el colchón completo: desde aquí, un mes malo lo pagas tú. Que la vivienda no pase de un tercio de tu sueldo.')
  return notes
}

/** Avisos del plan entero; el primero es el más importante. */
export function decadeWarnings(plan: DecadePlan): string[] {
  const out: string[] = []
  if (plan.runsOutAt) out.push(`Con estas cifras te quedarías sin dinero en ${formatMonthYear(plan.runsOutAt)}. Baja el gasto de esa etapa, sube el ingreso o retrásala.`)
  for (const p of plan.phases) if (p.missingCents >= NOTABLE_CENTS) out.push(`Para «${p.label}» te faltarían unos ${eur(p.missingCents)} entre el gasto inicial y el colchón. Retrásala unos meses o ahorra más antes.`)
  for (const g of plan.goalsShort) out.push(`A «${g.name}» le faltarían unos ${eur(g.missingCents)} en su fecha.`)
  if (plan.waitUntil) out.push(`Dijiste que necesitarás el dinero en menos de 2 años: no se invierte nada hasta ${formatMonthYear(plan.waitUntil)}. Después, el plan supone que lo que te quede ya es a largo plazo.`)
  return out
}

export const DECADE_NOTICE =
  'Es orientativo: nadie sabe qué hará la bolsa ni cómo será tu vida en 10 años. Todo está en euros de hoy, con un 2 % de inflación al año (el objetivo del BCE) y una comisión del 0,2 %, sin contar impuestos. «Si va mal» y «si va bien» son 1 de cada 10 casos por abajo y por arriba, y solo miden la bolsa y los bonos, no un cambio en tus ingresos. El colchón y el ahorro seguro se suponen en una cuenta que paga lo mismo que sube la vida.'

export const STAGES_NOTICE =
  'Las etapas futuras son supuestos míos, no datos tuyos. Parten de un sueldo joven de unos 1.200 € netos al mes (Consejo de la Juventud, 2025) y una habitación de unos 430 € (idealista, 2026); lo demás es una estimación. Cámbialos y el plan se recalcula.'
