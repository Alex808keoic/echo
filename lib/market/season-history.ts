/**
 * Lo que pasó en épocas parecidas: bolsa de EE. UU. de enero de 1926 a diciembre de 2026, con dividendos y descontando
 * la inflación. Sale de `scripts/backtest/history.ts` (24-12-2026); no se edita a mano.
 *
 * Son pocas épocas distintas (`spells`), que se solapan, de un solo país al que le fue bien: orientan, no predicen.
 * La recesión no tiene cifras: la serie no trae paro ni PIB.
 */
import type { SeasonId } from './season'

export interface SeasonPast {
  /** Rachas distintas encontradas. */
  spells: number | null
  text: string
}

const past = (spells: number, up: number, worst: number, lost: number): SeasonPast => ({
  spells,
  text: `En ${spells} épocas parecidas desde 1926, la bolsa de EE. UU. subió al año siguiente el ${up} % de las veces; la peor vez cayó un ${worst} %. A 10 años, perdió frente a la inflación el ${lost} % de las veces.`,
})

export const SEASON_HISTORY: Record<SeasonId, SeasonPast> = {
  'inflation-up': past(24, 62, 40, 24),
  inflation: past(27, 69, 41, 14),
  easing: past(14, 89, 20, 8),
  calm: past(21, 74, 36, 11),
  scare: past(14, 68, 58, 3),
  recession: { spells: null, text: 'En las recesiones la bolsa suele caer antes de que se note en la calle y recuperarse antes de que acaben: por eso salirse suele llegar tarde.' },
}

export const EXPENSIVE_HISTORY =
  'Cuando ha estado así de cara, lo típico en los 10 años siguientes fue ganar un 0,7 % al año por encima de la inflación, frente al 7,7 % habitual (12 rachas desde 1926).'
