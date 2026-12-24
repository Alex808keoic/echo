/**
 * El marcador de aciertos (2026-12-24): el job apunta una vez al mes lo que Finax recomendaba por la época
 * (`seasons.json`, sin datos de nadie) y aquí se comprueba, pasados 3 meses, si fue mejor que lo de siempre.
 * Puro. Solo se juzga lo que la época cambia: el plazo de los bonos y el del ahorro seguro.
 */
import { indicatorFreshness } from './freshness'
import { readSeason, SEASON_LIMITS, type SeasonId } from './season'
import type { MarketIndicator } from './types'

export interface SeasonEntry {
  /** Día en que se apuntó. */
  date: string
  season: SeasonId
  bonds: 'short' | 'usual'
  savings: 'short' | 'long' | 'any'
  /** Rentabilidades de aquel día (%). */
  bondYield: number | null
  letrasYield: number | null
}

export const TRACK = Object.freeze({ KEEP: 36, MIN_DAYS: 90, MAX_DAYS: 365, DURATION: 8 })

const isYield = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v))
const SEASONS: readonly SeasonId[] = ['scare', 'recession', 'inflation-up', 'inflation', 'easing', 'calm']

/** Lee `seasons.json` sin fiarse de su forma. */
export function parseSeasonLog(raw: unknown): SeasonEntry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((e): e is SeasonEntry => typeof e?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && SEASONS.includes(e.season) && ['short', 'usual'].includes(e.bonds) && ['short', 'long', 'any'].includes(e.savings) && isYield(e.bondYield) && isYield(e.letrasYield))
    .map(({ date, season, bonds, savings, bondYield, letrasYield }) => ({ date, season, bonds, savings, bondYield, letrasYield }))
    .slice(-TRACK.KEEP)
}

const fresh = (list: readonly MarketIndicator[], key: string, now: Date) => {
  const i = list.find((x) => x.key === key)
  return i && i.value !== null && indicatorFreshness(i, now) === 'fresh' ? i : null
}

/** Apunta la época la primera vez de cada mes. Lo apuntado no se cambia nunca: si no, el marcador no valdría nada. */
export function logSeason(log: readonly SeasonEntry[], indicators: readonly MarketIndicator[], now: Date): SeasonEntry[] {
  const date = now.toISOString().slice(0, 10)
  if (log.some((e) => e.date.slice(0, 7) === date.slice(0, 7))) return [...log]
  const season = readSeason(indicators, now)
  if (!season) return [...log]
  const move = fresh(indicators, 'ecb-dfr', now)?.changePct ?? 0
  const inflation = (fresh(indicators, 'ine-ipc', now) ?? fresh(indicators, 'ea-hicp', now))?.value ?? 0
  return [
    ...log,
    {
      date,
      season: season.id,
      bonds: (move > 0 && inflation >= SEASON_LIMITS.highInflation ? 'short' : 'usual') as SeasonEntry['bonds'],
      savings: (move > 0 ? 'short' : move < 0 ? 'long' : 'any') as SeasonEntry['savings'],
      bondYield: fresh(indicators, 'ea-10y', now)?.value ?? null,
      letrasYield: fresh(indicators, 'es-letras-1y', now)?.value ?? null,
    },
  ].slice(-TRACK.KEEP)
}

export interface TrackResult {
  date: string
  what: string
  good: boolean
  detail: string
}
export interface TrackRecord {
  results: TrackResult[]
  good: number
  /** Cuándo se podrá juzgar lo primero que falta (`YYYY-MM-DD`), si aún no hay nada. */
  nextDate: string | null
}

const n = (v: number) => Math.abs(v).toLocaleString('es-ES', { maximumFractionDigits: 1 })

export function trackRecord(log: readonly SeasonEntry[], indicators: readonly MarketIndicator[], now: Date = new Date()): TrackRecord {
  const bondNow = fresh(indicators, 'ea-10y', now)?.value ?? null
  const letrasNow = fresh(indicators, 'es-letras-1y', now)?.value ?? null
  const results: TrackResult[] = []
  const calls = log.filter((e) => e.bonds === 'short' || e.savings !== 'any')
  for (const e of calls) {
    const days = Math.floor((now.getTime() - Date.parse(e.date)) / 86_400_000)
    if (days < TRACK.MIN_DAYS || days > TRACK.MAX_DAYS) continue
    if (e.bonds === 'short' && e.bondYield !== null && e.letrasYield !== null && bondNow !== null) {
      // Aproximado: el largo cobra su interés y pierde (o gana) unas 8 veces lo que se mueve el tipo; el corto, solo su interés.
      const diff = ((e.letrasYield - e.bondYield) * days) / 365 + TRACK.DURATION * (bondNow - e.bondYield)
      if (Math.abs(diff) >= 0.1) results.push({ date: e.date, what: 'Bonos de corto plazo', good: diff > 0, detail: `Habrían ido unos ${n(diff)} puntos ${diff > 0 ? 'mejor' : 'peor'} que los de 10 años.` })
    }
    if (e.savings !== 'any' && e.letrasYield !== null && letrasNow !== null && Math.abs(letrasNow - e.letrasYield) >= 0.1) {
      const rose = letrasNow > e.letrasYield
      results.push({ date: e.date, what: e.savings === 'short' ? 'Ahorro a plazo corto' : 'Ahorro a 12 meses', good: (e.savings === 'short') === rose, detail: `Las Letras a 1 año han ${rose ? 'subido' : 'bajado'} ${n(letrasNow - e.letrasYield)} puntos desde entonces.` })
    }
  }
  const pending = calls.map((e) => Date.parse(e.date) + TRACK.MIN_DAYS * 86_400_000).filter((t) => t > now.getTime()).sort((a, b) => a - b)[0]
  return { results: results.reverse(), good: results.filter((r) => r.good).length, nextDate: results.length === 0 && pending !== undefined ? new Date(pending).toISOString().slice(0, 10) : null }
}
