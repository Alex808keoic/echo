/**
 * Importes que el usuario escribe como se habla: «600 pavos», «2 mil», «quiero meter 500». Puro.
 *
 * El filtro del chat solo deja citar cifras que existen. Como «500» sin € no contaba, tiraba respuestas buenas a
 * preguntas corrientes (batería de la fase 6, 2026-12-24). Aquí se reescriben con € para leerlas como las demás.
 * Solo sirve para repetir lo que dijo el usuario y para las derivadas cerradas; nunca es un dato de Finax.
 */
import { formatCents } from '../../money'
import { extractFigures, messageFigures, moneyFigure, type AllowedFigure } from '../core/figures'
import type { FinancialContext } from '../types'

const euros = (n: number) => formatCents(Math.round(n * 100))
const toNumber = (s: string) => Number(s.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.'))

const NUM = String.raw`(?<![\d.,:/\p{L}-])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)`
const THOUSANDS = new RegExp(String.raw`${NUM}\s?(?:mil|k)(?!\p{L})(?:\s?(?:€|euros?|eur|pavos?|leuros?|pelas)(?!\p{L}))?`, 'giu')
const SLANG = new RegExp(String.raw`${NUM}\s?(?:eur|pavos?|leuros?|pelas)(?!\p{L})`, 'giu')
/** Un número suelto de 10 a 999.999, si no lleva detrás otra unidad ni es un año. */
const LOOSE = new RegExp(String.raw`${NUM}(?![\d.,:/%€-]*\d)(?!\s?(?:%|€|euros?|años?|mes(?:es)?|d[ií]as?|semanas?|horas?|veces|puntos?|acciones|fondos?|objetivos?|movimientos?|empresas|millones|por ciento|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep\p{L}*|octubre|noviembre|diciembre))(?!\p{L}))`, 'giu')

/** Solo los que llevan unidad («600 pavos», «2 mil»): un número suelto se queda como está. */
export const withUnits = (message: string): string =>
  message.replace(THOUSANDS, (_m, n: string) => euros(toNumber(n) * 1000)).replace(SLANG, (_m, n: string) => euros(toNumber(n)))

const numbersIn = (s: string): string[] => [...s.matchAll(/\d[\d.,]*/g)].map((m) => String(toNumber(m[0].replace(/[.,]+$/, ''))))

/** ¿Aporta la respuesta alguna cifra que no estuviera ya en la pregunta? Repetir «los 800 €» no explica nada. */
export function hasOwnFigure(reply: string, message: string): boolean {
  const asked = new Set(numbersIn(withUnits(message)))
  return numbersIn(reply).some((n) => !asked.has(n))
}

/** El mismo mensaje con los importes coloquiales escritos en euros. */
export function withEuros(message: string): string {
  return withUnits(message)
    .replace(LOOSE, (m, n: string) => {
      const v = toNumber(n)
      const year = /^\d{4}$/.test(n) && v >= 1990 && v <= 2100
      return Number.isInteger(v) && v >= 10 && v < 1_000_000 && !year ? euros(v) : m
    })
}

/** «¿Y si lo bajo a la mitad?»: la mitad de cada gasto del mes o importe mencionado, y el ahorro que quedaría. */
export function halfFigures(ctx: FinancialContext, message: string): AllowedFigure[] {
  if (!/(?<!\p{L})(?:mitad|medio|50 ?%)(?!\p{L})/iu.test(message)) return []
  const { current } = ctx.flows
  const spent = [...current.expensesByCategory.map((c) => ({ label: c.label, cents: c.cents })), { label: 'tus gastos', cents: current.expenseCents }]
  const said = messageFigures(withEuros(message)).flatMap((f) => (f.cents ? [{ label: f.text, cents: f.cents }] : []))
  return [
    ...spent.flatMap(({ label, cents }) => {
      const half = Math.round(cents / 2)
      return [moneyFigure(`La mitad de ${label}`, half, 'derived'), moneyFigure(`Ahorro del mes con la mitad de ${label}`, current.savingsCents + half, 'derived')]
    }),
    ...said.map(({ label, cents }) => moneyFigure(`La mitad de ${label}`, Math.round(cents / 2), 'derived')),
  ]
}

/** «Quiero meter 500» con 870 € por delante: lo que faltaría en cada objetivo después de ese importe. */
export function leftAfterFigures(ctx: FinancialContext, message: string): AllowedFigure[] {
  const said = messageFigures(withEuros(message)).flatMap((f) => (f.cents && f.cents > 0 ? [{ text: f.text, cents: f.cents }] : []))
  return ctx.objectives.flatMap((o) =>
    said.filter((s) => s.cents < o.remainingCents).map((s) => moneyFigure(`Lo que faltaría para «${o.name}» con ${s.text}`, o.remainingCents - s.cents, 'derived')),
  )
}

/** ¿Todos los importes de esta frase son del plan? (y hay al menos uno) */
export function onlyPlanAmounts(clause: string, plan: readonly AllowedFigure[]): boolean {
  const amounts = extractFigures(clause).filter((f) => f.kind === 'money')
  const keys = new Set(plan.map((f) => f.key))
  return amounts.length > 0 && amounts.every((f) => keys.has(f.key))
}
