/**
 * ¿Qué habría acertado más sobre los 10 años siguientes de la bolsa de EE. UU.: suponer siempre un 5 % real (lo que
 * hace el plan: 7 % menos un 2 % de inflación) o, si está cara, solo lo que dan sus beneficios (100 / CAPE)?
 * Regla escrita antes de ver el resultado; nunca sube del 5 %. Uso: `pnpm exec tsx scripts/backtest/expected.ts`.
 */
import { usa } from './season'

export const expectedReal = (cape: number) => Math.min(5, 100 / cape)

async function main() {
  const us = await usa()
  const real = [1]
  for (let i = 1; i < us.length; i++) real.push((real[i - 1] * (us[i].price / us[i - 1].price + us[i - 1].dividendYield / 12)) / (us[i].cpi! / us[i - 1].cpi!))
  const rows = us.flatMap((m, i) => (m.date >= '1926-01' && m.cape !== null && i + 120 < us.length ? [{ date: m.date, cape: m.cape, got: ((real[i + 120] / real[i]) ** 0.1 - 1) * 100 }] : []))
  const show = (name: string, r: typeof rows) => {
    const mean = (f: (x: (typeof rows)[number]) => number) => r.reduce((t, x) => t + f(x), 0) / r.length
    console.log(`${name.padEnd(22)} ${String(r.length).padStart(4)} meses · real ${mean((x) => x.got).toFixed(1)} · con la regla ${mean((x) => expectedReal(x.cape)).toFixed(1)} · error medio: fijo ${mean((x) => Math.abs(x.got - 5)).toFixed(2)}, regla ${mean((x) => Math.abs(x.got - expectedReal(x.cape))).toFixed(2)} · se pasó de optimista: fijo ${(mean((x) => Number(x.got < 5)) * 100).toFixed(0)} %, regla ${(mean((x) => Number(x.got < expectedReal(x.cape))) * 100).toFixed(0)} %`)
  }
  show('todos', rows)
  show('CAPE > 20 (cambia)', rows.filter((x) => x.cape > 20))
  show('  antes de 1990', rows.filter((x) => x.cape > 20 && x.date < '1990'))
  show('  desde 1990', rows.filter((x) => x.cape > 20 && x.date >= '1990'))
  show('CAPE > 30', rows.filter((x) => x.cape > 30))
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('backtest/expected.ts')) void main()
