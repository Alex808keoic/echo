/** Lo que sabe Finax de ti para elegir el producto exacto (`guide/choose.ts`): tu perfil, tu plan y tus inversiones. */
import type { AxisDecision } from '../types'
import type { ChoiceContext } from '../guide/choose'
import type { PlanInvestment } from './allocation'
import type { MixPart, SleeveKey } from './mix'

const centsOf = (mix: readonly MixPart[], key: SleeveKey) => mix.reduce((t, p) => t + (p.key === key ? p.cents : 0), 0)
const monthsBetween = (from: string, to: string) => Math.max(0, (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)))

export function choiceContext(decision: AxisDecision, invested: PlanInvestment): ChoiceContext {
  const profile = decision.profile.fields
  const asOf = decision.context.asOf
  const amounts = (key: SleeveKey) => ({ monthlyCents: centsOf(invested.monthlyMix, key), lumpCents: centsOf(invested.lumpMix, key) })
  return {
    ...(profile.investPlatform !== undefined ? { platform: profile.investPlatform } : {}),
    ...(profile.worldScope !== undefined ? { worldScope: profile.worldScope } : {}),
    ...(profile.ethicalInvesting !== undefined ? { ethical: profile.ethicalInvesting } : {}),
    minor: profile.adult === false,
    ...(profile.adult === false && profile.investAccount !== undefined ? { account: profile.investAccount } : {}),
    monthsToAdult: profile.adult === false && profile.age ? monthsBetween(asOf, profile.age.adulthoodDate) : 0,
    equity: amounts('global-equity'),
    bonds: amounts('bonds'),
    held: decision.context.investments.positions.map((p) => ({ name: p.name, valueCents: p.valueCents })),
    asOf,
  }
}

/** El mismo, para una etapa futura: con sus importes y sin lo que solo vale siendo menor. */
export function choiceAt(choice: ChoiceContext, monthsAhead: number, mix: readonly MixPart[]): ChoiceContext {
  const { account, risingRates, rates: _today, ...rest } = choice
  const minor = choice.minor && monthsAhead < choice.monthsToAdult
  const amounts = (key: SleeveKey) => ({ monthlyCents: centsOf(mix, key), lumpCents: 0 })
  // La actualidad de hoy no vale para una etapa que empieza dentro de años.
  return { ...rest, minor, ...(risingRates && monthsAhead === 0 ? { risingRates } : {}), ...(minor && account ? { account } : {}), monthsToAdult: Math.max(0, choice.monthsToAdult - monthsAhead), equity: amounts('global-equity'), bonds: amounts('bonds') }
}
