/**
 * En qué época estamos, con reglas fijas y los datos vigentes (2026-12-24). Puro, sin IA.
 *
 * Describe lo que ya se ve, nunca lo que va a pasar. NO mueve cuánto inviertes en bolsa: se probó una regla que lo
 * movía hasta 10 puntos y no superó a no tocar nada (`scripts/backtest`, docs/AXIS.md). Lo que sí cambia: el plazo de
 * los bonos nuevos (`risingRates`), a qué plazo conviene el ahorro seguro y qué errores son típicos de cada época.
 */
import { SEASON_HISTORY, EXPENSIVE_HISTORY, type SeasonPast } from './season-history'
import type { ContextIndicator, IndicatorFreshness, MarketIndicator } from './types'
import { indicatorFreshness } from './freshness'

export type SeasonId = 'scare' | 'recession' | 'inflation-up' | 'inflation' | 'easing' | 'calm'

export const SEASON_LIMITS = Object.freeze({
  /** Inflación alta: la misma cifra que decide los bonos cortos (`HIGH_INFLATION_PCT`). */
  highInflation: 2.5,
  /** Caída desde el máximo de 12 meses que ya es una caída fuerte (%). */
  drawdown: -20,
  /** Índice del miedo (VIX) y tensión de la eurozona (0–100) de momentos de susto. */
  vix: 30,
  stress: 30,
  /** Subida del paro en un año (puntos) que, con la economía encogiendo, es una recesión. */
  unemploymentRise: 0.5,
  /** Bolsa cara: más que en el 90 % de los últimos 50 años. */
  expensive: 90,
})

export interface Season {
  id: SeasonId
  title: string
  summary: string
  /** Los datos que lo dicen. */
  because: string[]
  /** Los que no encajan: la época casi nunca es de libro. */
  but: string[]
  /** Qué hace Finax distinto en esta época. Reglas generales, sin productos. */
  doing: string[]
  /** El error típico de esta época. */
  avoid: string
  /** Lo que pasó en épocas parecidas. */
  past: SeasonPast
  /** Bolsa cara: aviso aparte, porque puede darse en cualquier época. */
  expensive: string | null
}

type Reading = MarketIndicator & { freshness?: IndicatorFreshness }
const n = (v: number, d = 1) => v.toLocaleString('es-ES', { maximumFractionDigits: d })
const signed = (v: number, d = 2) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${n(Math.abs(v), d)}`

const TEXT: Record<SeasonId, { title: string; summary: string; avoid: string }> = {
  scare: { title: 'Susto en los mercados', summary: 'La bolsa ha caído con fuerza o hay mucha tensión.', avoid: 'Vender por miedo: convierte la caída en una pérdida de verdad.' },
  recession: { title: 'La economía se encoge', summary: 'Se produce menos y el paro sube.', avoid: 'Quedarte sin colchón justo cuando es más fácil perder ingresos.' },
  'inflation-up': { title: 'Inflación alta y tipos subiendo', summary: 'Los precios suben más de lo normal y el BCE encarece el dinero para frenarlos.', avoid: 'Comprar bonos a muchos años o atar tu ahorro a un plazo largo mientras los tipos suben.' },
  inflation: { title: 'Inflación alta', summary: 'Los precios suben más de lo normal, sin que el BCE esté subiendo tipos ahora.', avoid: 'Dejar parado mucho dinero que no necesitas: cada mes compra menos.' },
  easing: { title: 'Tipos bajando', summary: 'La inflación está controlada y el BCE abarata el dinero.', avoid: 'Dejar todo en cuentas que cada mes pagarán menos.' },
  calm: { title: 'Época tranquila', summary: 'Ni la inflación, ni los tipos, ni la bolsa dan hoy señales fuertes.', avoid: 'Arriesgar más de la cuenta porque todo va bien.' },
}

/** `null` sin inflación o sin tipos vigentes: con menos, sería adivinar. */
export function readSeason(indicators: readonly Reading[], now: Date = new Date()): Season | null {
  const by = new Map(indicators.filter((i) => typeof i.value === 'number' && Number.isFinite(i.value) && (i.freshness ?? indicatorFreshness(i, now)) === 'fresh').map((i) => [i.key, i]))
  const val = (k: string) => by.get(k)?.value ?? null
  const chg = (k: string) => by.get(k)?.changePct ?? null
  const inflationKey = by.has('ine-ipc') ? 'ine-ipc' : 'ea-hicp'
  const inflation = val(inflationKey)
  const rate = val('ecb-dfr')
  if (inflation === null || rate === null) return null

  const L = SEASON_LIMITS
  const move = chg('ecb-dfr') ?? 0
  const high = inflation >= L.highInflation
  const drawdown = val('us-drawdown'), vix = val('vix'), stress = val('ea-ciss')
  const gdp = val('ea-gdp'), jobs = chg('ea-unemp')
  const scared = (drawdown !== null && drawdown <= L.drawdown) || (vix !== null && vix >= L.vix) || (stress !== null && stress >= L.stress)
  const shrinking = gdp !== null && gdp < 0
  const losingJobs = jobs !== null && jobs >= L.unemploymentRise
  const id: SeasonId = scared ? 'scare' : shrinking && losingJobs ? 'recession' : high ? (move > 0 ? 'inflation-up' : 'inflation') : move < 0 ? 'easing' : 'calm'

  const facts = {
    inflation: `Inflación en ${inflationKey === 'ine-ipc' ? 'España' : 'la eurozona'}: ${n(inflation)} %; el BCE busca un 2 %.`,
    rate: move === 0 ? `Tipo del BCE: ${n(rate, 2)} %, sin cambios.` : `El BCE ${move > 0 ? 'subió' : 'bajó'} su tipo ${n(Math.abs(move), 2)} puntos, hasta el ${n(rate, 2)} %.`,
    drawdown: drawdown === null ? null : `La bolsa de EE. UU. está un ${n(Math.abs(drawdown))} % por debajo de su máximo del último año.`,
    vix: vix === null ? null : `Índice del miedo (VIX): ${n(vix)}; por encima de ${L.vix} hay susto.`,
    stress: stress === null ? null : `Tensión financiera en la eurozona: ${n(stress)} de 100.`,
    gdp: gdp === null ? null : `La economía de la eurozona ${gdp < 0 ? 'se encogió' : gdp > 0 ? 'creció' : 'no creció'}${gdp === 0 ? '' : ` un ${n(Math.abs(gdp))} %`} en el último trimestre.`,
    jobs: jobs === null ? null : `Paro en la eurozona: ${n(val('ea-unemp') as number)} % (${signed(jobs, 1)} puntos en un año).`,
  }
  const because: Array<string | null> = {
    scare: [drawdown !== null && drawdown <= L.drawdown ? facts.drawdown : null, vix !== null && vix >= L.vix ? facts.vix : null, stress !== null && stress >= L.stress ? facts.stress : null],
    recession: [facts.gdp, facts.jobs],
    'inflation-up': [facts.inflation, facts.rate],
    inflation: [facts.inflation, facts.rate],
    easing: [facts.rate, facts.inflation],
    calm: [facts.inflation, facts.rate, scared ? null : facts.vix],
  }[id]

  const falling = (chg(inflationKey) ?? 0) < 0
  const but: Array<string | null> = [
    high && falling ? `Pero la inflación baja: ${n(Math.abs(chg(inflationKey) as number))} puntos menos que en el dato anterior.` : null,
    (id === 'inflation-up' || id === 'inflation' || id === 'scare') && gdp !== null && gdp > 0 ? facts.gdp : null,
    id !== 'recession' && shrinking ? facts.gdp : null,
    id !== 'recession' && losingJobs ? facts.jobs : null,
    (id === 'scare' || id === 'recession') && high ? facts.inflation : null,
  ]

  const savings =
    move > 0
      ? 'Ahorro seguro: mejor a plazos cortos (3 a 6 meses). Si los tipos siguen subiendo, renuevas a uno mejor.'
      : move < 0
        ? 'Ahorro seguro: lo que no necesites en un año, a un plazo de 12 meses, para mantener el tipo de hoy si siguen bajando.'
        : 'Ahorro seguro: elige el plazo por cuándo lo necesitas. Hoy los tipos no dan una razón para otra cosa.'
  const doing = [
    ...(id === 'recession' ? ['Primero el colchón: complétalo antes de invertir más.'] : []),
    high && move > 0 ? 'Bonos nuevos: de corto plazo. Si los tipos siguen subiendo, pierden mucho menos que los largos.' : 'Bonos nuevos: los de siempre. No hay motivo para evitar los de más plazo.',
    savings,
    'Bolsa: la misma parte de tu plan. Probé a moverla según la época y no mejoró.',
  ]

  const pctl = val('us-cape-pctl'), cape = val('us-cape')
  const expensive =
    pctl !== null && pctl >= L.expensive
      ? `La bolsa de EE. UU. está cara${cape === null ? '' : `: cuesta ${n(cape)} veces sus beneficios`}, más que en el ${n(pctl, 0)} % de los últimos 50 años. ${EXPENSIVE_HISTORY} No dice cuándo bajará ni es motivo para vender: sí para no contar con ganancias como las de los últimos años.`
      : null

  const ok = (s: string | null): s is string => s !== null
  return { id, ...TEXT[id], because: because.filter(ok), but: but.filter(ok).slice(0, 2), doing, past: SEASON_HISTORY[id], expensive }
}

export const seasonOfContext = (m: { keyIndicators: ContextIndicator[]; assetIndicators?: ContextIndicator[] } | null | undefined): Season | null =>
  m ? readSeason([...m.keyIndicators, ...(m.assetIndicators ?? [])]) : null
