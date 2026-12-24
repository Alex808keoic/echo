/**
 * El contexto tal como lo lee la IA: importes ya escritos en euros y porcentajes redondeados. Puro.
 *
 * Con céntimos («213000»), los modelos gratuitos se equivocaban al convertir («213.000 €») y el filtro tiraba la
 * respuesta (batería de la fase 6, 2026-12-24). Así solo tienen que copiar la cifra.
 */
import { formatPct } from '../../format'
import { formatCents } from '../../money'

export function readable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readable)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      if (typeof v !== 'number') return [key, readable(v)]
      if (key === 'cents') return ['amount', formatCents(v)]
      if (key.endsWith('Cents')) return [key.slice(0, -5), formatCents(v)]
      if (key === 'pct' || key.endsWith('Pct')) return [key, formatPct(Math.round(v))]
      return [key, Number.isInteger(v) ? v : Math.round(v * 10) / 10]
    }),
  )
}
