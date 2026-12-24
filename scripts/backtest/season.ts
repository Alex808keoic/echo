/**
 * Prueba con el pasado de `seasonTilt`: ¿mover hasta 10 puntos el dinero nuevo según la época habría ido mejor que no
 * tocar nada? Uso: `pnpm exec tsx scripts/backtest/season.ts`. Descarga datos públicos; no usa IA ni datos de nadie.
 *
 * Un ahorrador aporta lo mismo cada mes durante 10 años y nunca vende. Se compara con aportar SIEMPRE la misma mezcla,
 * con la misma parte media en bolsa que acabó teniendo la regla: si no, solo mediríamos que llevar más bolsa renta más.
 * Las señales se conocen con un mes de retraso (dos en la inflación).
 *
 * Listón, fijado antes de ver ningún resultado. Para activarse tiene que cumplirse TODO, en EE. UU. y en la eurozona:
 *   1. gana en al menos el 60 % de los periodos de 10 años;
 *   2. la mejora mediana es de al menos un 0,5 % del dinero final;
 *   3. en EE. UU., gana también en más de la mitad en cada época por separado (antes y después de 1990).
 */
import { seasonTilt } from './tilt'

export interface Month { date: string; price: number; dividendYield: number; longRate: number; inflationPct: number | null; cape: number | null; cpi?: number; shortRate?: number }
export interface WindowResult { start: string; diffPct: number; avgEquity: number }
export interface Summary { windows: number; winPct: number; medianPct: number; worstPct: number; bestPct: number }

/** Rentabilidad de un mes de un bono a 10 años a la par, con el cambio de tipo. */
export function bondReturn(y0: number, y1: number): number {
  const c = y0 / 100, y = y1 / 100, n = 10 - 1 / 12
  const price = Math.abs(y) < 1e-9 ? 1 + c * n : (c / y) * (1 - (1 + y) ** -n) + (1 + y) ** -n
  return price + c / 12 - 1
}

export function tilts(m: Month[]): number[] {
  return m.map((_, i) => {
    const s = i - 1
    if (s < 12) return 0
    const avg = m.slice(s - 9, s + 1).reduce((t, x) => t + x.price, 0) / 10
    const capes = m.slice(Math.max(0, s - 599), s + 1).flatMap((x) => (x.cape === null ? [] : [x.cape]))
    const cape = m[s].cape
    return seasonTilt({
      trendPct: (m[s].price / avg - 1) * 100,
      capePercentile: cape === null || capes.length < 240 ? null : (capes.filter((x) => x <= cape).length / capes.length) * 100,
      inflationPct: m[s - 1].inflationPct,
      longRateChange12m: m[s].longRate - m[s - 12].longRate,
    })
  })
}

export function run(m: Month[], tilt: number[], base = 70, months = 120): WindowResult[] {
  const eq = m.map((x, i) => (i === 0 ? 0 : x.price / m[i - 1].price - 1 + m[i - 1].dividendYield / 12))
  const bo = m.map((x, i) => (i === 0 ? 0 : bondReturn(m[i - 1].longRate, x.longRate)))
  const out: WindowResult[] = []
  for (let a = 13; a + months < m.length; a++) {
    // Con aportaciones iguales y sin vender, lo aportado cada mes crece por su cuenta: basta el factor hasta el final.
    let fe = 1, fb = 1, withTilt = 0, sumE = 0, sumB = 0, weights = 0
    for (let i = a + months - 1; i >= a; i--) {
      fe *= 1 + eq[i + 1]; fb *= 1 + bo[i + 1]
      const w = Math.max(0, Math.min(100, base + tilt[i])) / 100
      withTilt += w * fe + (1 - w) * fb; sumE += fe; sumB += fb; weights += w
    }
    const avg = weights / months
    out.push({ start: m[a].date, diffPct: (withTilt / (avg * sumE + (1 - avg) * sumB) - 1) * 100, avgEquity: avg * 100 })
  }
  return out
}

export function summarize(r: WindowResult[]): Summary {
  const d = r.map((x) => x.diffPct).sort((a, b) => a - b)
  return { windows: d.length, winPct: (d.filter((x) => x > 0).length / d.length) * 100, medianPct: d[Math.floor(d.length / 2)], worstPct: d[0], bestPct: d[d.length - 1] }
}

export const BAR = { winPct: 60, medianPct: 0.5 } as const
export const passes = (s: Summary) => s.winPct >= BAR.winPct && s.medianPct >= BAR.medianPct

async function csv(url: string): Promise<Array<Record<string, string>>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(40_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  const [head, ...rows] = (await res.text()).trim().split(/\r?\n/).map((l) => l.split(','))
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}

export async function usa(): Promise<Month[]> {
  const rows = await csv('https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv')
  let dy = 0
  return rows.map((r, i) => {
    const price = Number(r.SP500), div = Number(r.Dividend), cape = Number(r.PE10), cpi = Number(r['Consumer Price Index'])
    // Los dividendos se publican con retraso: en los últimos meses se mantiene el último conocido.
    if (div > 0) dy = div / price
    const before = i >= 12 ? Number(rows[i - 12]['Consumer Price Index']) : 0
    return { date: r.Date.slice(0, 7), price, dividendYield: dy, longRate: Number(r['Long Interest Rate']), inflationPct: before > 0 && cpi > 0 ? (cpi / before - 1) * 100 : null, cape: cape > 0 ? cape : null, cpi }
  })
}

export async function euro(): Promise<Month[]> {
  const E = 'https://data-api.ecb.europa.eu/service/data'
  const load = async (path: string) => new Map((await csv(`${E}/${path}?format=csvdata`)).map((r) => [r.TIME_PERIOD, Number(r.OBS_VALUE)]))
  const [stoxx, bund, hicp, eur3m] = await Promise.all([load('FM/M.U2.EUR.DS.EI.DJES50I.HSTA'), load('IRS/M.DE.L.L40.CI.0000.EUR.N.Z'), load('ICP/M.U2.N.000000.4.ANR'), load('FM/M.U2.EUR.RT.MM.EURIBOR3MD_.HSTA')])
  // Sin serie gratuita de dividendos ni de CAPE europeo: 3 % de dividendo fijo y la señal de precio no participa.
  return [...stoxx].filter(([d]) => bund.has(d)).map(([date, price]) => ({ date, price, dividendYield: 0.03, longRate: bund.get(date)!, inflationPct: hicp.get(date) ?? null, cape: null, shortRate: eur3m.get(date) }))
}

async function main() {
  const [us, ea] = await Promise.all([usa(), euro()])
  const fmt = (n: string, s: Summary) => console.log(`${n.padEnd(30)} periodos ${String(s.windows).padStart(5)} · gana ${s.winPct.toFixed(0)} % · mediana ${s.medianPct.toFixed(2)} % · peor ${s.worstPct.toFixed(2)} % · mejor ${s.bestPct.toFixed(2)} %`)
  const modern = us.filter((x) => x.date >= '1926-01')
  const rUs = run(us, tilts(us)).filter((r) => r.start >= '1926-01')
  const rEa = run(ea, tilts(ea))
  const all = summarize(rUs), old = summarize(rUs.filter((r) => r.start < '1990-01')), recent = summarize(rUs.filter((r) => r.start >= '1990-01')), eu = summarize(rEa)
  fmt('EE. UU. 1926–', all); fmt('  empezando antes de 1990', old); fmt('  empezando desde 1990', recent); fmt('Eurozona', eu)
  const t = tilts(us)
  console.log('Meses en EE. UU. con cada ajuste:', [-10, -5, 0, 5, 10].map((v) => `${v}: ${us.filter((x, i) => x.date >= '1926-01' && t[i] === v).length}`).join(' · '), `de ${modern.length}`)
  for (const d of ['2000-03', '2008-01', '2008-10', '2009-03', '2020-02', '2020-04', '2021-12', '2022-10']) console.log(d, 'ajuste', t[us.findIndex((x) => x.date === d)])
  console.log('Hoy', us.at(-1)!.date, 'ajuste', t.at(-1))
  const ok = passes(all) && passes(eu) && old.winPct > 50 && recent.winPct > 50
  console.log(ok ? 'PASA el listón' : 'NO pasa el listón: la época no mueve la parte en bolsa')
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('backtest/season.ts')) void main()
