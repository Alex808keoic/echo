/**
 * Cómo va la economía, para saber en qué época estamos (2026-12-24). Sin autenticación:
 * - Eurostat: paro (mensual, variación en un año) y PIB (trimestral, frente al trimestre anterior), España y eurozona;
 * - BCE: euro/dólar y tensión financiera de la eurozona (CISS, de 0 a 100);
 * - precio de la bolsa de EE. UU. frente a sus beneficios (CAPE de Shiller, copia pública mensual en GitHub).
 */
import { baseFor, daysBetween, fetchJSON, fetchText, parseEcbSeries, pctChange, round, source, type EcbSdmxJson, type Source, type SourceContext } from './shared'
import type { MarketIndicator } from '../../../lib/market/types'

const EUROSTAT = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data'
export const unemploymentUrl = (geo: string) => `${EUROSTAT}/une_rt_m?geo=${geo}&s_adj=SA&age=TOTAL&unit=PC_ACT&sex=T&lastTimePeriod=15&format=JSON`
export const gdpUrl = (geo: string) => `${EUROSTAT}/namq_10_gdp?geo=${geo}&unit=CLV_PCH_PRE&s_adj=SCA&na_item=B1GQ&lastTimePeriod=3&format=JSON`
export const EURUSD_URL = 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=jsondata&lastNObservations=30'
export const CISS_URL = 'https://data-api.ecb.europa.eu/service/data/CISS/D.U2.Z0Z.4F.EC.SS_CIN.IDX?format=jsondata&lastNObservations=30'
export const CAPE_URL = 'https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv'

/** Meses que puede tener de retraso un dato mensual, y trimestres uno trimestral. Más es una serie congelada. */
const MAX_MONTHS = 4
const MAX_QUARTERS = 3

interface JsonStat {
  value: Record<string, number>
  dimension: { time: { category: { index: Record<string, number> } } }
}

async function eurostat(ctx: SourceContext, url: string): Promise<Array<{ date: string; value: number }>> {
  const data = await fetchJSON<JsonStat>(ctx, url)
  return Object.entries(data.dimension.time.category.index)
    .sort((a, b) => a[1] - b[1])
    .map(([date, i]) => ({ date, value: data.value[String(i)] }))
    .filter((p) => Number.isFinite(p.value))
}

/** Meses transcurridos desde un periodo `YYYY-MM` o el final de `YYYY-Qn`. */
function monthsOld(period: string, now: Date): number {
  const m = /^(\d{4})-(?:Q([1-4])|(\d{2}))$/.exec(period)
  if (!m) throw new Error(`periodo no válido: ${period}`)
  return (now.getUTCFullYear() - Number(m[1])) * 12 + now.getUTCMonth() + 1 - (m[2] ? Number(m[2]) * 3 : Number(m[3]))
}

async function settle(tasks: Array<Promise<MarketIndicator[]>>): Promise<MarketIndicator[]> {
  const out = (await Promise.allSettled(tasks)).flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  if (out.length === 0) throw new Error('ninguna serie disponible')
  return out
}

export const eurostatEconomy: Source = async (ctx) => {
  const unemployment = async (geo: string, key: string, label: string): Promise<MarketIndicator[]> => {
    const points = await eurostat(ctx, unemploymentUrl(geo))
    const last = points[points.length - 1]
    if (!last || monthsOld(last.date, ctx.now) > MAX_MONTHS) throw new Error(`${key}: sin datos recientes`)
    const yearAgo = points.find((p) => p.date === `${Number(last.date.slice(0, 4)) - 1}${last.date.slice(4)}`)
    return [{ key, label, group: 'economy', value: last.value, unit: '%', asOf: last.date, changePct: yearAgo ? round(last.value - yearAgo.value, 1) : null, ...(yearAgo ? { changeDays: 365 } : {}), source: 'Eurostat' }]
  }
  const gdp = async (geo: string, key: string, label: string): Promise<MarketIndicator[]> => {
    const points = await eurostat(ctx, gdpUrl(geo))
    const last = points[points.length - 1]
    const prev = points[points.length - 2]
    if (!last || monthsOld(last.date, ctx.now) > MAX_QUARTERS * 3) throw new Error(`${key}: sin datos recientes`)
    return [{ key, label, group: 'economy', value: last.value, unit: '%', asOf: last.date, changePct: prev ? round(last.value - prev.value, 1) : null, source: 'Eurostat' }]
  }
  const indicators = await settle([
    unemployment('ES', 'es-unemp', 'Paro en España'),
    unemployment('EA21', 'ea-unemp', 'Paro en la eurozona'),
    gdp('ES', 'es-gdp', 'Crecimiento de España (PIB, trimestre)'),
    gdp('EA21', 'ea-gdp', 'Crecimiento de la eurozona (PIB, trimestre)'),
  ])
  return { source: source('Eurostat · paro y PIB', unemploymentUrl('EA21'), 'official', ctx.now), indicators, headlines: [] }
}

export const ecbStress: Source = async (ctx) => {
  const series = async (url: string) => {
    const points = parseEcbSeries(await fetchJSON<EcbSdmxJson>(ctx, url))
    const last = points[points.length - 1]
    if (!last) throw new Error('sin observaciones')
    return { last, base: baseFor(points, 28) }
  }
  const indicators = await settle([
    series(EURUSD_URL).then(({ last, base }) => [{ key: 'eurusd', label: 'Dólares por euro', group: 'economy' as const, value: round(last.value, 4), unit: 'USD' as const, asOf: last.date, changePct: base ? pctChange(last.value, base.value) : null, ...(base ? { changeDays: daysBetween(base.date, last.date) } : {}), source: 'BCE' }]),
    series(CISS_URL).then(({ last, base }) => [{ key: 'ea-ciss', label: 'Tensión financiera en la eurozona (de 0 a 100)', group: 'economy' as const, value: round(last.value * 100, 1), unit: 'pts' as const, asOf: last.date, changePct: base ? pctChange(last.value, base.value) : null, ...(base ? { changeDays: daysBetween(base.date, last.date) } : {}), source: 'BCE' }]),
  ])
  return { source: source('BCE · Data Portal (divisa y tensión)', CISS_URL, 'official', ctx.now), indicators, headlines: [] }
}

/** CAPE y tendencia de la bolsa de EE. UU., con su lugar en los últimos 50 años. */
export const shillerValuation: Source = async (ctx) => {
  const [head, ...lines] = (await fetchText(ctx, CAPE_URL)).trim().split(/\r?\n/).map((l) => l.split(','))
  const col = (name: string) => {
    const i = head.indexOf(name)
    if (i < 0) throw new Error(`falta la columna ${name}`)
    return i
  }
  const [d, p, c] = [col('Date'), col('SP500'), col('PE10')]
  const rows = lines.map((l) => ({ month: (l[d] ?? '').slice(0, 7), price: Number(l[p]), cape: Number(l[c]) })).filter((r) => /^\d{4}-\d{2}$/.test(r.month) && r.price > 0)
  const last = rows[rows.length - 1]
  if (!last || monthsOld(last.month, ctx.now) > 2) throw new Error('serie sin datos recientes')
  const indicators: MarketIndicator[] = []
  const base = { group: 'economy' as const, asOf: last.month, changePct: null, source: 'Shiller' }
  const capes = rows.slice(-600).map((r) => r.cape).filter((x) => x > 0)
  if (last.cape > 0 && capes.length >= 240) {
    indicators.push({ ...base, key: 'us-cape', label: 'Precio de la bolsa de EE. UU. (veces sus beneficios, CAPE)', value: round(last.cape, 1), unit: 'pts' })
    indicators.push({ ...base, key: 'us-cape-pctl', label: 'Meses de los últimos 50 años en que esa bolsa estuvo igual o más barata', value: Math.round((capes.filter((x) => x <= last.cape).length / capes.length) * 100), unit: '%' })
  }
  if (rows.length >= 12) {
    const year = rows.slice(-12)
    indicators.push({ ...base, key: 'us-drawdown', label: 'Bolsa de EE. UU. frente a su máximo de 12 meses', value: round((last.price / Math.max(...year.map((r) => r.price)) - 1) * 100, 1), unit: '%' })
  }
  if (indicators.length === 0) throw new Error('sin CAPE')
  return { source: source('Shiller · bolsa de EE. UU.', CAPE_URL, 'data', ctx.now), indicators, headlines: [] }
}
