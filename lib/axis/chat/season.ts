/** La época para el chat (2026-12-24): la calcula Finax con reglas fijas; el modelo solo la explica. Puro. */
import { seasonOfContext, type Season } from '../../market/season'
import { extractFigures, type AllowedFigure } from '../core/figures'
import type { MarketContext } from '../types'

/** Pregunta por la situación general, no por un producto ni por sus cuentas. */
export const SEASON_QUESTION =
  /(?<!\p{L})([eé]poca|momento (econ[oó]mico|del mercado)|situaci[oó]n (econ[oó]mica|mundial|del mercado)|c[oó]mo (va|est[aá]) (el mundo|la econom[ií]a|el mercado|la bolsa)|qu[eé] (est[aá] pasando|pasa) (en|con) (el mundo|la econom[ií]a|los mercados|el mercado|la bolsa)|bolsa .{0,20}\bcara)(?!\p{L})/iu

export function chatSeasonOf(market: MarketContext | null | undefined): Season | null {
  return market && market.freshness !== 'stale' ? seasonOfContext(market) : null
}

/** `generic`: a un suscriptor se le explica la época, sin decirle qué haría Finax. */
const texts = (s: Season, generic: boolean) => [s.summary, ...s.because, ...s.but, ...(generic ? [] : s.doing), s.avoid, s.past.text, ...(s.expensive ? [s.expensive] : [])]

export function seasonForPrompt(s: Season, generic = false) {
  return {
    nombre: s.title,
    resumen: s.summary,
    datos_que_lo_dicen: s.because,
    ...(s.but.length > 0 ? { datos_que_no_encajan: s.but } : {}),
    ...(generic ? {} : { que_cambia_en_finax: s.doing }),
    error_tipico: s.avoid,
    epocas_parecidas: s.past.text,
    ...(s.expensive ? { bolsa_cara: s.expensive } : {}),
    como_usarlo:
      'La época la decide Finax con reglas fijas: explícala, no la cambies. Si pregunta por una noticia o por la época, di en este orden qué pasa, cómo le afecta a él con lo que tiene (sus inversiones, su plan, sus deudas) y si tiene que hacer algo; casi siempre, nada. La parte en bolsa no cambia por la época: Finax lo probó con datos desde 1926 y no mejoraba. Lo pasado orienta, no predice.',
  }
}

/** Versión corta para el modelo de reserva, que admite mucho menos texto. */
export function seasonForCompactPrompt(s: Season, generic = false) {
  const { nombre, datos_que_lo_dicen, que_cambia_en_finax } = { que_cambia_en_finax: undefined, ...seasonForPrompt(s, generic) }
  return { nombre, datos_que_lo_dicen, que_cambia_en_finax, como_usarlo: 'La decide Finax: explícala y di cómo le afecta a él. La parte en bolsa no cambia por la época.' }
}

export function seasonFigures(s: Season | null, generic = false): AllowedFigure[] {
  if (!s) return []
  const label = 'En qué época estamos'
  return texts(s, generic).flatMap((text) =>
    extractFigures(text).flatMap((f): AllowedFigure[] => {
      if (f.kind === 'bare') return f.bareValue === undefined ? [] : [{ key: `c:${f.bareValue}`, kind: 'count', value: f.bareValue, text: f.raw, label, source: 'decision-text' }]
      if (f.kind === 'percent' || f.kind === 'count') return [{ key: f.key, kind: f.kind, value: Number(f.key.slice(2)), text: f.raw.trim(), label, source: 'decision-text' }]
      return []
    }),
  )
}

export function seasonLocalReply(s: Season, generic = false): string {
  return [
    `Estamos en esta época: ${s.title.toLowerCase()}. ${s.summary}`,
    [...s.because, ...s.but].map((t) => `- ${t}`).join('\n'),
    ...(generic ? [] : [`Qué cambia en tu plan:\n${s.doing.map((t) => `- ${t}`).join('\n')}`]),
    `El error típico: ${s.avoid.charAt(0).toLowerCase()}${s.avoid.slice(1)}`,
    s.past.text,
    ...(s.expensive ? [s.expensive] : []),
  ].join('\n\n')
}

