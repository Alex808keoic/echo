/**
 * Elegir el producto exacto COMPARANDO, con tus datos (2026-12-23). Antes, el fondo mundial y el de bonos eran siempre
 * los mismos. Ahora se descartan los que no puedes comprar o no quieres y, entre los demás, gana el de menor
 * «coste a comparar» al año:
 *
 *   coste real       comisión del fondo + comisiones de compra, con lo que TÚ aportas (`costOf`)
 *   + pegas          sin traspaso, dos fondos en vez de uno, menos repartido (`PENALTY`, criterio de Finax y así se dice)
 *   − ya lo tienes   no compensa abrir otro casi igual por unas centésimas
 *
 * Nunca entra la rentabilidad pasada ni una previsión. Las condiciones de las plataformas salen de comparadores
 * (sus webs oficiales no se pudieron leer), con fecha en `PLATFORMS_CHECKED`, y la pantalla pide comprobarlas.
 * No importa `picks.ts` en ejecución: es él quien usa esto con sus productos.
 */
import { formatWholeCurrency } from '../../format'
import type { InvestPlatform, WorldScope } from '../profile/types'
import type { Product } from './picks'
import type { SavingsRates } from './savings-rates'

export const PLATFORMS_CHECKED = '2026-12-23'
const PLATFORMS_STALE_DAYS = 90

/** Lo que Finax sabe de ti para elegir; sale de tu perfil, tu plan y tus inversiones (`plan/choice.ts`). */
export interface ChoiceContext {
  platform?: InvestPlatform
  worldScope?: WorldScope
  ethical?: boolean
  minor: boolean
  /** Solo menores: a nombre de quién estará la cuenta. */
  account?: 'own' | 'parents'
  /** Meses hasta cumplir 18, si se sabe. */
  monthsToAdult: number
  /** Lo que tu plan pone en cada parte, al mes y de una vez. */
  equity: Amounts
  bonds: Amounts
  /** Tus inversiones, por su nombre. */
  held: ReadonlyArray<{ name: string; valueCents: number }>
  asOf: string
  /** Tipos al alza con inflación alta: los bonos nuevos, de corto plazo. */
  risingRates?: boolean
  /** Tipos de hoy, para las cuentas de ahorro (`savings-rates.ts`). */
  rates?: SavingsRates
}

export interface Amounts {
  monthlyCents: number
  lumpCents: number
}

interface Platform {
  label: string
  funds: boolean
  etfs: boolean
  /** Lo que cuesta cada compra de un ETF, en céntimos. */
  etfOrder: (cents: number) => number
  /** Mínimo práctico de cada compra de ETF: por debajo, se juntan varios meses. */
  minOrderCents: number
  text: string
}

const PLATFORMS: Record<Exclude<InvestPlatform, 'undecided'>, Platform> = {
  myinvestor: {
    label: 'MyInvestor',
    funds: true,
    etfs: true,
    etfOrder: (c) => Math.min(2_500, Math.max(100, Math.round(c * 0.0012))),
    minOrderCents: 5_000,
    text: 'los fondos indexados, desde 1 € y sin comisión de compra, custodia ni traspaso; cada compra de un ETF cuesta un 0,12 %, con un mínimo de 1 €',
  },
  'trade-republic': {
    label: 'Trade Republic',
    funds: true,
    etfs: true,
    etfOrder: () => 0,
    minOrderCents: 100,
    text: 'sin comisión de compra si programas una aportación periódica (1 € por compra suelta) y sin custodia',
  },
  bank: {
    label: 'Tu banco',
    funds: true,
    etfs: false,
    etfOrder: () => 0,
    minOrderCents: 5_000,
    text: '',
  },
  broker: {
    label: 'Tu bróker',
    funds: false,
    etfs: true,
    etfOrder: () => 100,
    minOrderCents: 5_000,
    text: '',
  },
}

/** Pegas que no son una comisión, en puntos de coste al año. Son criterio de Finax, no un dato. */
export const PENALTY = { noTransfer: 0.05, twoFunds: 0.02, heldBonus: 0.1 } as const

export interface Candidate {
  product: Product
  /** Qué lleva, en una frase. */
  about: string
  /** Países emergentes dentro. Ausente en la renta fija. */
  scope?: 'whole' | 'developed'
  ethical?: true
  /** Segundo fondo que lo completa, con su peso. */
  companion?: { product: Product; pct: number }
  /** Peor repartido o distinto de lo que pide el plan: puntos y el motivo. */
  drawback?: { points: number; text: string }
  /** Trade Republic devuelve su comisión en la cuenta infantil hasta los 18. */
  childRefund?: true
}

export interface Cost {
  years: number
  totalCents: number
  /** Coste medio al año, en % de lo invertido. */
  pct: number
}

export interface PickFit {
  /** Por qué este, con tus datos. */
  reasons: string[]
  where: string
  /** El elegido y los demás comparados, del mejor al peor. */
  compared: Array<{ product: Product; companion?: Product; cost: Cost; note?: string }>
  years: number
  /** Con qué importes se ha calculado. */
  basis: string
  /** Lo que falta por responder y podría cambiar la elección. */
  missing: string[]
  stale: boolean
}

export interface Choice {
  main: Candidate
  others: Candidate[]
  fit: PickFit
}

const isFund = (p: Product) => p.kind === 'Fondo'
const REFERENCE: Amounts = { monthlyCents: 10_000, lumpCents: 0 }
const amountsOf = (a: Amounts): Amounts => (a.monthlyCents > 0 || a.lumpCents > 0 ? a : REFERENCE)
const feeOf = (c: Candidate) => {
  const own = c.product.feePct ?? 0
  return c.companion ? (own * (100 - c.companion.pct) + (c.companion.product.feePct ?? 0) * c.companion.pct) / 100 : own
}
const refunded = (c: Candidate, platform: InvestPlatform, ctx: ChoiceContext) => c.childRefund === true && platform === 'trade-republic' && ctx.minor && ctx.account === 'own'

/** Lo que costaría en `years` años con tus aportaciones, sin contar lo que crezcan. */
export function costOf(c: Candidate, platform: Exclude<InvestPlatform, 'undecided'>, ctx: ChoiceContext, amounts: Amounts, years: number): Cost {
  const { monthlyCents, lumpCents } = amountsOf(amounts)
  const p = PLATFORMS[platform]
  const freeMonths = refunded(c, platform, ctx) ? ctx.monthsToAdult : 0
  let fees = 0
  let balanceYears = 0
  for (let m = 1; m <= years * 12; m += 1) {
    const balance = lumpCents + monthlyCents * m
    balanceYears += balance / 12
    if (m > freeMonths) fees += (balance * feeOf(c)) / 100 / 12
  }
  let orders = 0
  if (!isFund(c.product)) {
    if (monthlyCents > 0) {
      const size = Math.max(monthlyCents, p.minOrderCents)
      orders += p.etfOrder(size) * ((monthlyCents * years * 12) / size)
    }
    if (lumpCents > 0) orders += p.etfOrder(lumpCents)
  }
  return { years, totalCents: Math.round(fees + orders), pct: balanceYears > 0 ? ((fees + orders) / balanceYears) * 100 : feeOf(c) }
}

const lowerFirst = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const euros = (cents: number) => (cents < 100 ? 'menos de 1 €' : `unos ${formatWholeCurrency(cents / 100)}`)
const CONCENTRATED = /s&p|sp500|nasdaq|ee\.? ?uu|eeuu|estados unidos|\busa\b|tecnolog|technology|semiconduct|inteligencia artificial/

function whereText(answered: InvestPlatform | undefined, used: Exclude<InvestPlatform, 'undecided'>, ctx: ChoiceContext, main: Candidate): string {
  const p = PLATFORMS[used]
  const check = 'Son condiciones de comparadores: míralas en su web.'
  if (used === 'bank') return 'En tu banco, busca el fondo por su ISIN y pregunta si cobra custodia: muchos bancos no lo tienen o cobran por guardarlo. Si es así, MyInvestor lo ofrece sin esa comisión.'
  if (used === 'broker') return 'En tu bróker, búscalo por su ISIN. He supuesto 1 € por compra: si cobra más, junta más meses antes de comprar.'
  const minor =
    !ctx.minor || ctx.account === 'parents'
      ? ''
      : used === 'myinvestor'
        ? ' Tiene cuenta para menores, que abre tu padre, madre o tutor.'
        : ' Su cuenta infantil la abre tu padre, madre o tutor, que tiene que ser cliente; comprueba que ahí te deja comprar este.'
  if (answered !== used) {
    const lead = answered === undefined || answered === 'undecided' ? `Lo compraría en ${p.label}` : `No me consta que puedas comprarlo donde dijiste: miraría ${p.label}`
    return `${lead}: ${p.text}.${minor} ${check}`
  }
  return `En ${p.label}${isFund(main.product) ? '' : ', con una aportación periódica si la ofrece'}: ${p.text}.${minor} ${check}`
}

/**
 * El mejor de `candidates` para ti y los demás en orden. `only` limita a fondos o a ETF (la guía, tipo por tipo).
 * Si donde compras no hay ninguno que sirva, se mira en MyInvestor y se dice.
 */
export function choose(candidates: readonly Candidate[], ctx: ChoiceContext, part: 'equity' | 'bonds', years: number, namesOf: (p: Product) => string[], only?: 'fund' | 'etf'): Choice {
  const kindOk = (c: Candidate) => only === undefined || isFund(c.product) === (only === 'fund')
  const pool = candidates.filter(kindOk)
  const wanted = (c: Candidate) =>
    c.scope === undefined || ((ctx.ethical === true) === (c.ethical === true) && (ctx.worldScope === undefined || ctx.worldScope === 'any' || c.scope === ctx.worldScope))
  const sold = (c: Candidate, id: Exclude<InvestPlatform, 'undecided'>) => (isFund(c.product) ? PLATFORMS[id].funds : PLATFORMS[id].etfs) && !(c.companion && id === 'trade-republic')
  const answered = ctx.platform
  let platform: Exclude<InvestPlatform, 'undecided'> = answered === undefined || answered === 'undecided' ? 'myinvestor' : answered
  let valid = pool.filter((c) => wanted(c) && sold(c, platform))
  if (valid.length === 0) {
    platform = 'myinvestor'
    valid = pool.filter((c) => wanted(c) && sold(c, platform))
  }
  // En un solo tipo de la guía puede no haber ninguno como lo quieres (un fondo con criterios éticos): el mejor de los que hay.
  const unmet = valid.length === 0
  if (unmet) valid = pool.filter((c) => !c.companion)

  const names = ctx.held.map((h) => fold(h.name))
  const holds = (c: Candidate) => namesOf(c.product).some((n) => names.some((h) => h.includes(fold(n))))
  const amounts = ctx[part]
  const score = (c: Candidate) =>
    costOf(c, platform, ctx, amounts, years).pct + (isFund(c.product) ? 0 : PENALTY.noTransfer) + (c.companion ? PENALTY.twoFunds : 0) + (c.drawback?.points ?? 0) - (holds(c) ? PENALTY.heldBonus : 0)
  const byScore = (a: Candidate, b: Candidate) => score(a) - score(b)
  const ranked = [...valid].sort(byScore)
  const main = ranked[0]
  const distinct = (list: Candidate[]) => list.filter((c, i) => c.product !== main.product && list.findIndex((x) => x.product === c.product) === i)
  const rivals = distinct(ranked)
  // Siempre dos alternativas: si faltan, las mejores de las descartadas (la pantalla dice en qué se diferencian).
  const others = distinct([...rivals, ...pool.filter((c) => !valid.includes(c) && !c.companion).sort(byScore), ...candidates.filter((c) => !c.companion).sort(byScore)]).slice(0, 2)

  const { monthlyCents, lumpCents } = amountsOf(amounts)
  const own = amounts.monthlyCents > 0 || amounts.lumpCents > 0
  const basis = own
    ? `Con lo que pone tu plan aquí (${[monthlyCents > 0 ? `${formatWholeCurrency(monthlyCents / 100)} al mes` : '', lumpCents > 0 ? `${formatWholeCurrency(lumpCents / 100)} de una vez` : ''].filter(Boolean).join(' y ')}), sin contar lo que crezca.`
    : 'Con 100 € al mes de ejemplo, porque tu plan aún no pone dinero aquí.'

  const reasons: string[] = []
  const cost = costOf(main, platform, ctx, amounts, years)
  const next = rivals[0] && costOf(rivals[0], platform, ctx, amounts, years)
  reasons.push(`Te costaría ${euros(cost.totalCents)} en ${years} años entre comisiones y compras${next ? `; el siguiente que comparé, ${euros(next.totalCents)}${next.totalCents < cost.totalCents && rivals[0].drawback ? `, pero no lo elijo por esto: ${lowerFirst(rivals[0].drawback.text).replace(/\.$/, '')}` : ''}` : ''}.`)
  if (holds(main)) reasons.push('Ya lo tienes: sigue con el mismo, así no abres otro casi igual.')
  else {
    const other = candidates.find((c) => c !== main && holds(c))
    if (other)
      reasons.push(
        isFund(other.product) && isFund(main.product)
          ? `Ya tienes ${other.product.name}, que hace algo parecido: puedes dejarlo o traspasarlo a este sin pagar impuestos.`
          : `Ya tienes ${other.product.name}, que hace algo parecido: no hace falta venderlo (pagarías impuestos si ganas); lo nuevo, aquí.`,
      )
  }
  if (unmet && main.scope !== undefined) reasons.push('Dentro de este tipo no tengo ninguno comprobado que cumpla lo que pediste en «Tu perfil»: este es el que más se acerca.')
  else if (main.scope !== undefined) {
    if (ctx.worldScope === 'whole') reasons.push(main.companion ? `Pediste también países emergentes: por eso va con un ${main.companion.pct} % en el segundo fondo, más o menos lo que pesan en la bolsa mundial.` : 'Pediste también países emergentes, y este ya los lleva.')
    if (ctx.worldScope === 'developed') reasons.push('Pediste solo países desarrollados: no lleva emergentes.')
    if (ctx.ethical === true) reasons.push('Deja fuera sectores como armas o tabaco, como pediste. A cambio, cuesta más que uno normal.')
  }
  if (isFund(main.product)) reasons.push('Es un fondo: si algún día sale uno mejor, te cambias sin pagar impuestos.')
  else if (rivals.some((c) => isFund(c.product))) reasons.push('Es un ETF: para cambiarlo por otro habría que vender y pagar impuestos por lo ganado, y aun contando eso sale mejor.')
  else reasons.push('Es un ETF: para cambiarlo por otro habría que vender y pagar impuestos por lo ganado.')
  if (refunded(main, platform, ctx)) reasons.push('En la cuenta infantil a tu nombre te devuelven su comisión hasta los 18: ya está descontada.')
  if (part === 'bonds' && ctx.risingRates) reasons.push('Lo elijo de corto plazo por lo que pasa ahora: el BCE está subiendo tipos con la inflación alta, y si siguen subiendo los bonos largos pierden más.')
  if (part === 'equity') {
    const total = ctx.held.reduce((t, h) => t + Math.max(0, h.valueCents), 0)
    const usa = ctx.held.filter((h) => CONCENTRATED.test(fold(h.name))).reduce((t, h) => t + Math.max(0, h.valueCents), 0)
    if (total > 0 && usa / total >= 0.1) reasons.push(`El ${Math.round((usa / total) * 100)} % de lo que ya tienes va a EE. UU. o a tecnología, que además pesan mucho en un fondo mundial: no pondría más ahí.`)
  }

  const missing = [
    ...(answered === undefined || answered === 'undecided' ? ['dónde vas a comprar'] : []),
    ...(part === 'equity' && ctx.worldScope === undefined ? ['si quieres países emergentes'] : []),
    ...(part === 'equity' && ctx.ethical === undefined ? ['si quieres evitar algún sector'] : []),
    ...(ctx.minor && ctx.account === undefined ? ['a nombre de quién estará la cuenta'] : []),
  ]
  const days = Math.floor((Date.parse(ctx.asOf) - Date.parse(PLATFORMS_CHECKED)) / 86_400_000)
  const row = (c: Candidate) => ({ product: c.product, ...(c.companion ? { companion: c.companion.product } : {}), cost: costOf(c, platform, ctx, amounts, years), ...(c.drawback ? { note: c.drawback.text } : {}) })
  return {
    main,
    others,
    fit: { reasons, where: whereText(answered, platform, ctx, main), compared: [row(main), ...rivals.slice(0, 3).map(row)], years, basis, missing, stale: days > PLATFORMS_STALE_DAYS },
  }
}
