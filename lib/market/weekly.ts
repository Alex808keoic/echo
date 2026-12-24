/** «Qué ha cambiado»: hasta tres líneas con lo de las últimas semanas y qué hacer (2026-12-24). Puro, sin IA. */
import { indicatorFreshness } from './freshness'
import { SEASON_LIMITS, readSeason } from './season'
import type { MarketBaseline } from './moves'
import type { MarketResearch } from './types'

export interface WeeklyBrief {
  lines: string[]
  todo: string
  /** Hay algo que hacer. */
  act: boolean
}

export function weeklyBrief(research: MarketResearch, baseline: MarketBaseline | null, now: Date = new Date()): WeeklyBrief | null {
  const season = readSeason(research.indicators, now)
  if (!season) return null
  const before = baseline ? readSeason(baseline.indicators, new Date(baseline.generatedAt)) : null
  const lines: string[] = []
  const changed = before !== null && before.id !== season.id
  if (changed) lines.push(`Hemos pasado de «${before.title.toLowerCase()}» a «${season.title.toLowerCase()}».`)
  const recent = research.events
    .filter((e) => now.getTime() - Date.parse(e.date) <= 14 * 86_400_000 && e.impact !== 'low')
    .sort((a, b) => Number(b.impact === 'high') - Number(a.impact === 'high') || b.date.localeCompare(a.date))
  for (const e of recent) if (lines.length < 3) lines.push(`${e.title.replace(/[.\s]+$/, '')} (${e.source}).`)
  if (lines.length === 0) lines.push('Nada importante en las últimas dos semanas.')
  // Solo hay algo que hacer si cambia lo que la época decide: el plazo de los bonos y el del ahorro.
  const rate = (list: MarketResearch['indicators'], at: Date) => {
    const i = list.find((x) => x.key === 'ecb-dfr' && indicatorFreshness(x, at) === 'fresh')
    return i ? Math.sign(i.changePct ?? 0) : null
  }
  const was = baseline ? rate(baseline.indicators, new Date(baseline.generatedAt)) : null
  const is = rate(research.indicators, now)
  const act = was !== null && is !== null && was !== is
  const scared = season.id === 'scare'
  return {
    lines,
    act,
    todo: act
      ? `Qué hacer: ${season.doing.find((d) => d.startsWith('Ahorro'))}`
      : scared
        ? `Qué hacer: nada. Con caídas de más del ${Math.abs(SEASON_LIMITS.drawdown)} % o mucha tensión, seguir tu plan es lo que mejor ha funcionado.`
        : 'Qué hacer: nada. Sigue con tu plan.',
  }
}
