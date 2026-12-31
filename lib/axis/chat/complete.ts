/**
 * La respuesta, entera (31-12-2026). Con la IA real salían tres fallos: anunciar algo y no decirlo («te lo explico de
 * forma sencilla.»), un veredicto a secas («No la aceptes.») y dar por hecho si es chico o chica («sigas centrada en»).
 *
 * Si la pregunta es claramente de una ficha del día a día, la ficha completa lo que falta. Si no, un anuncio sin nada
 * detrás no vale y lo intenta el siguiente proveedor; un veredicto a secas sí, porque es una respuesta.
 */
import { isBareVerdict, isUnfinished, withoutPromise } from '../../unfinished'
import { moneyCardsFor } from '../guide/money-cards'

/** Solo lo que se puede cambiar sin tocar la frase de alrededor; el resto lo evita el prompt. */
const NEUTRAL: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!\p{L})centrad[oa]s? en(?!\p{L})/giu, 'con el foco en'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s|qu[eé]date|quedarte|vivir|vivir[aá]s|dormir|dormir[aá]s|ir|ir[aá]s|vas) )m[aá]s tranquil[oa](?!\p{L})/giu, 'con más calma'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s|qu[eé]date|quedarte) )tranquil[oa](?!\p{L})/giu, 'en calma'],
  [/(?<=(?<!\p{L})(?:estar|estar[aá]s|est[aá]s|est[eé]s) )preparad[oa] para (?=\p{L}+r(?!\p{L}))/giu, 'en condiciones de '],
]

export const neutralGender = (text: string): string => NEUTRAL.reduce((t, [re, to]) => t.replace(re, to), text)

/** El texto listo, o `null` si se quedó en promesa y no hay con qué completarlo. */
export function completeReply(text: string, message: string): string | null {
  const said = neutralGender(text)
  const promise = isUnfinished(said)
  if (!promise && !isBareVerdict(said)) return said
  const [card] = moneyCardsFor(message)
  if (!card) return promise ? null : said
  return [promise ? withoutPromise(said) : said.trim(), card.text].filter(Boolean).join('\n\n')
}
