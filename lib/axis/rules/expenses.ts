/**
 * Reglas de gastos: gasto superior a ingresos, aumento significativo,
 * concentración en una categoría.
 *
 * Lo puntual (movimientos marcados como puntuales) es dinero real, pero no
 * dispara avisos de hábito: si sin lo puntual el gasto no supera a los
 * ingresos, en lugar de `expenses.over-income` hay `expenses.one-off`; y la
 * subida respecto al mes anterior se mide sin lo puntual.
 */
import type { Signal } from '../types'
import { comparedAmounts, decidingChangePct, eur, pct, giftExpenseCents, regularExpenseCents, regularIncomeCents, THRESHOLDS, type Rule } from './shared'

export const expenseRules: Rule = (ctx, _market, _profile) => {
  const { current, previous } = ctx.flows
  const expenseChangePct = decidingChangePct(current, previous, 'expense', ctx.flows.expenseChangePct)
  const shown = comparedAmounts(current, previous, 'expense')
  const top = current.expensesByCategory[0]
  const signals: Signal[] = []
  // Con una tasa de ahorro sólida, las variaciones del gasto son informativas, no accionables.
  const tightMargin = current.savingsRatePct === null || current.savingsRatePct < THRESHOLDS.healthySavingsRatePct
  const overIncome = current.expenseCents > current.incomeCents && current.expenseCents > 0
  // Los regalos (Navidad, un cumpleaños) llegan por fechas: si el mes se pasa solo por ellos, no es un ritmo de gasto.
  const giftCents = giftExpenseCents(current)
  const steadyCents = regularExpenseCents(current) - giftCents
  const regularOverIncome = steadyCents > regularIncomeCents(current) && steadyCents > 0
  const byGifts = !regularOverIncome && giftCents > 0 && regularExpenseCents(current) > regularIncomeCents(current)

  if (overIncome && !regularOverIncome) {
    const oneOffExpense = current.oneOffExpenseCents ?? 0
    signals.push({
      id: 'expenses.one-off',
      domain: 'expenses',
      priority: 'medium',
      fact: `Este mes los gastos (${eur(current.expenseCents)}) superan a los ingresos (${eur(current.incomeCents)})${byGifts ? `, sobre todo por los regalos (${eur(giftCents)})` : ` por algo puntual${oneOffExpense > 0 ? `: ${eur(oneOffExpense)} de gastos puntuales` : ''}`}.`,
      interpretation: byGifts ? 'Sin los regalos, tus gastos no superan a tus ingresos. No es tu ritmo de siempre, pero se repite cada año: conviene apartar algo cada mes.' : 'Sin lo puntual, tus gastos habituales no superan a tus ingresos. Tu dinero líquido baja este mes, pero tu ritmo habitual no está en negativo.',
      alternative: {
        name: 'Recuperarlo poco a poco',
        summary: 'Si quieres reponer lo que ha salido, puedes gastar algo menos los próximos meses; el reparto automático irá llevando lo que ahorres a tus objetivos.',
      },
    })
  }

  if (overIncome && regularOverIncome) {
    signals.push({
      id: 'expenses.over-income',
      domain: 'expenses',
      priority: 'critical',
      fact: `Este mes los gastos (${eur(current.expenseCents)}) superan a los ingresos (${eur(current.incomeCents)}): balance ${eur(current.savingsCents, true)}.`,
      interpretation: top
        ? `El patrimonio líquido está bajando. La partida que más pesa es «${top.label}», con ${eur(top.cents)} (${pct(top.pct)} del gasto).`
        : 'El patrimonio líquido está bajando mientras dure este ritmo.',
      recommendation: {
        what: top
          ? `Revisa «${top.label}» antes que ninguna otra partida: es donde un ajuste tiene más efecto.`
          : 'Revisa los gastos del mes para volver a un balance positivo.',
        why: 'Con balance negativo, cualquier objetivo o inversión se financia con patrimonio anterior, no con ahorro.',
        action: top ? { verb: 'adjust', target: 'category', targetId: top.label } : { verb: 'adjust', target: 'none' },
        nextStep: { label: 'Ver gastos por categoría', to: 'estadisticas' },
      },
      alternative: {
        name: 'No cambiar nada todavía',
        summary: 'Si el mes tiene un gasto excepcional que no se repetirá, puede bastar con vigilar el mes siguiente.',
      },
    })
  }

  if (expenseChangePct !== null && expenseChangePct >= THRESHOLDS.significantChangePct) {
    const prevTop = previous.expensesByCategory[0]
    const driver =
      top && (!prevTop || top.label !== prevTop.label || top.cents > prevTop.cents)
        ? `El aumento viene sobre todo de «${top.label}» (${eur(top.cents)} este mes).`
        : 'El aumento está repartido entre varias categorías.'
    signals.push({
      id: 'expenses.increase',
      domain: 'expenses',
      priority: byGifts ? 'low' : current.savingsCents < 0 ? 'high' : tightMargin ? 'medium' : 'low',
      fact: shown.sentence(`los gastos han subido un ${pct(expenseChangePct)} respecto al mes anterior: ${eur(shown.previous)} → ${eur(shown.current)}.`),
      interpretation: driver,
      recommendation: tightMargin && !byGifts
        ? {
            what: top
              ? `Revisa «${top.label}» antes de asumir nuevos compromisos.`
              : 'Revisa qué ha cambiado en el gasto antes de asumir nuevos compromisos.',
            why: 'Si la subida se consolida, el margen de ahorro del mes que viene será menor.',
            nextStep: { label: 'Ver gastos por categoría', to: 'estadisticas' },
            action: top ? { verb: 'review', target: 'category', targetId: top.label } : { verb: 'review', target: 'none' },
          }
        : undefined,
      alternative: tightMargin
        ? {
            name: 'Mantener el gasto y ajustar el objetivo',
            summary: 'Aceptar el nuevo nivel de gasto y reducir temporalmente el esfuerzo destinado a objetivos.',
          }
        : undefined,
      uncertainty: {
        title: 'Un mes no es una tendencia',
        detail: 'Con dos meses comparados no se puede saber si la subida se mantiene; el mes que viene lo confirmará.',
      },
    })
  }

  // La concentración solo importa cuando el margen es ajustado.
  if (
    top &&
    tightMargin &&
    current.expensesByCategory.length >= 2 &&
    top.pct >= THRESHOLDS.categoryConcentrationPct &&
    !signals.some((s) => s.id === 'expenses.over-income' || s.id === 'expenses.one-off')
  ) {
    signals.push({
      id: 'expenses.concentration',
      domain: 'expenses',
      priority: 'medium',
      fact: `«${top.label}» concentra el ${pct(top.pct)} del gasto del mes (${eur(top.cents)} de ${eur(current.expenseCents)}).`,
      interpretation: 'Cuando una sola partida pesa tanto, el gasto total depende casi por completo de ella.',
      recommendation: {
        what: `Decide si el peso de «${top.label}» es el que quieres; el resto de categorías apenas mueven el total.`,
        why: 'Ajustar la partida dominante cambia el resultado del mes; ajustar las pequeñas, no.',
        nextStep: { label: 'Ver tus gastos', to: 'estadisticas' },
        action: { verb: 'decide', target: 'category', targetId: top.label },
      },
    })
  }

  return signals
}
