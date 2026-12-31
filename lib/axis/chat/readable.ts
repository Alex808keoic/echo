/**
 * El contexto tal como lo lee la IA: importes ya escritos en euros y porcentajes redondeados. Puro.
 *
 * Con céntimos («213000»), los modelos gratuitos se equivocaban al convertir («213.000 €») y el filtro tiraba la
 * respuesta (batería de la fase 6, 2026-12-24). Así solo tienen que copiar la cifra.
 *
 * El porcentaje de una categoría dice de qué es: con «pct» a secas, la IA real llamó «20 % de tus ingresos» a lo que era
 * de los gastos (2026-12-31).
 */
import { formatPct } from '../../format'
import { formatCents } from '../../money'

const SHARE_OF: Record<string, string> = { expensesByCategory: 'pctOfExpenses', incomeByCategory: 'pctOfIncome' }

export function readable(value: unknown, shareName = 'pct'): unknown {
  if (Array.isArray(value)) return value.map((v) => readable(v, shareName))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      if (typeof v !== 'number') return [key, readable(v, SHARE_OF[key])]
      if (key === 'cents') return ['amount', formatCents(v)]
      if (key.endsWith('Cents')) return [key.slice(0, -5), formatCents(v)]
      if (key === 'pct' || key.endsWith('Pct')) return [key === 'pct' ? shareName : key, formatPct(Math.round(v))]
      return [key, Number.isInteger(v) ? v : Math.round(v * 10) / 10]
    }),
  )
}
