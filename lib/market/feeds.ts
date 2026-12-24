/**
 * Feeds RSS que lee Finax (el job de mercado y la búsqueda del chat). Solo titulares, fecha y enlace.
 * `official`: bancos centrales e instituciones. `press`: medios, para enterarse de lo que pasa en el mundo
 * (2026-12-24); un titular de prensa es lo que cuenta ese medio, no un dato, y no dispara investigaciones extra.
 */
export interface MarketFeed { name: string; url: string; kind: 'official' | 'press' }

export const MARKET_FEEDS: readonly MarketFeed[] = [
  { name: 'BCE · prensa', url: 'https://www.ecb.europa.eu/rss/press.html', kind: 'official' },
  { name: 'Fed · prensa', url: 'https://www.federalreserve.gov/feeds/press_all.xml', kind: 'official' },
  { name: 'Banco de España · noticias', url: 'https://www.bde.es/wbe/es/inicio/rss/rss-noticias/', kind: 'official' },
  { name: 'BBC · economía', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', kind: 'press' },
  { name: 'BBC · mundo', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', kind: 'press' },
  { name: 'Deutsche Welle · economía', url: 'https://rss.dw.com/rdf/rss-en-bus', kind: 'press' },
  { name: 'Europa Press · economía', url: 'https://www.europapress.es/rss/rss.aspx?ch=00136', kind: 'press' },
]

export const isPressSource = (name: string): boolean => MARKET_FEEDS.some((f) => f.kind === 'press' && f.name === name)

/** De la prensa, solo lo que puede mover la economía o los mercados (español e inglés, sin acentos). */
const RELEVANT = /\b(econom\w*|mercados?|markets?|stocks?|shares?|bolsas?|ibex|wall street|nasdaq|inflaci\w+|inflation|prices?|precios?|interest rates?|tipos de interes|rate (?:cut|hike|rise)s?|central banks?|bancos? centrales?|bce|ecb|fed|federal reserve|recesi\w+|recession|growth|crecimiento|pib|gdp|jobs?|unemployment|paro|empleo|tariffs?|arancel\w*|trade|comercio|sanci\w+|sanctions?|oil|petroleo|opec|opep|gas|energ\w+|gold|oro|euros?|dollars?|dolar|bonds?|bonos?|deuda|debt|deficit|budget|presupuestos?|banks?|bancos?|banca|bankruptcy|quiebra|bailout|rescate|crisis|war|guerra|ceasefire|alto el fuego|invasion|invades?|chips?|semiconductors?|nvidia|artificial intelligence|bitcoin|crypto\w*|criptomonedas?|vivienda|housing|mortgages?|hipotecas?)\b/

export function isMarketNews(title: string): boolean {
  return RELEVANT.test(title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())
}
