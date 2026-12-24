/**
 * RSS: notas de prensa del BCE y de la Reserva Federal, y noticias
 * del Banco de España; y prensa (`lib/market/feeds.ts`), solo lo que toca la economía. Solo titulares y enlaces; nada de scraping de páginas.
 */
import { isMarketNews, MARKET_FEEDS, type MarketFeed } from '../../../lib/market/feeds'
import { fetchText, parseRSS, source, type Source } from './shared'


/** De cada medio, como mucho estos titulares, para que no tapen a los oficiales. */
const MAX_PRESS = 10

function feed({ name, url, kind }: MarketFeed): Source {
  return async (ctx) => {
    const xml = await fetchText(ctx, url, { headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } })
    const items = parseRSS(xml, name, kind === 'press' ? 60 : undefined).filter((h) => h.title)
    if (items.length === 0) throw new Error('feed sin items')
    const headlines = kind === 'press' ? items.filter((h) => isMarketNews(h.title)).slice(0, MAX_PRESS) : items
    return { source: source(name, url, 'news', ctx.now), indicators: [], headlines }
  }
}

export const rssFeeds: Array<{ name: string; run: Source }> = MARKET_FEEDS.map((f) => ({ name: f.name, run: feed(f) }))
