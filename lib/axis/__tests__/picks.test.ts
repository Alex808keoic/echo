/**
 * El producto exacto de cada tipo (guide/picks.ts, decidido por Alex el 2026-12-15): todos los tipos tienen uno,
 * los ISIN son válidos, la elección sigue tu plazo y tu mezcla, y el chat no puede salirse del catálogo ni
 * recomendar lo que no toca en tu plan.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AI_ENGINE_INFO } from '../ai-engine'
import { composeLocalReply } from '../chat/local-reply'
import { buildChatRequest } from '../chat/prompt'
import { buildChatGuard, validateChatReply } from '../chat/semantic'
import { parseChatReply } from '../chat/validate'
import type { ChatInput } from '../chat/types'
import { buildFinancialContext } from '../context'
import { chatGuideOf } from '../guide/chat'
import { ALL_PRODUCTS, stepPicks, mixPicks, mixedPick, PICKS_CHECKED, picksDateNote, picksForType, productNames, replaceProducts, sleevePick, type PickContext } from '../guide/picks'
import { PRODUCT_TYPES } from '../guide/products'
import { decide } from '../core/decision'
import { buildAllocationPlan, CUSHION_OBJECTIVE_NAME } from '../plan/allocation'
import type { MixPart } from '../plan/mix'
import type { PlanStep } from '../plan/allocation'
import type { Movement } from '../../types'
import { config, gasto, ingreso, NOW, objective, snapshot, TODAY } from './fixtures'

const CONTEXTS: PickContext[] = [
  { longHorizon: true, equityPct: 70 },
  { longHorizon: false, equityPct: 50 },
  { longHorizon: false, equityPct: null },
]

/** Dígito de control de un ISIN (Luhn sobre las letras pasadas a número). */
function validIsin(isin: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return false
  const digits = [...isin].map((c) => parseInt(c, 36).toString()).join('')
  const sum = [...digits].reverse().reduce((t, d, i) => {
    const n = Number(d) * (i % 2 === 1 ? 2 : 1)
    return t + (n > 9 ? n - 9 : n)
  }, 0)
  return sum % 10 === 0
}

describe('catálogo', () => {
  it('cada apartado tiene al menos tres productos con su motivo, con cualquier plazo', () => {
    for (const t of PRODUCT_TYPES)
      for (const c of CONTEXTS) {
        const p = picksForType(t.id, c)
        if (p.kind === 'none') assert.ok(p.reason.length > 20 && new Set(p.instead.map((x) => x.product)).size >= 3, t.id)
        else {
          assert.ok(p.picks.length > 0, t.id)
          for (const x of p.picks) {
            assert.ok(x.why.length > 20 && x.alternatives.every((a) => a.why.length > 10), `${t.id} ${x.label}`)
            // Tres opciones o más, todas distintas.
            const all = new Set([x.main, ...x.alternatives.map((a) => a.product)])
            assert.ok(all.size >= 3 && all.size === x.alternatives.length + 1, `${t.id} ${x.label}`)
          }
          if (p.picks.length > 1) assert.equal(new Set(p.picks.map((x) => x.label)).size, p.picks.length, t.id)
        }
      }
  })

  it('ISIN válidos y sin repetir; fondos, ETF y ETC siempre con ISIN y comisión', () => {
    const isins = ALL_PRODUCTS.flatMap((p) => (p.isin ? [p.isin] : []))
    for (const i of isins) assert.ok(validIsin(i), i)
    assert.equal(new Set(isins).size, isins.length)
    for (const p of ALL_PRODUCTS) if (['Fondo', 'ETF', 'ETC'].includes(p.kind)) assert.ok(p.isin && p.feePct !== undefined && p.feePct > 0 && p.feePct < 2, p.name)
  })

  it('un nombre corto nunca vale para dos productos', () => {
    const owner = new Map<string, string>()
    for (const p of ALL_PRODUCTS)
      for (const n of productNames(p)) {
        assert.ok(!owner.has(n.toLowerCase()) || owner.get(n.toLowerCase()) === p.name, n)
        owner.set(n.toLowerCase(), p.name)
      }
  })

  it('a un menor se le avisa de quién abre la cuenta', () => {
    const why = (minor: boolean) => { const p = picksForType('cuenta-deposito', { ...CONTEXTS[0], minor }); return p.kind === 'picks' ? p.picks[0].why : '' }
    assert.match(why(true), /eres menor/)
    assert.doesNotMatch(why(false), /eres menor/)
  })

  it('apalancados, inversos, CFD y parecidos: ninguno, y algo mejor en su lugar', () => {
    for (const id of ['etf-apalancado', 'etf-inverso', 'cfd', 'futuros-opciones', 'warrants-turbos', 'preferentes', 'cripto-staking']) assert.equal(picksForType(id, CONTEXTS[0]).kind, 'none', id)
  })

  it('avisa cuando los datos se hacen viejos; las ofertas de cuentas, mucho antes', () => {
    const fund = ALL_PRODUCTS.filter((p) => p.kind === 'Fondo')
    const account = ALL_PRODUCTS.filter((p) => p.offer)
    assert.equal(picksDateNote(PICKS_CHECKED, fund).stale, false)
    assert.equal(picksDateNote('2027-03-01', fund).stale, false)
    assert.equal(picksDateNote('2027-03-01', account).stale, true)
    assert.equal(picksDateNote('2027-12-15', fund).stale, true)
  })
})

describe('con tu plan', () => {
  const part = (key: MixPart['key'], pct: number, cents: number): MixPart => ({ key, pct, cents, label: key }) as MixPart

  it('renta fija de corto plazo si el plazo no es largo', () => {
    assert.match(sleevePick('bonds', false).main.name, /Short-Term/)
    assert.doesNotMatch(sleevePick('bonds', true).main.name, /Short-Term/)
  })

  it('importes normales: un producto por parte', () => {
    assert.deepEqual(mixPicks([part('global-equity', 70, 28_000), part('bonds', 30, 12_000)], true).map((p) => [p.sleeves, p.cents]), [[['global-equity'], 28_000], [['bonds'], 12_000]])
  })

  it('importes pequeños: un solo fondo mixto, el más parecido a tu mezcla', () => {
    const picks = mixPicks([part('global-equity', 50, 1_000), part('bonds', 50, 1_000)], false)
    assert.equal(picks.length, 1)
    assert.equal(picks[0].cents, 2_000)
    assert.match(picks[0].pick.why, /50 % en acciones/)
    for (const [equity, name] of [[20, '20%'], [42, '40%'], [70, '60%'], [78, '80%']] as const) assert.ok(mixedPick({ equityPct: equity }).main.name.includes(name), `${equity}`)
  })
})

describe('un solo producto en todo el plan si lo de cada mes es poco', () => {
  const mix = (equity: number, bonds: number) => [{ key: 'global-equity', pct: 70, cents: equity, label: 'rv' }, { key: 'bonds', pct: 30, cents: bonds, label: 'rf' }] as MixPart[]
  const steps = (monthly: MixPart[], idle: MixPart[]) => [{ kind: 'invest-long-term', mix: monthly }, { kind: 'idle-money', safe: false, mix: idle }] as unknown as PlanStep[]
  const names = (s: PlanStep[]) => s.map((x) => stepPicks(x, { steps: s }).map((p) => p.pick.main.name))

  it('28 € al mes y 300 € parados: el mismo fondo mixto para los dos', () => {
    const [monthly, idle] = names(steps(mix(2_000, 800), mix(21_000, 9_000)))
    assert.equal(monthly.length, 1)
    assert.deepEqual(idle, monthly)
  })

  it('con mucho dinero parado o aportaciones normales, un fondo por parte', () => {
    assert.equal(names(steps(mix(2_000, 800), mix(700_000, 300_000)))[1].length, 2)
    assert.deepEqual(names(steps(mix(28_000, 12_000), mix(21_000, 9_000))).map((n) => n.length), [2, 2])
  })
})

/* ---------------------------------- chat ---------------------------------- */

const movements = (): Movement[] => [
  ...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)]),
  ingreso('2026-09-01', 200_000),
  gasto('2026-09-05', 50_000),
]
function input(message: string, liquidCents = 800_000): ChatInput {
  const m = movements()
  const net = m.reduce((t, x) => t + (x.type === 'ingreso' ? x.amountCents : -x.amountCents), 0)
  const context = buildFinancialContext(snapshot({ config: config(liquidCents - net), movements: m, objectives: [objective({ name: CUSHION_OBJECTIVE_NAME, targetCents: 300_000, priority: 1 })] }), TODAY)
  const memory = { profileFacts: [{ id: 'm-1', updatedAt: 1, fact: { kind: 'horizon' as const, value: 'long' as const } }, { id: 'm-2', updatedAt: 2, fact: { kind: 'riskAttitude' as const, value: 'balanced' as const } }] }
  return { context, market: null, memory, conversation: { summary: null, recent: [] }, message }
}
const check = (text: string, i: ChatInput) =>
  validateChatReply(parseChatReply({ reply: text, confidence: 'media', nextStep: null, memoryProposal: null, engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() }), buildChatGuard(i))
const guideOf = (i: ChatInput) => chatGuideOf(i.message, decide({ context: i.context, market: null, memory: i.memory }))!
const mainOf = (message: string) => {
  const g = guideOf(input(message))
  const p = g.picks[0]
  return p.kind === 'picks' ? p.picks.map((x) => x.main.name) : []
}

describe('el chat responde cuál', () => {
  it('un país, un sector o un tema: solo ese ETF', () => {
    assert.deepEqual(mainOf('¿Qué ETF de Japón me recomiendas?'), ['iShares Core MSCI Japan IMI UCITS ETF Acc'])
    assert.deepEqual(mainOf('¿Qué ETF de semiconductores cogerías?'), ['VanEck Semiconductor UCITS ETF'])
    assert.deepEqual(mainOf('¿Qué tal un ETF de salud?'), ['Xtrackers MSCI World Health Care UCITS ETF 1C'])
    assert.deepEqual(mainOf('¿Qué ETF compro?'), ['SPDR MSCI All Country World UCITS ETF Acc'])
  })

  it('«¿qué fondo?» y «¿qué empresa?»: una sola respuesta', () => {
    assert.deepEqual(mainOf('¿Qué fondo me recomiendas?'), ['Fidelity MSCI World Index Fund P-ACC-EUR'])
    assert.deepEqual(mainOf('¿En qué empresa invierto?'), ['Berkshire Hathaway (clase B)'])
  })

  it('una empresa de un sector o de un país: la de ese grupo, con otras dos y en qué se diferencian', () => {
    assert.deepEqual(mainOf('¿Qué empresa de salud compro?'), ['Johnson & Johnson'])
    assert.deepEqual(mainOf('¿En qué empresa española invierto?'), ['Inditex'])
    const text = composeLocalReply(input('¿Qué empresa de salud compro?'), 'unavailable', NOW).text
    assert.match(text, /Otras opciones:\n- Eli Lilly .*\n- Novo Nordisk/)
  })

  it('con importes pequeños, el chat dice el mismo fondo que «Tu plan»', () => {
    const m = ['06', '07', '08'].flatMap((k) => [ingreso(`2026-${k}-01`, 6_000), gasto(`2026-${k}-10`, 3_000)])
    const context = buildFinancialContext(snapshot({ config: config(20_000), movements: m, objectives: [] }), TODAY)
    const d = decide({ context, market: null, memory: input('').memory })
    const plan = buildAllocationPlan(d)
    const inPlan = plan.steps.flatMap((s) => stepPicks(s, plan)).map((p) => p.pick.main.name)
    for (const q of ['¿En qué invierto mi dinero? Dime el fondo exacto', '¿Qué fondo compro?', '¿Qué ETF compro?']) {
      const p = chatGuideOf(q, d)!.picks[0]
      assert.ok(p.kind === 'picks' && p.picks.length === 1 && inPlan.includes(p.picks[0].main.name), q)
    }
    assert.equal(chatGuideOf('¿Qué es un ETF?', d)!.types[0].id, 'etf')
  })

  it('«¿qué cuenta?» sin decir «remunerada»', () => {
    assert.deepEqual(mainOf('¿Dónde guardo mis ahorros, qué cuenta?'), ['Cuenta de ahorro de Openbank'])
  })

  it('pedirlo sin «qué» también vale, y hablar de empresas por otra cosa no', () => {
    assert.deepEqual(mainOf('Dime las mejores grandes empresas consolidadas'), ['Berkshire Hathaway (clase B)'])
    assert.deepEqual(mainOf('Recomiéndame un fondo'), ['Fidelity MSCI World Index Fund P-ACC-EUR'])
    for (const m of ['¿Qué empresa me cobró 20 € ayer?', '¿Cuál es la mejor empresa para trabajar?']) {
      const i = input(m)
      assert.equal(chatGuideOf(i.message, decide({ context: i.context, market: null, memory: i.memory })), null, m)
    }
  })

  it('el fondo de emergencia no es un fondo de inversión', () => {
    const i = input('¿Cuál es mi fondo de emergencia?')
    assert.equal(chatGuideOf(i.message, decide({ context: i.context, market: null, memory: i.memory })), null)
  })

  it('el plan lleva al modelo el producto de cada parte', () => {
    const user = buildChatRequest(input('¿Qué hago con mi ahorro?')).user
    assert.match(user, /Fidelity MSCI World Index Fund P-ACC-EUR/)
    assert.match(user, /IE00B18GC888/)
  })

  it('sin IA también lo dice, con ISIN y comisión', () => {
    assert.match(composeLocalReply(input('¿Qué ETF de Japón?'), 'unavailable', NOW).text, /ISIN IE00B4L5YX21 · 0,12 % al año/)
    assert.match(composeLocalReply(input('¿En qué invierto?'), 'unavailable', NOW).text, /Qué elegiría: Fidelity MSCI World/)
  })
})

describe('el chat no puede salirse del catálogo ni del plan', () => {
  const ok = (text: string, i: ChatInput) => assert.deepEqual(check(text, i), { ok: true }, text)
  const bad = (text: string, i: ChatInput) => assert.equal(check(text, i).ok, false, text)

  it('lo elegido por Finax pasa, con su ISIN, su comisión y el nombre corto', () => {
    ok('Yo invertiría en el fondo Fidelity MSCI World Index Fund P-ACC-EUR (ISIN IE00BYX5NX33), que cobra un 0,12 % al año.', input('¿Qué fondo me recomiendas?'))
    ok('Para renta fija, te recomiendo invertir en el Vanguard Global Bond.', input('¿Qué hago con mi ahorro?'))
  })

  it('una cuenta, también por el nombre del banco', () => {
    ok('Yo abriría la cuenta de Openbank: paga un 3,25 % TAE los 12 primeros meses.', input('¿Qué cuenta remunerada me recomiendas?'))
    ok('Te recomiendo guardar el dinero en Openbank.', input('¿Qué cuenta remunerada me recomiendas?'))
  })

  it('un producto, un ISIN o una comisión que no están: no pasan', () => {
    bad('Te recomiendo comprar el Amundi Prime Global.', input('¿Qué ETF compro?'))
    bad('El mejor es el de ISIN IE00B3XXRP09.', input('¿Qué ETF compro?'))
    bad('El Vanguard FTSE All-World cobra un 0,05 % al año.', input('¿Qué ETF compro?'))
  })

  it('puede hablar de una marca que ha nombrado el usuario', () => {
    ok('El Amundi Prime Global no lo tengo comprobado, así que no puedo decirte si es buena opción.', input('¿Qué te parece el ETF Amundi Prime Global?'))
  })

  it('si el tipo no encaja, lo puede nombrar pero no recomendar', () => {
    ok('Queda fuera de tu plan. Dentro de ese tipo, la que menos dudas me da es Bitcoin.', input('¿Qué cripto es mejor?'))
    bad('Te recomiendo comprar Bitcoin.', input('¿Qué cripto es mejor?'))
  })

  it('con el colchón a medias, ni siquiera el fondo elegido', () => {
    bad('Invierte ya en el Fidelity MSCI World.', input('¿Qué fondo me recomiendas?', 100_000))
  })

  it('un nombre largo no se confunde con uno corto que lo contiene', () => {
    assert.equal(replaceProducts('Vanguard FTSE All-World High Dividend Yield y Vanguard FTSE All-World', (p) => p.isin ?? ''), 'IE00BK5BR626 y IE00BK5BQT80')
  })
})
