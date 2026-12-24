/** La época, el marcador y el resumen semanal (2026-12-24). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { chatSeasonOf, SEASON_QUESTION, seasonForPrompt, seasonLocalReply } from '../../axis/chat/season'
import { buildChatRequest } from '../../axis/chat/prompt'
import { composeLocalReply } from '../../axis/chat/local-reply'
import { buildChatGuard, validateChatReply } from '../../axis/chat/semantic'
import { parseChatReply } from '../../axis/chat/validate'
import { AI_ENGINE_INFO } from '../../axis/ai-engine'
import type { ChatInput } from '../../axis/chat/types'
import { buildFinancialContext } from '../../axis/context'
import { config, healthyMovements, snapshot, TODAY } from '../../axis/__tests__/fixtures'
import { hasCertaintyLanguage, parseMarketResearch } from '../validate'
import { isMarketNews, MARKET_FEEDS } from '../feeds'
import { buildMarketContext } from '../relevance'
import { readSeason, type SeasonId } from '../season'
import { logSeason, parseSeasonLog, trackRecord } from '../track'
import { weeklyBrief } from '../weekly'
import type { MarketIndicator } from '../types'
import { research } from './fixtures'

const NOW = new Date()
const today = NOW.toISOString().slice(0, 10)
const ind = (key: string, value: number, changePct: number | null = 0, asOf = today): MarketIndicator => ({ key, label: key, group: 'economy', value, unit: '%', asOf, changePct, source: 'x' })
const base = (inflation: number, move: number, extra: MarketIndicator[] = []) => [ind('ine-ipc', inflation, -0.9), ind('ecb-dfr', 2.75, move), ...extra]
const id = (list: MarketIndicator[]): SeasonId | undefined => readSeason(list, NOW)?.id

describe('en qué época estamos', () => {
  it('cada época con sus datos', () => {
    assert.equal(id(base(4, 0.25)), 'inflation-up')
    assert.equal(id(base(4, 0)), 'inflation')
    assert.equal(id(base(2, -0.25)), 'easing')
    assert.equal(id(base(2, 0)), 'calm')
    assert.equal(id(base(4, 0.25, [ind('vix', 45)])), 'scare')
    assert.equal(id(base(2, 0, [ind('us-drawdown', -25)])), 'scare')
    assert.equal(id(base(2, 0, [ind('ea-gdp', -0.4), ind('ea-unemp', 7, 0.8)])), 'recession')
    assert.equal(id(base(2, 0, [ind('ea-gdp', -0.4), ind('ea-unemp', 7, 0.1)])), 'calm', 'un trimestre malo sin más paro no es recesión')
  })
  it('sin datos vigentes no adivina', () => {
    assert.equal(id([ind('ine-ipc', 4)]), undefined)
    assert.equal(id([ind('ine-ipc', 4, 0, '2020-01-01'), ind('ecb-dfr', 2)]), undefined)
  })
  it('dice lo que no encaja, avisa de la bolsa cara y nunca promete ni mueve la bolsa', () => {
    const s = readSeason(base(4, 0.25, [ind('us-cape', 38.3), ind('us-cape-pctl', 94), ind('ea-gdp', 0.4)]), NOW)!
    assert.ok(s.but.some((t) => /inflación baja/.test(t)))
    assert.match(s.expensive!, /38,3 veces/)
    assert.ok(s.doing.some((t) => /la misma parte de tu plan/.test(t)))
    for (const t of [s.summary, s.avoid, s.past.text, s.expensive!, ...s.because, ...s.but, ...s.doing]) assert.equal(hasCertaintyLanguage(t), null, t)
  })
})

describe('el marcador de aciertos', () => {
  const rates = [...base(4, 0.25), ind('ea-10y', 3.3), ind('es-letras-1y', 3)]
  it('apunta una vez al mes y no cambia lo apuntado', () => {
    const log = logSeason([], rates, NOW)
    assert.deepEqual([log.length, log[0].bonds, log[0].savings, log[0].bondYield], [1, 'short', 'short', 3.3])
    assert.deepEqual(logSeason(log, base(2, -0.25), NOW), log)
    assert.deepEqual(parseSeasonLog(JSON.parse(JSON.stringify(log))), log)
    assert.deepEqual(parseSeasonLog([{ date: 'x' }, null]), [])
  })
  it('juzga a los 3 meses, y también cuando falla', () => {
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10)
    const entry = (days: number) => ({ date: at(days), season: 'inflation-up' as const, bonds: 'short' as const, savings: 'short' as const, bondYield: 3.3, letrasYield: 3 })
    const early = trackRecord([entry(20)], rates, NOW)
    assert.ok(early.results.length === 0 && early.nextDate !== null)
    const up = trackRecord([entry(120)], [ind('ea-10y', 4), ind('es-letras-1y', 3.6)], NOW)
    assert.deepEqual([up.good, up.results.length], [2, 2])
    const down = trackRecord([entry(120)], [ind('ea-10y', 2.8), ind('es-letras-1y', 2.4)], NOW)
    assert.deepEqual([down.good, down.results.length], [0, 2])
  })
})

describe('qué ha cambiado', () => {
  const r = (indicators: MarketIndicator[]) => research({ generatedAt: NOW.toISOString(), indicators, events: [{ date: today, title: 'Tregua comercial', summary: 's', impact: 'high', source: 'BBC · mundo', affects: [] }] })
  const baseline = (indicators: MarketIndicator[]) => ({ id: '2026-W48', generatedAt: NOW.toISOString(), indicators })
  it('tres líneas como mucho, y casi siempre nada que hacer', () => {
    const same = weeklyBrief(r(base(4, 0.25)), baseline(base(4, 0.25)), NOW)!
    assert.deepEqual([same.lines, same.act], [['Tregua comercial (BBC · mundo).'], false])
    const changed = weeklyBrief(r(base(2, -0.25)), baseline(base(4, 0.25)), NOW)!
    assert.ok(changed.act && /Hemos pasado de/.test(changed.lines[0]) && /12 meses/.test(changed.todo))
  })
})

describe('noticias', () => {
  it('de la prensa, solo lo que toca la economía', () => {
    assert.ok(['US and China agree to extend trade truce', 'El Ibex 35 choca contra los 19.500 puntos', 'La guerra encarece el petróleo'].every(isMarketNews))
    assert.ok(!['Making the most of Christmas', 'Un perro gana un concurso'].some(isMarketNews))
    assert.ok(MARKET_FEEDS.every((f) => f.url.startsWith('https://')))
  })
  it('caben todos los indicadores', () => {
    const many = Array.from({ length: 34 }, (_, i) => ind(`k${i}`, i))
    assert.equal(parseMarketResearch(research({ indicators: many })).indicators.length, 34)
  })
})

describe('la época en el chat', () => {
  const market = buildMarketContext(research({ generatedAt: NOW.toISOString(), indicators: [...base(4, 0.25), { ...ind('ea-10y', 3.3), group: 'bond' }, ind('us-cape', 38.3), ind('us-cape-pctl', 94)] }), [], [], NOW)
  const input = (message: string, generic = false): ChatInput => ({ context: buildFinancialContext(snapshot({ config: config(150_000), movements: healthyMovements() }), TODAY), market, conversation: { summary: null, recent: [] }, message, generic })
  it('viaja solo si se habla de mercado, también en la versión corta', () => {
    const r = buildChatRequest(input('¿En qué época estamos?'))
    assert.match(r.user, /epoca_actual/)
    assert.match(r.compact!.user, /epoca_actual/)
    assert.doesNotMatch(buildChatRequest(input('¿Cuánto llevo en restaurantes?')).user, /epoca_actual/)
  })
  it('sin IA la explica, y la validación acepta sus propias frases', () => {
    const q = input('¿En qué época estamos?')
    assert.match(composeLocalReply(q, 'error').text, /inflación alta y tipos subiendo/)
    const s = chatSeasonOf(market)!
    const reply = parseChatReply({ reply: seasonLocalReply(s), confidence: 'media', nextStep: null, memoryProposal: null, engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() })
    const verdict = validateChatReply(reply, buildChatGuard(q))
    assert.ok(verdict.ok, JSON.stringify(verdict))
  })
  it('a un suscriptor no le dice qué haría Finax', () => {
    const s = chatSeasonOf(market)!
    assert.equal('que_cambia_en_finax' in seasonForPrompt(s, true), false)
    assert.doesNotMatch(seasonLocalReply(s, true), /Bonos nuevos|Ahorro seguro/)
  })
  it('reconoce la pregunta y no otras', () => {
    assert.ok(['¿En qué época estamos?', '¿qué está pasando en el mundo?', '¿Cómo va la economía?'].every((m) => SEASON_QUESTION.test(m)))
    assert.ok(!['¿Cuánto gasté este mes?', '¿Puedo comprar unas zapatillas?'].some((m) => SEASON_QUESTION.test(m)))
  })
})
