/**
 * Qué lleva dentro un fondo, por su nombre (2026-12-24): para avisar de que dos inversiones hacen casi lo mismo o de
 * que una ya va dentro de la otra. Solo índices amplios y conocidos; sectores, temas y estrategias se dejan fuera
 * (no se sabe cuánto coinciden) y un nombre que no se reconoce no dice nada. Puro.
 */
import { ALL_PRODUCTS } from './picks'

export type Exposure =
  | 'world-dev' | 'world-all' | 'us-500' | 'nasdaq' | 'europe' | 'euro-50' | 'ibex' | 'dax' | 'uk' | 'japan' | 'china' | 'india' | 'emerging'
  | 'bonds-global' | 'bonds-short' | 'bonds-gov' | 'bonds-gov-short' | 'bonds-corp' | 'bonds-high-yield' | 'bonds-inflation' | 'cash' | 'gold' | 'silver' | 'bitcoin'

export const EXPOSURE_LABEL: Readonly<Record<Exposure, string>> = {
  'world-dev': 'la bolsa de los países desarrollados',
  'world-all': 'la bolsa de todo el mundo',
  'us-500': 'las 500 mayores empresas de EE. UU.',
  nasdaq: 'las grandes tecnológicas de EE. UU.',
  europe: 'la bolsa europea',
  'euro-50': 'las 50 mayores empresas del euro',
  ibex: 'la bolsa española',
  dax: 'la bolsa alemana',
  uk: 'la bolsa británica',
  japan: 'la bolsa japonesa',
  china: 'la bolsa china',
  india: 'la bolsa india',
  emerging: 'la bolsa de países emergentes',
  'bonds-global': 'bonos de todo el mundo',
  'bonds-short': 'bonos de corto plazo',
  'bonds-gov': 'deuda de estados del euro',
  'bonds-gov-short': 'deuda de estados del euro a corto plazo',
  'bonds-corp': 'bonos de empresas en euros',
  'bonds-high-yield': 'bonos de empresas con peor calificación',
  'bonds-inflation': 'bonos ligados a la inflación',
  cash: 'deuda a muy corto plazo',
  gold: 'el oro',
  silver: 'la plata',
  bitcoin: 'bitcoin',
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** Un trozo del índice o una versión con filtro: no es «lo mismo» que el índice entero. */
const PARTIAL =
  /technolog|tecnolog|health|salud|energy|energia|financ|banc|bank|consum|industrial|utilit|communicat|material|semiconduct|quantum|artificial|robot|cyber|ciber|clean|hydrogen|hidrogeno|defen[cs]|aeros|ageing|real estate|nareit|inmobil|dividend|value|quality|momentum|volatil|factor|small ?cap|private equity|growth|\bsri\b|\besg\b|socially|sostenib|lifestrategy|leverag|apalanc|inverso|inverse|short daily/

const RULES: ReadonlyArray<[Exposure, RegExp]> = [
  ['bonds-inflation', /inflation.linked|ligad\w+ a la inflacion/],
  ['bonds-high-yield', /high yield|alto rendimiento/],
  ['bonds-corp', /corporate|bonos? de empresas/],
  ['bonds-gov-short', /government bond 1-3/],
  ['bonds-gov', /government bond|deuda publica del euro/],
  ['bonds-short', /short.term bond/],
  ['bonds-global', /global (?:aggregate )?bond|bonos? globales/],
  ['cash', /overnight|tresor(?:erie)?\b|monetario|money market/],
  ['world-all', /all.world|all country world|acwi|global all cap/],
  ['emerging', /emerging|emergentes/],
  ['nasdaq', /nasdaq|eqqq/],
  ['us-500', /s ?& ?p ?500|\bsp ?500|u\.?s\.? ?500|eeuu 500/],
  ['euro-50', /euro ?stoxx ?50|eurostoxx ?50/],
  ['europe', /stoxx europe 600|msci europe|europe 600/],
  ['ibex', /\bibex/],
  ['dax', /\bdax\b/],
  ['uk', /ftse 100\b/],
  ['japan', /japan|japon/],
  ['china', /\bchina\b/],
  ['india', /\bindia\b/],
  ['world-dev', /msci world|developed world|global stock|mundo desarrollado|ftse developed/],
  ['gold', /physical gold|\boro\b|\bgold\b/],
  ['silver', /physical silver|\bplata\b|\bsilver\b/],
  ['bitcoin', /\bbitcoin\b|\bbtc\b/],
]

const NAME_BY_ISIN = new Map(ALL_PRODUCTS.flatMap((p) => (p.isin ? [[p.isin, p.name] as const] : [])))

/** `null`: no se reconoce, o es un sector, un tema o una versión con filtro. Con ISIN del catálogo manda su nombre. */
export function exposureOf(name: string, isin?: string): Exposure | null {
  const text = fold((isin && NAME_BY_ISIN.get(isin)) || name)
  if (PARTIAL.test(text)) return null
  return RULES.find(([, re]) => re.test(text))?.[0] ?? null
}

/** Lo que ya va dentro de cada índice amplio. */
const INSIDE: Partial<Record<Exposure, readonly Exposure[]>> = {
  'world-all': ['world-dev', 'us-500', 'nasdaq', 'europe', 'euro-50', 'ibex', 'dax', 'uk', 'japan', 'china', 'india', 'emerging'],
  'world-dev': ['us-500', 'nasdaq', 'europe', 'euro-50', 'ibex', 'dax', 'uk', 'japan'],
  'us-500': ['nasdaq'],
  europe: ['euro-50', 'ibex', 'dax', 'uk'],
  'euro-50': ['ibex', 'dax'],
  emerging: ['china', 'india'],
  'bonds-global': ['bonds-short', 'bonds-gov', 'bonds-gov-short', 'bonds-corp'],
  'bonds-gov': ['bonds-gov-short'],
}

export type Relation = 'same' | 'first-contains' | 'second-contains'
export function relationOf(a: Exposure | null, b: Exposure | null): Relation | null {
  if (a === null || b === null) return null
  if (a === b) return 'same'
  if (INSIDE[a]?.includes(b)) return 'first-contains'
  if (INSIDE[b]?.includes(a)) return 'second-contains'
  return null
}

export interface Overlap {
  kind: 'same' | 'inside'
  /** El que ya lleva lo del otro (o el de más valor, si hacen lo mismo). */
  wide: string
  narrow: string
  text: string
}

/** Parejas de tus inversiones que se pisan, de más a menos dinero. */
export function findOverlaps(positions: ReadonlyArray<{ name: string; isin?: string; valueCents: number }>): Overlap[] {
  const own = positions.filter((p) => p.valueCents > 0).map((p) => ({ ...p, exposure: exposureOf(p.name, p.isin) })).sort((a, b) => b.valueCents - a.valueCents)
  const out: Overlap[] = []
  own.forEach((a, i) => {
    for (const b of own.slice(i + 1)) {
      const relation = relationOf(a.exposure, b.exposure)
      if (relation === null) continue
      if (relation === 'same') {
        // El mismo producto apuntado dos veces (dos compras) no es un solape.
        if (a.name === b.name || (a.isin !== undefined && a.isin === b.isin)) continue
        out.push({ kind: 'same', wide: a.name, narrow: b.name, text: `«${a.name}» y «${b.name}» llevan casi lo mismo: ${EXPOSURE_LABEL[a.exposure!].replace(/\.$/, '')}. Con uno basta; tener los dos no reparte más el riesgo.` })
        continue
      }
      const [wide, narrow] = relation === 'first-contains' ? [a, b] : [b, a]
      out.push({ kind: 'inside', wide: wide.name, narrow: narrow.name, text: `«${narrow.name}» ya va dentro de «${wide.name}»: con los dos, pones más dinero en ${EXPOSURE_LABEL[narrow.exposure!].replace(/\.$/, '')}. Está bien si es a propósito.` })
    }
  })
  return out
}
