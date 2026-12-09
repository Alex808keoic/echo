/**
 * Reglas de deudas (auditoría 2026-12-09, A3): hasta ahora el análisis de AXIS
 * no miraba las deudas y, con una tarjeta al 22 %, recomendaba «define un
 * objetivo» mientras «Tu plan» decía —con razón— que la devolvieras primero.
 *
 * Mismo criterio que el plan (`plan/allocation.ts`, `lib/finance/debts.ts`):
 *   - cara (≥ DEBT_EXPENSIVE_PCT): devolverla antes gana a cualquier inversión
 *     razonable → prioridad alta y recomendación de dedicarle el ahorro, después
 *     del colchón mínimo que ya protegen las reglas de liquidez;
 *   - intermedia (entre DEBT_CHEAP_PCT y la cara): sin recomendación; el plan
 *     compara devolverla antes o invertir y lo deja elegir;
 *   - barata (< DEBT_CHEAP_PCT, p. ej. una hipoteca): no genera señal;
 *   - cuotas > DEBT_LOAD_MAX_PCT de los ingresos habituales: carga excesiva.
 *
 * El plan afina el umbral con la rentabilidad esperada de tu mezcla (nunca por
 * encima del 7 %): una deuda que aquí es «intermedia» puede ir primero en el
 * plan. Nunca al revés: lo que aquí es cara también lo es allí.
 */
import { DEBT_CHEAP_PCT, DEBT_EXPENSIVE_PCT, DEBT_LOAD_MAX_PCT } from '../../finance/debts'
import type { DebtContext, Signal } from '../types'
import { eur, habitualIncomeCents, usualMonthlyIncome, type Rule } from './shared'

/** «22 %», «4,5 %»: el interés tal como lo escribió el usuario (sin redondear a entero). */
const apr = (pct: number) => `${(Math.round(pct * 10) / 10).toLocaleString('es-ES')} %`

const usable = (d: DebtContext) => Number.isSafeInteger(d.balanceCents) && d.balanceCents > 0 && Number.isFinite(d.aprPct) && d.aprPct >= 0

export const debtRules: Rule = (ctx) => {
  const debts = (ctx.debts ?? []).filter(usable).sort((a, b) => b.aprPct - a.aprPct)
  if (debts.length === 0) return []
  const signals: Signal[] = []

  const expensive = debts.filter((d) => d.aprPct >= DEBT_EXPENSIVE_PCT)
  if (expensive.length > 0) {
    const d = expensive[0]
    const others = expensive.length - 1
    signals.push({
      id: `debts.expensive:${d.id}`,
      domain: 'debts',
      priority: 'high',
      fact: `Tu deuda «${d.name}» cuesta un ${apr(d.aprPct)} al año y quedan ${eur(d.balanceCents)} por devolver${d.monthlyPaymentCents > 0 ? `, con una cuota de ${eur(d.monthlyPaymentCents)} al mes` : ''}.${others > 0 ? ` Tienes ${others === 1 ? 'otra deuda cara' : `${others} deudas caras más`}.` : ''}`,
      interpretation:
        d.monthsLeft === null
          ? 'Con esa cuota la deuda no se termina de pagar: los intereses se comen casi todo. Cada euro que adelantes te ahorra ese interés, más de lo que cabe esperar de invertir.'
          : 'Devolverla antes es ganar ese interés sin riesgo: más de lo que cabe esperar de invertir.',
      recommendation: {
        what: `Dedica tu ahorro a devolver antes «${d.name}», después de tener un colchón mínimo; deja la inversión y los objetivos nuevos para cuando esté pagada.`,
        why: `Cuesta un ${apr(d.aprPct)} al año; ninguna inversión razonable rinde eso sin riesgo.`,
        nextStep: { label: 'Ver tu plan', to: 'plan' },
        action: { verb: 'pay-debt', target: 'none', targetId: d.id },
      },
      alternative: {
        name: 'Pagar solo la cuota',
        summary: 'Terminarás de pagarla igual, pero más tarde y pagando más intereses. Es válido si necesitas ese margen para otra cosa urgente.',
      },
    })
  } else {
    const moderate = debts.find((d) => d.aprPct >= DEBT_CHEAP_PCT)
    if (moderate) {
      signals.push({
        id: `debts.moderate:${moderate.id}`,
        domain: 'debts',
        priority: 'low',
        fact: `Tu deuda «${moderate.name}» cuesta un ${apr(moderate.aprPct)} al año y quedan ${eur(moderate.balanceCents)} por devolver.`,
        interpretation: 'Es un interés intermedio: devolverla antes o invertir pueden ser razonables. Tu plan compara las dos opciones.',
      })
    }
  }

  const payments = debts.reduce((t, d) => t + Math.max(0, d.monthlyPaymentCents), 0)
  const income = usualMonthlyIncome(ctx.flows.closedMonths) ?? habitualIncomeCents(ctx.flows.previous.incomeCents > 0 ? ctx.flows.previous : ctx.flows.current)
  const loadPct = income > 0 ? Math.round((payments / income) * 100) : 0
  if (payments > 0 && loadPct > DEBT_LOAD_MAX_PCT) {
    signals.push({
      id: 'debts.load',
      domain: 'debts',
      priority: expensive.length > 0 ? 'medium' : 'high',
      fact: `Tus cuotas de deudas suman ${eur(payments)} al mes: el ${loadPct} % de tus ingresos habituales (${eur(income)}).`,
      interpretation: `Por encima del ${DEBT_LOAD_MAX_PCT} % la carga es alta: queda poco margen para imprevistos y para ahorrar.`,
      ...(expensive.length > 0
        ? {}
        : {
            recommendation: {
              what: 'Antes de comprometer más dinero, evita nuevas deudas y revisa si puedes reducir alguna cuota.',
              why: `Tus cuotas superan el ${DEBT_LOAD_MAX_PCT} % de tus ingresos, el límite que suelen usar los bancos.`,
              nextStep: { label: 'Ver tu plan', to: 'plan' },
              action: { verb: 'review', target: 'none' },
            },
          }),
    })
  }
  return signals
}
