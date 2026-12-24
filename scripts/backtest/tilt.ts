/**
 * Cuánto movería la época la parte en bolsa del dinero NUEVO, en puntos. Regla fija, escrita ANTES de ver la prueba
 * con el pasado (`scripts/backtest`, 2026-12-24) y sin retocar después: si no pasa el listón, no se activa.
 *
 * Tres señales conocidas, 5 puntos cada una, y como mucho 10 en total:
 * - tendencia: la bolsa por encima o por debajo de su media de 10 meses;
 * - precio: el CAPE (precio entre beneficios de 10 años) en su 10 % más caro o más barato de los últimos 50 años;
 * - tipos: con la inflación alta, el tipo a 10 años un punto por encima de hace un año.
 */
export const TILT_MAX_POINTS = 10
export const TILT_STEP_POINTS = 5

export interface TiltInputs {
  /** Bolsa frente a su media de 10 meses, en %. */
  trendPct: number | null
  /** Percentil del CAPE en los últimos 50 años, 0–100. */
  capePercentile: number | null
  inflationPct: number | null
  /** Cambio del tipo a 10 años en un año, en puntos. */
  longRateChange12m: number | null
}

export function seasonTilt(i: TiltInputs): number {
  let score = 0
  if (i.trendPct !== null) score += i.trendPct > 0 ? 1 : i.trendPct < 0 ? -1 : 0
  if (i.capePercentile !== null) score += i.capePercentile >= 90 ? -1 : i.capePercentile <= 10 ? 1 : 0
  if (i.inflationPct !== null && i.longRateChange12m !== null && i.inflationPct >= 3 && i.longRateChange12m >= 1) score -= 1
  return Math.max(-TILT_MAX_POINTS, Math.min(TILT_MAX_POINTS, score * TILT_STEP_POINTS))
}
