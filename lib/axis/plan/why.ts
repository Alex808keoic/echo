/**
 * «¿Por qué?» de cada paso del plan: las razones salen de tus datos y de TUS
 * respuestas (citadas con las palabras del cuestionario), con reglas fijas.
 * Las usan la pantalla «Tu plan», el chat de AXIS y la respuesta sin IA.
 * Nunca añaden cifras que el plan no tenga.
 */
import { formatCents } from '../../money'
import { PROFILE_QUESTIONS, type ProfileQuestionId } from '../profile/questionnaire'
import type { ReconciledProfile } from '../profile/types'
import { CUSHION_MONTHS, planRisk, SHORT_TERM_MONTHS, type AllocationPlan, type PlanStep } from './allocation'
import { RISKY_MAX_PCT, RISKY_MIN_IDLE_MONTHS, RISKY_TRIM_PCT, REBALANCE_SELL_MONTHS } from './mix'
import { inflationPhrase } from './inflation'
import { RISKY_DROP_PCT } from './performance'

type Profile = Pick<
  ReconciledProfile,
  'riskAttitude' | 'horizon' | 'irregularIncome' | 'minLiquidityCents' | 'adult' | 'work' | 'dependents' | 'investingExperience' | 'lossCapacity'
>

/** «Respondiste «En más de 5 años»» para la respuesta guardada; `null` si no hay. */
function answer(id: ProfileQuestionId, value: unknown): string | null {
  const option = PROFILE_QUESTIONS.find((q) => q.id === id)?.options.find((o) => o.fact.value === value)
  return option ? `«${option.label}»` : null
}

const MIX_BY_RISK = {
  conservative: 'más renta fija que renta variable, porque prefieres no arriesgar',
  balanced: 'sobre todo renta variable global, con una parte de renta fija que da estabilidad',
  dynamic: 'casi todo en renta variable global, porque llevas bien los altibajos',
} as const

export function stepReasons(step: PlanStep, plan: AllocationPlan, profile: Profile): string[] {
  const why: string[] = []
  const risk = answer('riskAttitude', profile.riskAttitude)
  const horizon = answer('horizon', profile.horizon)
  switch (step.kind) {
    case 'raise-cushion':
      if (profile.irregularIncome === true || profile.work === 'self-employed' || profile.work === 'unemployed')
        why.push(`Tus ingresos pueden cambiar o faltar, así que el colchón son ${CUSHION_MONTHS.irregular} meses de gasto y no ${CUSHION_MONTHS.regular}.`)
      why.push('La meta se calculó con lo que gastabas al crearla y no se actualiza sola: si gastas más, el colchón tiene que crecer contigo.')
      break
    case 'create-cushion':
    case 'fill-cushion':
    case 'move-cushion-first': {
      if (step.kind === 'fill-cushion' && step.starter) {
        why.push('Tienes deudas caras: cada mes que tardas en devolverlas te cuesta intereses, así que de momento basta con un mes de gasto apartado para imprevistos.')
        why.push('Sin ese mínimo, un imprevisto te obligaría a endeudarte otra vez.')
        break
      }
      const c = plan.cushion
      if (c?.source === 'min-liquidity' && profile.minLiquidityCents !== undefined)
        why.push(`Dijiste que quieres tener siempre al menos ${formatCents(profile.minLiquidityCents)} líquidos.`)
      else if (c?.source === 'months') {
        const work = profile.work === 'self-employed' || profile.work === 'unemployed' ? answer('work', profile.work) : null
        if (profile.irregularIncome === true)
          why.push(`Respondiste ${answer('irregularIncome', true)} sobre tus ingresos: un mes flojo no debe obligarte a tocar tus objetivos, por eso la base son ${CUSHION_MONTHS.irregular} meses de gasto y no ${CUSHION_MONTHS.regular}.`)
        else if (work)
          why.push(`Sobre tu situación respondiste ${work}: tus ingresos pueden fallar sin aviso, por eso la base son ${CUSHION_MONTHS.irregular} meses de gasto y no ${CUSHION_MONTHS.regular}.`)
        else why.push(`${CUSHION_MONTHS.regular} meses de tu gasto habitual es lo normal con ingresos estables.`)
        if (profile.dependents === true)
          why.push(`A si alguien depende de tu dinero respondiste ${answer('dependents', true)}: un imprevisto no te afecta solo a ti, así que el colchón suma ${CUSHION_MONTHS.dependentsExtra} meses más${c.months ? ` (${c.months} en total)` : ''}.`)
      }
      why.push('Sin colchón, cualquier imprevisto te obligaría a sacar dinero invertido, quizá justo en un mal momento.')
      break
    }
    case 'short-term-objectives':
      why.push(`Los necesitas en 5 años o menos: el dinero que vas a usar pronto no se arriesga, porque una inversión podría estar en pérdidas justo entonces.`)
      break
    case 'invest-long-term': {
      const applied = planRisk(profile)
      if (risk && applied === profile.riskAttitude) why.push(`Sobre el riesgo respondiste ${risk}: por eso la mezcla lleva ${MIX_BY_RISK[applied!]}.`)
      else if (risk && applied)
        why.push(`Sobre el riesgo respondiste ${risk}, pero a si una caída te obligaría a cambiar tus planes respondiste ${answer('lossCapacity', 'low')}: lo que puedes permitirte manda, así que la mezcla es equilibrada (${MIX_BY_RISK[applied]}) y sin parte arriesgada.`)
      if (horizon) why.push(`Sobre cuándo necesitarás el dinero respondiste ${horizon}${profile.horizon === 'medium' ? ': con un plazo medio, la mezcla lleva más renta fija' : ''}.`)
      if (step.noObjectives) why.push('No tienes objetivos pendientes, así que lo que te sobra no tiene otro destino: por eso se invierte una parte mayor.')
      else why.push('Tienes objetivos pendientes: por eso solo se invierte una parte y el resto va a ellos.')
      if (step.mix.some((p) => p.key === 'risky'))
        why.push(`Tienes la parte arriesgada (como mucho el ${RISKY_MAX_PCT} %) porque se cumplen todas las condiciones: perfil dinámico, algo de experiencia invirtiendo, plazo largo, colchón completo, ningún objetivo cercano con retraso y dinero parado de más de ${RISKY_MIN_IDLE_MONTHS} meses de gasto.`)
      else if (applied === 'dynamic' && profile.horizon === 'long' && profile.investingExperience === 'none')
        why.push(`A si has invertido alguna vez respondiste ${answer('investingExperience', 'none')}: por eso no hay parte arriesgada. Se empieza por lo diversificado, que es lo que mejor perdona los errores.`)
      if (step.rebalance) why.push('Lo que ya tienes invertido se ha alejado de tu mezcla: en vez de vender, lo nuevo va a lo que falta.')
      if (plan.inflation) why.push(`Con ${inflationPhrase(plan.inflation)}, el dinero quieto en la cuenta pierde poder de compra cada año; invertir a largo plazo busca crecer más que la inflación, aunque con altibajos.`)
      break
    }
    case 'plan-gifts':
      why.push('Los regalos no salen en tu gasto de cada mes, pero llegan todos los años y, si no los apartas, se comen el ahorro de ese mes.')
      break
    case 'idle-money':
      if (step.monthly) why.push(`Tu ahorro para invertir es de ${formatCents(step.monthly.savingsCents)} al mes: por separado tardarías meses en poder invertirlo, así que va en la misma compra.`)
      why.push('Tu colchón está completo y tus objetivos tienen lo que necesitan: este dinero no tiene ningún destino.')
      if (step.boost) {
        why.push('Invertir de una vez ha salido mejor que esperar unas 2 de cada 3 veces. Decidiste que, cuando la bolsa cae con fuerza, tu plan adelante parte de tu dinero sin destino: el mismo dinero compra más participaciones, aunque nadie sabe si seguirá bajando.')
        why.push('Solo se adelanta la mitad: si sigue bajando, todavía te queda para seguir comprando. Lo que inviertes cada mes no cambia.')
      }
      if (step.byCap) why.push('Dijiste cuánto puedes invertir de verdad cada mes: el plan no te pide más. Puedes cambiarlo en «Tu decisión del mes».')
      else if (step.safe && horizon) why.push(`Sobre cuándo necesitarás el dinero respondiste ${horizon}: por eso no se invierte.`)
      else if (risk) why.push(`Se reparte con tu misma mezcla, que sale de tu respuesta sobre el riesgo: ${risk}.`)
      break
    case 'invest-for-goals':
      why.push(step.keepGrowing ? 'No piensas gastar este dinero en la fecha: invertir cada mes da tiempo a que las caídas se recuperen y a crecer más que la inflación.' : step.mixedGoals ? 'Son objetivos que no piensas gastar en su fecha o a más de 5 años: invertir cada mes da tiempo a que las caídas se recuperen y a crecer más que la inflación.' : 'Para un objetivo a más de 5 años, invertir cada mes da tiempo a que las caídas se recuperen y a crecer más que la inflación.')
      if (risk) why.push(step.mediumHorizon ? `Se reparte con tu respuesta sobre el riesgo (${risk}) y con tu plazo${horizon ? ` (${horizon})` : ''}, sin parte arriesgada: mientras no aclares si usarás el dinero en la fecha, lleva más renta fija.` : `Se reparte con tu respuesta sobre el riesgo (${risk}), a largo plazo y sin parte arriesgada: es dinero con destino.`)
      why.push('La cifra es lo que falta entre los meses que quedan, sin contar con la rentabilidad, para no prometer nada que el mercado no asegura.')
      break
    case 'confirm-horizon':
      if (horizon) why.push(`Sobre cuándo necesitarás el dinero respondiste ${horizon}, pero el objetivo está marcado «sigue creciendo»: no se gasta en la fecha.`)
      why.push('Con 2 o 3 años por delante, una caída fuerte de la bolsa puede no haberse recuperado aún: por eso importa saber si vas a usar el dinero.')
      why.push('Ante la duda, el plan elige lo prudente (más renta fija) y te pregunta, en vez de suponer que no lo tocarás.')
      break
    case 'goal-cash-to-safe':
      why.push('Lo vas a usar en pocos años: una caída de la bolsa podría pillarte justo cuando lo necesites, así que no se invierte.')
      why.push('Pero tampoco tiene por qué estar quieto: en ahorro seguro no baja y al menos compensa parte de la inflación.')
      break
    case 'overdue-goal':
      why.push('Un objetivo con la fecha pasada sigue apartando dinero: si ya lo usaste, ese dinero queda libre; si no, con una fecha nueva el plan sabe cuánto falta cada mes.')
      break
    case 'move-goal-to-safe':
      why.push('Cerca de la fecha, una caída de la bolsa ya no tiene tiempo de recuperarse y podrías llegar con menos de lo que necesitas.')
      why.push('Hacerlo poco a poco evita venderlo todo justo en un mal momento.')
      break
    case 'invest-goal-money':
      why.push(
        step.keepGrowing
          ? 'Es dinero que no piensas gastar en la fecha: quieto en la cuenta pierde frente a la inflación; invertido tiene tiempo de recuperarse de las caídas.'
          : step.mixedGoals
            ? 'Son objetivos que no piensas gastar en su fecha o a más de 5 años: quieto en la cuenta pierde frente a la inflación; invertido tiene tiempo de recuperarse de las caídas.'
            : 'Para un objetivo a más de 5 años, el dinero quieto en la cuenta pierde frente a la inflación; invertido tiene tiempo de recuperarse de las caídas.',
      )
      if (risk) why.push(step.mediumHorizon ? `Se reparte con tu respuesta sobre el riesgo (${risk}) y con tu plazo${horizon ? ` (${horizon})` : ''}, sin parte arriesgada: mientras no aclares si usarás el dinero en la fecha, lleva más renta fija.` : `Se reparte con tu respuesta sobre el riesgo (${risk}), a largo plazo y sin parte arriesgada: es dinero con destino.`)
      if (step.keepGrowing) why.push('Lo que sí vayas a necesitar, como más gastos al hacerte mayor, lo cubre tu colchón: se calcula con tu gasto habitual y crece si tus gastos suben.')
      else why.push('Cuando falten unos 3 años, lo prudente es irlo pasando a ahorro seguro, para que una caída no te pille justo antes.')
      break
    case 'pay-debt':
      why.push(`Una deuda al ${String(step.aprPct).replace('.', ',')} % te cuesta ese interés cada año, pase lo que pase. Devolverla antes es una rentabilidad segura; invertir no lo es.`)
      if (step.expectedReturnPct !== null && risk)
        why.push(`Con tu respuesta sobre el riesgo (${risk}), tu mezcla podría rendir unos ${String(step.expectedReturnPct).replace('.', ',')} % al año: menos de lo que te cuesta la deuda.`)
      why.push('Antes de ir a por la deuda se aparta un mes de gasto, para que un imprevisto no te obligue a endeudarte otra vez.')
      break
    case 'debt-choice':
      why.push('Con un interés medio, ninguna de las dos opciones es claramente mejor: invertir puede rendir más a largo plazo, pero devolver la deuda es seguro y te quita una cuota.')
      if (risk) why.push(`Si sobre el riesgo respondiste ${risk} y te quita el sueño deber dinero, devolverla antes también es una buena decisión.`)
      break
    case 'debt-load':
      why.push('Los bancos consideran sano que las cuotas no pasen del 30–35 % de tus ingresos: por encima, cualquier imprevisto te aprieta.')
      break
    case 'trim-risky':
      why.push(`La parte arriesgada puede perderlo casi todo. Por encima del ${RISKY_TRIM_PCT} % de lo que tienes invertido, una mala racha se notaría en todo tu dinero.`)
      why.push('Recoger beneficios cuando algo se ha disparado no es adivinar el mercado: es volver al riesgo que elegiste.')
      break
    case 'rebalance-sell':
      if (risk) why.push(`Tu mezcla sale de tu respuesta sobre el riesgo (${risk}) y de tu plazo: si se descuadra mucho, llevas más (o menos) riesgo del que elegiste.`)
      why.push(`Solo se propone vender cuando el descuadre es grande y el dinero nuevo de ${REBALANCE_SELL_MONTHS} meses no bastaría: así no pagas impuestos ni comisiones por diferencias pequeñas.`)
      break
    case 'risky-drop':
      why.push('Con una sola empresa, un sector o una cripto no hay nada que compense la caída: si el problema es suyo, puede no volver a subir. Un índice mundial, en cambio, siempre se ha recuperado con el tiempo.')
      why.push(`A partir de una caída del ${RISKY_DROP_PCT} % sobre lo que pusiste, el plan deja de meterle dinero nuevo hasta que lo revises: así una mala apuesta no se hace más grande.`)
      break
    case 'forecast-basis':
      why.push('Declaraste un ingreso fijo, así que no hace falta esperar a tener dos meses completos para empezar.')
      break
    default:
      break
  }
  return why
}
