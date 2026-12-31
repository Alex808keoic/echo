/**
 * Respuestas a medias (31-12-2026, vistas en la IA real): «No te preocupes, te lo explico de forma sencilla.» y nada
 * más, o «hay un par de cosas que yo miraría antes de decidir.» sin decir cuáles. Quien pregunta se queda igual.
 *
 * Solo mira cómo ACABA el texto: anunciar algo y decirlo después está bien. Ofrecerlo («si quieres, te lo explico»),
 * también. Ante la duda, no lo es: descartar una respuesta buena es peor.
 *
 * El mismo archivo en Mentax, AXIS, Finax y Axthletics: si cambia uno, se copia a los demás.
 */

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Anuncia una explicación que tendría que venir detrás. */
const ANNOUNCES = [
  /\b(?:te|os) (?:lo |la |los |las )?(?:explico|cuento|detallo|resumo|enseno|enumero)\b/,
  /\b(?:voy|vamos) a (?:explicar\w*|contar\w*|detallar\w*|verlo|ver(?:lo|los|las)? (?:paso|por))/,
  /\b(?:vamos por partes|aqui (?:va|van|tienes)|son (?:los|las) siguientes|es lo siguiente|depende de (?:varias|varios|algunas|algunos|un par de|dos|tres) \w+)\b/,
]
/** «Hay varias opciones» al final de una respuesta larga es un resumen; en una corta, es que faltan las opciones. */
const COUNTS =
  /\b(?:hay|tengo|te doy|te dejo|miraria|tendria en cuenta) (?:un par de|un par|varias|varios|algunas|algunos|unas|unos|dos|tres|cuatro|cinco) (?:de )?(?:cosas?|puntos?|detalles?|claves?|motivos?|razones?|opciones|formas?|maneras?|pasos?|ideas?|trucos?|consejos?)\b/
/** Lo ofrece, no lo anuncia. */
const OFFERS = /\b(?:si quieres|si te apetece|si te ayuda|si te sirve|si me dices|si me cuentas|cuando quieras|cuando me|en cuanto|dime|pregunta\w*|manana|luego|otro dia)\b/
/** Lo que sigue a los dos puntos ya es lo anunciado. */
const SAYS_IT = /[:—–]\s*\S+\s+\S+\s+\S+/

const sentences = (text: string) => text.trim().split(/(?<=[.!?…])\s+|\n+/).filter((s) => /\p{L}/u.test(s))

/** El texto acaba anunciando algo que no llega a decir, o se corta en mitad de la frase. */
export function isUnfinished(text: string): boolean {
  const whole = text.trim()
  if (/(?:[:,;]|\s(?:y|o|que|de|porque|para|con|pero))$/i.test(whole)) return true
  const all = sentences(whole)
  const last = all.at(-1)
  if (!last || last.trim().endsWith('?') || SAYS_IT.test(last)) return false
  const said = plain(last)
  return (ANNOUNCES.some((re) => re.test(said)) || (all.length <= 3 && COUNTS.test(said))) && !OFFERS.test(said)
}

/** El texto sin la frase que se quedó en promesa. */
export function withoutPromise(text: string): string {
  const last = sentences(text).at(-1)
  return last === undefined ? '' : text.slice(0, text.lastIndexOf(last)).trim()
}

const GIVES_REASON = /\b(?:porque|ya que|asi|por eso|para que|si no|sino|pues|es una? \w+|significa|quiere decir|primero|luego|despues)\b|\d/

/** Un veredicto a secas («No la aceptes.»): vale como opinión, pero no dice por qué ni qué hacer. */
export function isBareVerdict(text: string): boolean {
  const whole = text.trim()
  return whole.length > 0 && whole.length <= 80 && !whole.endsWith('?') && !GIVES_REASON.test(plain(whole))
}
