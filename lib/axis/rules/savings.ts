/**
 * Reglas de ahorro: tasa del mes, evolución vs. mes anterior, mes sin datos.
 * El caso «gasto mayor que ingreso» lo cubre `expenses.over-income`.
 *
 * Perfil:
 *   - `minLiquidityCents`: si la liquidez está por debajo del mínimo declarado
 *     (`liquidityShortfall`), `savings.healthy` deja de ofrecer «Mantener
 *     liquidez» como alternativa, porque completar el colchón ya es la
 *     recomendación de `liquidity.below-min`.
 *   - `irregularIncome`: `savings.falling` baja de high a medium SOLO cuando la
 *     caída viene de unos ingresos menores, y su incertidumbre lo explica.
 *
 * Objetivos: el excedente no se «destina» a mano. Queda en el líquido y el
 * reparto automático lo asigna a los objetivos en su orden (el de Finax): con
 * objetivos pendientes, `savings.healthy` lo explica sin recomendar nada; sin
 * objetivos, recomienda definir uno. La memoria `priorities` ya no elige el
 * destino: AXIS sigue el orden real del reparto.
 * Nada más cambia (`savings.tight` y `savings.no-period-data` no leen el perfil).
 */
import type { Signal } from '../types'
import { backToUsualIncome, eur, hasOneOff, irregularIncomeOf, liquidityShortfall, pct, regularExpenseCents, regularIncomeCents, regularSavingsFalls, THRESHOLDS, usualExpenseMonths, usualMonthlyIncome, usualMonthlySavings, type Rule } from './shared'

/** El titular con el mes a medias lo dice antes de interpretarlo. */
const IN_PROGRESS_NOTE = 'El mes aún no ha terminado y faltan gastos por llegar: el ahorro final suele ser menor. '

/** El mes de `asOf` no ha terminado (quedan días): faltan gastos por llegar. */
function monthInProgress(asOf: string): boolean {
  const [y, m, d] = asOf.split('-').map(Number)
  if (!y || !m || !d) return false
  return d < new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export const savingsRules: Rule = (ctx, _market, profile) => {
  const { current, previous } = ctx.flows
  const signals: Signal[] = []
  const shortfall = liquidityShortfall(ctx, profile)
  const irregular = irregularIncomeOf(profile)

  if (current.movementCount === 0) {
    signals.push({
      id: 'savings.no-period-data',
      domain: 'savings',
      priority: 'medium',
      fact: 'Este mes todavía no hay movimientos registrados.',
      interpretation: 'Sin datos del mes en curso, la lectura se apoya solo en el histórico anterior.',
      recommendation: {
        what: 'Registra los ingresos y gastos del mes para que la lectura sea actual.',
        why: 'El ahorro y el ritmo de gasto solo pueden valorarse con los movimientos del periodo.',
        nextStep: { label: 'Registrar un movimiento', to: 'movimientos' },
        action: { verb: 'register', target: 'data' },
      },
    })
    return signals
  }

  // Tus meses completos gastan más de lo que ingresas: el mes en curso (quizá solo con la paga) no puede decir que
  // ahorras bien (2026-11-11, QA: «ahorras el 100 %» mientras el plan decía que no te sobra nada).
  const usualSavings = usualMonthlySavings(usualExpenseMonths(ctx.flows.closedMonths))
  const usualIncome = usualMonthlyIncome(ctx.flows.closedMonths)
  // El titular se juzga con tus meses completos y sin lo puntual (auditoría 2026-12-09, A2): el mes en curso a medias,
  // con la paga ya cobrada y pocos gastos, decía «ahorras el 100 %» a quien en sus meses completos ahorra un 4 %.
  // Sin meses completos suficientes, el mes en curso sin lo puntual, avisando de que aún no ha terminado.
  const fromHistory = usualSavings !== null && usualIncome !== null && usualIncome > 0
  const basisSavings = fromHistory ? usualSavings : regularIncomeCents(current) - regularExpenseCents(current)
  const basisIncome = fromHistory ? usualIncome : regularIncomeCents(current)
  const rate = basisIncome > 0 ? (basisSavings / basisIncome) * 100 : null
  const inProgress = !fromHistory && monthInProgress(ctx.asOf)
  if (usualSavings !== null && usualSavings < 0) {
    signals.push({
      id: 'savings.tight',
      domain: 'savings',
      priority: 'high',
      fact: `En tus meses completos gastas más de lo que ingresas: unos ${eur(-usualSavings)} al mes de diferencia.`,
      interpretation:
        current.savingsCents > 0
          ? `Lo que llevas este mes (${eur(current.savingsCents)} a favor) aún no está cerrado: cuando lleguen los gastos del resto del mes, lo normal es que acabe igual.`
          : 'Mientras siga así, la diferencia sale de tu dinero ahorrado.',
      recommendation: {
        what: 'Revisa en qué se va tu dinero y busca gastar al menos esa diferencia menos cada mes.',
        why: 'Con un gasto habitual mayor que tus ingresos, tus ahorros bajan cada mes aunque algún mes suelto salga bien.',
        nextStep: { label: 'Ver gastos por categoría', to: 'estadisticas' },
        action: { verb: 'adjust', target: 'none' },
      },
    })
  } else if (rate !== null && basisSavings >= 0 && current.savingsCents >= 0) {
    const healthy = rate >= THRESHOLDS.healthySavingsRatePct
    // El primer objetivo pendiente en el orden del reparto: el que recibe primero el excedente.
    // Con el líquido en negativo el reparto no asigna nada (lo explica `liquidity.negative`): no se nombra destino.
    const pendingObjective = ctx.wealth.liquidCents >= 0 ? ctx.objectives.find((o) => !o.completed) : undefined
    const influence: Signal['profileInfluence'] = [
      ...(healthy && shortfall ? [{ field: 'minLiquidityCents' as const, sourceMemoryId: shortfall.sourceMemoryId, signalId: 'savings.healthy', effect: 'alternative-removed' as const }] : []),
    ]
    signals.push({
      id: healthy ? 'savings.healthy' : 'savings.tight',
      domain: 'savings',
      priority: healthy ? 'low' : 'medium',
      fact: fromHistory
        ? `En tus meses completos ahorras unos ${eur(basisSavings)} al mes: un ${pct(rate)} de tus ingresos habituales (${eur(basisIncome)}).`
        : `Este mes llevas ahorrados ${eur(basisSavings)}: un ${pct(rate)} de tus ingresos${hasOneOff(current) ? ' habituales' : ''} (${eur(basisIncome)}).`,
      interpretation: (inProgress ? IN_PROGRESS_NOTE : '') + (healthy
        ? pendingObjective
          ? `Cubres el gasto con margen y queda excedente real. Ese excedente queda en tu líquido y se asigna solo a tus objetivos, en su orden: ahora va a «${pendingObjective.name}», al que le faltan ${eur(pendingObjective.remainingCents)}.`
          : 'Cubres el gasto con margen y queda excedente real.'
        : 'El balance es positivo pero ajustado: un gasto imprevisto lo dejaría en negativo.'),
      // Con objetivos pendientes no hay nada que hacer a mano: el reparto es automático.
      // Sin claves `undefined`: solo hay recomendación cuando no existe ningún objetivo.
      ...(healthy && ctx.objectives.length === 0
        ? {
            recommendation: {
              what: 'Define un objetivo para dar destino a lo que ahorras.',
              why: 'Sin un objetivo no hay forma de saber si el ahorro es suficiente ni para qué sirve.',
              nextStep: { label: 'Crear objetivo', to: 'objetivos' },
              action: { verb: 'define', target: 'objective' },
            },
          }
        : {}),
      ...(healthy && !shortfall
        ? {
            alternative: {
              name: 'Mantener liquidez',
              summary: 'Conservar el excedente como colchón si todavía no tienes un fondo de emergencia claro.',
            },
          }
        : {}),
      ...(influence.length > 0 ? { profileInfluence: influence } : {}),
    })
  }

  if (
    previous.movementCount > 0 &&
    previous.savingsCents > 0 &&
    current.savingsCents < previous.savingsCents * 0.5 &&
    // Si la caída solo la explica algo puntual, no es una caída del ahorro habitual.
    (!(hasOneOff(current) || hasOneOff(previous)) || regularSavingsFalls(current, previous)) &&
    // Volver a tus ingresos de siempre después de un mes extraordinario no es una caída del ahorro.
    !backToUsualIncome(current, previous, ctx.flows.closedMonths)
  ) {
    const fromIncome = current.incomeCents < previous.incomeCents
    // Con ingresos irregulares solo se rebaja la caída que viene de los ingresos; la que viene del gasto, no.
    const lowered = irregular !== null && fromIncome
    signals.push({
      id: 'savings.falling',
      domain: 'savings',
      priority: lowered ? 'medium' : 'high',
      fact: `El ahorro del mes ha caído de ${eur(previous.savingsCents)} a ${eur(current.savingsCents)}.`,
      interpretation: fromIncome ? 'La caída viene, al menos en parte, de unos ingresos menores.' : 'Los ingresos se mantienen; la caída viene del gasto.',
      uncertainty: lowered
        ? {
            title: 'Ingresos irregulares',
            detail: 'Has indicado que tus ingresos son irregulares: un mes con menos ahorro por menos ingresos no marca tendencia por sí solo.',
          }
        : {
            title: 'Puede ser un mes atípico',
            detail: 'Un solo mes con menos ahorro no marca tendencia; dos seguidos, sí.',
          },
      ...(lowered
        ? {
            profileInfluence: [
              { field: 'irregularIncome', sourceMemoryId: irregular.sourceMemoryId, signalId: 'savings.falling', effect: 'priority-lowered', from: 'high', to: 'medium' },
              { field: 'irregularIncome', sourceMemoryId: irregular.sourceMemoryId, signalId: 'savings.falling', effect: 'uncertainty' },
            ],
          }
        : {}),
    })
  }

  return signals
}
