/**
 * Qué pasó en épocas parecidas (EE. UU., desde 1926) y si acertó la regla de los bonos cortos (eurozona, desde 1997).
 * De aquí salen las cifras fijas de `lib/market/season-history.ts`. Uso: `pnpm exec tsx scripts/backtest/history.ts`.
 *
 * Cada mes se clasifica con lo que se veía entonces (12 meses atrás) y se mira la rentabilidad REAL (descontada la
 * inflación, con dividendos) de la bolsa al año siguiente y en los 10 siguientes. Los periodos se solapan mucho: son
 * unas pocas épocas distintas, no cientos de pruebas independientes.
 */
import { bondReturn, euro, usa, type Month } from './season'

type Era = 'inflation-up' | 'inflation' | 'easing' | 'calm' | 'scare'
const RATE = 0.5

export function eraOf(m: Month[], i: number): Era | null {
  if (i < 12 || m[i].inflationPct === null) return null
  const high = Math.max(...m.slice(i - 11, i + 1).map((x) => x.price))
  if (m[i].price <= high * 0.8) return 'scare'
  const d = m[i].longRate - m[i - 12].longRate
  if (m[i].inflationPct! >= 2.5) return d >= RATE ? 'inflation-up' : 'inflation'
  return d <= -RATE ? 'easing' : 'calm'
}

const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]

async function main() {
  const [us, ea] = await Promise.all([usa(), euro()])
  // Índice real con dividendos: la inflación mensual sale de los propios precios.
  const real = [1]
  for (let i = 1; i < us.length; i++) real.push((real[i - 1] * (us[i].price / us[i - 1].price + us[i - 1].dividendYield / 12)) / (us[i].cpi! / us[i - 1].cpi!))
  const from = us.findIndex((x) => x.date === '1926-01')
  const show = (name: string, idx: number[]) => {
    const y1 = idx.filter((i) => i + 12 < us.length).map((i) => (real[i + 12] / real[i] - 1) * 100)
    const y10 = idx.filter((i) => i + 120 < us.length).map((i) => ((real[i + 120] / real[i]) ** 0.1 - 1) * 100)
    let spells = 0
    idx.forEach((i, k) => { if (k === 0 || i - idx[k - 1] > 6) spells++ })
    console.log(`${name.padEnd(14)} meses ${idx.length} en ${spells} rachas · 1 año: sube ${((y1.filter((x) => x > 0).length / y1.length) * 100).toFixed(0)} %, mediana ${q(y1, 0.5).toFixed(1)}, peor ${q(y1, 0).toFixed(1)} · 10 años: mediana ${q(y10, 0.5).toFixed(1)} anual, peor ${q(y10, 0).toFixed(1)}, pierde ${((y10.filter((x) => x < 0).length / y10.length) * 100).toFixed(0)} %`)
  }
  const all = us.map((_, i) => i).filter((i) => i >= from)
  show('todos', all)
  for (const e of ['inflation-up', 'inflation', 'easing', 'calm', 'scare'] as Era[]) show(e, all.filter((i) => eraOf(us, i) === e))
  show('bolsa cara', all.filter((i) => {
    const c = us.slice(Math.max(0, i - 599), i + 1).flatMap((x) => (x.cape === null ? [] : [x.cape]))
    return us[i].cape !== null && c.filter((x) => x <= us[i].cape!).length / c.length >= 0.9
  }))

  // Bonos: con inflación ≥ 2,5 % y el tipo a corto subiendo en 3 meses, ¿fue mejor el corto plazo al año siguiente?
  const cut = (on: boolean) => {
    const out: number[] = []
    for (let i = 4; i + 12 < ea.length; i++) {
      const inf = ea[i - 1].inflationPct, s = ea[i].shortRate, b = ea[i - 3].shortRate
      if (inf === null || s === undefined || b === undefined || (inf >= 2.5 && s - b >= 0.2) !== on) continue
      let long = 1, short = 1
      for (let k = i + 1; k <= i + 12; k++) { long *= 1 + bondReturn(ea[k - 1].longRate, ea[k].longRate); short *= 1 + (ea[k - 1].shortRate ?? 0) / 1200 }
      out.push((short / long - 1) * 100)
    }
    console.log(`bonos cortos frente a largos, regla ${on ? 'ACTIVA' : 'apagada'}: ${out.length} meses, mejor el corto ${((out.filter((x) => x > 0).length / out.length) * 100).toFixed(0)} %, mediana ${q(out, 0.5).toFixed(1)} puntos`)
  }
  cut(true); cut(false)
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('backtest/history.ts')) void main()
