/**
 * Participaciones e ISIN de una inversión (2026-12-24). Puro. No hay una fuente gratuita que permita consultar los
 * precios de forma automática, así que el precio lo escribes tú: valor = participaciones × precio.
 */

/** Decimales que dan las plataformas a las participaciones y a los precios. */
const MAX_DECIMALS = 6
export const MAX_UNITS = 1_000_000_000
/** Más de mil millones de euros es un error al escribir. */
const MAX_VALUE_CENTS = 100_000_000_000

/**
 * «12,345678» o «1.250,5» → número; `null` si no es un número con hasta 6 decimales. «1.250» a secas también es `null`:
 * puede ser mil doscientos cincuenta o 1,25, y es mejor preguntar que equivocarse por mil.
 */
export function parseDecimal(text: string, allowZero = false): number | null {
  const s = text.replace(/[\s€]/g, '')
  if (/^\d{1,3}\.\d{3}$/.test(s)) return null
  // Con coma decimal, los puntos son de miles; sin coma, un punto es el decimal (como lo enseñan muchas plataformas).
  const plain = s.includes(',') ? (/^\d{1,3}(?:\.\d{3})+,\d+$|^\d+,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : '') : s
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${MAX_DECIMALS}})?$`).test(plain)) return null
  const n = Number(plain)
  return Number.isFinite(n) && (n > 0 || allowZero) && n <= MAX_UNITS ? n : null
}

/** Para enseñarlo o rellenar un campo: coma decimal y sin ceros de más. */
export const decimalText = (n: number): string => String(Number(n.toFixed(MAX_DECIMALS))).replace('.', ',')

export const isUnits = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_UNITS

/** Valor en céntimos de tus participaciones a ese precio (en euros). */
export function valueOfUnits(units: number, price: number): number | null {
  const cents = Math.round(units * price * 100)
  return cents <= MAX_VALUE_CENTS ? cents : null
}
/** Precio de una participación según el último valor apuntado. */
export const priceOf = (valueCents: number, units: number): number => valueCents / 100 / units

export const cleanIsin = (text: string): string => text.replace(/[\s-]/g, '').toUpperCase()

/** ISIN bien escrito: dos letras, nueve letras o números y su dígito de control (un error al copiarlo casi siempre lo rompe). */
export function isIsin(text: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(text)) return false
  const digits = [...text].map((c) => (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
  let sum = 0
  ;[...digits].reverse().forEach((c, i) => {
    const n = Number(c) * (i % 2 === 1 ? 2 : 1)
    sum += n > 9 ? n - 9 : n
  })
  return sum % 10 === 0
}
