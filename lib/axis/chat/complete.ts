/**
 * La respuesta, entera (31-12-2026). Con la IA real salían tres fallos: anunciar algo y no decirlo («te lo explico de
 * forma sencilla.»), un veredicto a secas («No la aceptes.») y dar por hecho si es chico o chica («sigas centrada en»).
 *
 * Si la pregunta es claramente de una ficha del día a día, la ficha completa lo que falta. Si no, un anuncio sin nada
 * detrás no vale y lo intenta el siguiente proveedor; un veredicto a secas sí, porque es una respuesta.
 *
 * Y tres más, leyendo la batería del 31-12-2026: callarse el dato que se pregunta (la garantía sin los «3 años», la multa
 * sin el descuento), decir «al año» de una cifra del mes y llamar «de tus ingresos» a un porcentaje de los gastos.
 */
import { isBareVerdict, isUnfinished, withoutPromise } from '../../unfinished'
import { moneyCardsFor, type MoneyCard } from '../guide/money-cards'
import { formatCents } from '../../money'
import type { FinancialContext } from '../types'

/** Solo lo que se puede cambiar sin tocar la frase de alrededor; el resto lo evita el prompt. */
const NEUTRAL: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!\p{L})centrad[oa]s? en(?!\p{L})/giu, 'con el foco en'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s|qu[eé]date|quedarte|vivir|vivir[aá]s|dormir|dormir[aá]s|ir|ir[aá]s|vas) )m[aá]s tranquil[oa](?!\p{L})/giu, 'con más calma'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s|qu[eé]date|quedarte) )tranquil[oa](?!\p{L})/giu, 'en calma'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s) )preparad[oa] para (?=\p{L}+r(?!\p{L}))/giu, 'en condiciones de '],
]

export const neutralGender = (text: string): string => NEUTRAL.reduce((t, [re, to]) => t.replace(re, to), text)

/** «Tu ahorro mensual subiría de 485,00 € a 535,00 € al año»: lo mensual es al mes. */
const MONTHLY_AS_YEARLY = /((?<!\p{L})(?:ahorro|gasto|ingreso)s? mensual(?:es)?(?!\p{L})[^;€\n]{0,45}€ (?:a|hasta) (?:unos )?[\d.,]+\s€) al año(?!\p{L})/giu

/**
 * «210,00 € en restaurantes, un 20 % de tus ingresos», cuando ese 20 % es lo que pesan en los gastos. Se mira la categoría
 * de la que habla la frase (otra puede ser, por casualidad, el 20 % de los ingresos); si no nombra ninguna, todas.
 */
function rightShares(text: string, { flows: { current } }: FinancialContext): string {
  const { incomeCents, expenseCents, savingsRatePct, incomeByCategory, expensesByCategory } = current
  if (incomeCents <= 0) return text
  return text.replace(/(?<![\d.,])(\d{1,3})(\s?% de (?:tus|los) )ingresos(?!\p{L})/giu, (all: string, n: string, middle: string, at: number) => {
    const sentence = text.slice(0, at).split(/[.!?]\s|\n/).at(-1)!.toLowerCase().replace(/\s/g, ' ')
    const named = expensesByCategory.filter((c) => sentence.includes(c.label.toLowerCase()) || sentence.includes(formatCents(c.cents).replace(/\s/g, ' ')))
    const about = named.length > 0 ? named : expensesByCategory
    const ofIncome = [...about.map((c) => (c.cents / incomeCents) * 100), ...(named.length > 0 ? [] : [savingsRatePct ?? -1, (expenseCents / incomeCents) * 100, ...incomeByCategory.map((c) => c.pct)])]
    const is = (pct: number) => Math.round(pct) === Number(n)
    return about.some((c) => is(c.pct)) && !ofIncome.some(is) ? `${n}${middle}gastos` : all
  })
}

/** La frase de la ficha con el dato que se preguntaba, si la respuesta no lo dice. */
function missingFact(text: string, card: MoneyCard | undefined): string {
  if (!card?.key || card.key.test(text) || text.trimEnd().endsWith('?')) return ''
  return card.text.split(/(?<=[.!?])\s+(?=\p{Lu})/u).find((s) => card.key!.test(s)) ?? ''
}

/** No ha entendido algo de antes: si la IA solo promete explicarlo, se pregunta qué parte. */
const NOT_CLEAR = /(?<!\p{L})(?:no (?:me |te )?(?:ha quedado|queda|qued[oó]) (?:muy |del todo |nada )?claro|no (?:lo |te |la )?(?:entiendo|entend[ií]|pillo|he entendido)|lo de antes)(?!\p{L})/iu
const WHICH_PART = '¿Qué parte es la que no te ha quedado clara? Dímela con tus palabras y vamos a esa.'

/** El texto listo, o `null` si se quedó en promesa y no hay con qué completarlo. */
export function completeReply(text: string, message: string, context?: FinancialContext): string | null {
  const monthly = neutralGender(text).replace(MONTHLY_AS_YEARLY, '$1 al mes')
  const said = context ? rightShares(monthly, context) : monthly
  const promise = isUnfinished(said)
  const [card] = moneyCardsFor(message)
  if (!promise && !isBareVerdict(said)) return [said, missingFact(said, card)].filter(Boolean).join('\n\n')
  if (!card) return !promise ? said : NOT_CLEAR.test(message) ? WHICH_PART : null
  return [promise ? withoutPromise(said) : said.trim(), card.text].filter(Boolean).join('\n\n')
}
