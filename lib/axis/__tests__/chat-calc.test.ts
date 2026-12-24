/** Las cuentas del chat (2026-12-24): qué frases las piden, qué sale y que la respuesta no las contradiga. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AI_ENGINE_INFO } from '../ai-engine'
import { calcLocalReply, detectCalc, runCalc, runDetected, type CalcDeps, withCalcSupport } from '../chat/calc'
import { createChatEngine, type ChatTransport } from '../chat/engine'
import { composeLocalReply } from '../chat/local-reply'
import { withReason } from '../chat/reason'
import { categoryIn } from '../chat/spending'
import { buildChatRequest } from '../chat/prompt'
import { buildChatGuard, validateChatReply } from '../chat/semantic'
import { estimateKeys, isChatToolResults, parseToolRequest, toolResultFigures, TOOL_LIMITS, type ChatToolRequest } from '../chat/tools'
import type { ChatInput, ChatReply } from '../chat/types'
import { chatTurnWithProvider } from '../ai/server/analyze'
import { AXIS_AI_LIMITS } from '../ai/server/limits'
import { buildFinancialContext } from '../context'
import type { AxisLanguageModel } from '../language/model'
import { config, gasto, ingreso, NOW, objective, snapshot, TODAY } from './fixtures'

const MOVEMENTS = ['2026-06', '2026-07', '2026-08', '2026-09'].flatMap((m) => [ingreso(`${m}-01`, 14_000), gasto(`${m}-08`, 4_000, 'Restaurantes'), gasto(`${m}-12`, 3_000, 'Ropa')])
/** Colchón de 200 €; con `liquid` se decide cuánto sobra. */
const deps = (initialCents = 60_000, extra: Partial<CalcDeps> = {}): CalcDeps => ({
  snapshot: snapshot({ config: config(initialCents), movements: MOVEMENTS, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 20_000, priority: 1 })] }),
  asOf: TODAY,
  inflation: { pct: 2, source: 'assumption' } as unknown as CalcDeps['inflation'],
  equityReturn: null,
  ...extra,
})
const said = (m: string, prev?: string) => detectCalc(m, prev).map((r) => [r.caso ?? r.herramienta, r.importe ?? r.texto, ...(r.meses ? [r.meses] : []), ...(r.interes !== undefined ? [r.interes] : [])].join(' '))
const for_none = (ask: (m: string) => unknown[]) => { for (const m of ['me estoy pasando?', 'gasto demasiado', 'me paso mañana por el super con ropa']) assert.deepEqual(ask(m), [], m) }
const buy = (euros: number, d = deps()) => runCalc({ herramienta: 'simular', caso: 'compra', importe: euros }, d)

describe('qué frases piden una cuenta', () => {
  const CASES: Array<[string, string[]]> = [
    ['¿me compro unas zapatillas de 120 € o los invierto?', ['compra 120']],
    ['puedo pillarme una bici de 600 pavos', ['compra 600']],
    ['me da para un iphone 15 de 900?', ['compra 900']],
    ['¿me llega para la play 5 que cuesta 480?', ['compra 480']],
    ['un viaje de 5 dias por 400 euros me lo puedo permitir?', ['compra 400']],
    ['el móvil de 300 € o el de 500 €, cuál me compro?', ['compra 300', 'compra 500']],
    ['el movil de 300 € o el de 800 €?', ['compra 300', 'compra 800']],
    ['si gasto 20 € menos al mes, qué pasa', ['gastar_menos 20']],
    ['me apunto al gym de 30 € al mes?', ['gasto_mensual 30']],
    ['gym de 30 € al mes lo pago?', ['gasto_mensual 30']],
    ['mi seguro cuesta 240 € al año, lo quito?', ['ahorrar_cada_mes 20 12']],
    ['si invierto 50 € al mes durante 20 años cuánto tendría', ['invertir_cada_mes 50 240']],
    ['y si meto 500 en bolsa', ['invertir_una_vez 500']],
    ['cuánto tardo en ahorrar 1.000 €', ['ahorrar 1000']],
    ['cuando podré tener 2 mil', ['ahorrar 2000']],
    ['si me suben la paga 10 € al mes', ['ingreso_mensual 10']],
    ['si ahorro 20 € al mes cuánto junto en 2 años', ['ahorrar_cada_mes 20 24']],
    ['financiar un móvil de 900 € en 24 meses al 20 %', ['prestamo 900 24 20']],
  ]
  for (const [message, expected] of CASES) it(message, () => assert.deepEqual(said(message), expected))

  it('si es dudoso, nada: que pregunte la IA', () => {
    for (const m of [
      'como voy', 'cuanto me e gastado en super este mes', 'me compré unas zapatillas de 120 €', 'ayer gasté 30 €', 'quiero comprar una moto', 'quiero meter 500', 'tengo 2 mil parados q hago',
      'compro 100 € de bitcoin?', 'cuánto puedo gastar en ropa si quiero ahorrar 100 €', 'financio el movil de 900?', 'un objetivo de 300 € o de 800 €?', 'más o menos 50 € al mes', 'si me bajan la paga 10 €', 'espero a que la bolsa baje?', 'y si lo bajo a la mitad?', '50 € de imprevistos, 282 € de colchón, 650 € en un fondo y 100 € en acciones',
    ]) assert.deepEqual(said(m), [], m)
  })

  it('el precio suelto responde a la pregunta anterior', () => {
    assert.deepEqual(said('300 €', '¿me compro una bici?'), ['compra 300'])
    assert.deepEqual(said('unos 300', '¿me compro una bici?'), ['compra 300'])
    assert.deepEqual(said('300 €', '¿cómo voy?'), [])
    assert.deepEqual(said('300 €'), [])
  })

  it('dos productos del catálogo: los compara; a un suscriptor, no', () => {
    assert.deepEqual(said('¿Fidelity MSCI World o Vanguard Global Stock?'), ['comparar_productos Fidelity MSCI World; Vanguard Global Stock'])
    assert.deepEqual(detectCalc('¿Fidelity MSCI World o Vanguard Global Stock?', undefined, true), [])
  })

  it('si nombra uno de tus objetivos, la cuenta es la de ese objetivo', () => {
    const goals = ['Fondo de emergencia', 'Viaje a Japón', 'Coche']
    const goal = (m: string) => detectCalc(m, undefined, false, goals).map((r) => `${r.herramienta}: ${r.texto ?? ''}`)
    for (const m of ['llego a lo de japon?', '¿cuánto me falta para el viaje a Japón?', 'cuando podre ir a japón', 'voy bien con lo de Japón?']) assert.deepEqual(goal(m), ['objetivo: Viaje a Japón'], m)
    assert.deepEqual(goal('cuanto me queda para el fondo de emergencia'), ['objetivo: Fondo de emergencia'])
    for (const m of ['como voy', 'llego a lo de Italia?', 'cuánto me falta para un fondo indexado', 'me gusta japón', 'cuánto me falta para el coche y japón']) assert.deepEqual(goal(m), [], m)
    assert.deepEqual(goal('llego a fin de mes?'), ['lo_que_viene: '])
    const long = detectCalc('llego a lo de Noruega?', undefined, false, ['Gran viaje de verano con toda la familia a Noruega'])
    assert.deepEqual(parseToolRequest(long[0]), long[0])
  })

  it('todo lo que detecta es una consulta válida para el servidor', () => {
    for (const [m] of CASES) for (const r of detectCalc(m)) assert.deepEqual(parseToolRequest(r), r, m)
  })
})

describe('las cuentas', () => {
  it('con dinero libre de sobra: sí, y cuánto sería invertido', () => {
    const { resultado: r } = buy(120)
    assert.equal(r.te_lo_puedes_permitir, 'sí')
    assert.equal(r.dinero_ahora, '880,00 €')
    assert.equal(r.dinero_despues, '760,00 €')
    assert.match(String(r.dinero_libre), /^Te llega/)
    const instead = r.si_en_vez_de_comprarlo_lo_inviertes as Record<string, string>
    assert.equal(instead.en, '10 años')
    assert.equal(instead.pondrias, '120,00 €')
  })

  it('lo compara con lo que ahorras: en porcentaje si no llega a un mes', () => {
    assert.match(String(buy(35).resultado.equivale_a), /^el 50 % de lo que ahorras en un mes/)
    assert.match(String(buy(140).resultado.equivale_a), /^2 meses de lo que ahorras/)
  })

  it('si dijiste que por ahora no inviertes, lo recuerda', () => {
    const paused = deps(60_000, { memory: { profileFacts: [{ id: 'cap', updatedAt: 1, fact: { kind: 'investCap', cents: 0 } }] } })
    assert.match(String(buy(35, paused).resultado.tu_plan), /me dijiste que por ahora prefieres no hacerlo/)
    assert.doesNotMatch(String(buy(35).resultado.tu_plan), /me dijiste/)
  })

  describe('llegar a un objetivo', () => {
    const goal = (texto: string, initialCents: number, targetDate = '2027-04-15') => {
      const d = deps(initialCents)
      d.snapshot = { ...d.snapshot, objectives: [...d.snapshot.objectives, objective({ name: 'Viaje a Japón', targetCents: 40_000, targetDate, priority: 2 })] }
      return runCalc({ herramienta: 'objetivo', texto }, d)
    }
    it('cuenta antes lo que va delante', () => {
      // 280 € del ahorro + (−180 €) = 100 € líquidos: faltan 100 € de colchón y 400 € del viaje, a 70 € al mes.
      const r = goal('japon', -18_000).resultado
      assert.equal(r.objetivo, 'Viaje a Japón')
      assert.equal(r.te_falta, '400,00 €')
      assert.match(String(r.antes_va), /«Fondo de emergencia», y ahí faltan 100,00 €/)
      assert.match(String(r.cuando), /70,00 € al mes\), lo tendrías en 8 meses: mayo de 2027/)
      assert.equal(r.llega, 'no, a este ritmo')
    })
    it('con más plazo, sí; ya cubierto, lo dice; y si no lo encuentra, no inventa', () => {
      assert.equal(goal('Viaje a Japón', -18_000, '2027-09-15').resultado.llega, 'sí, a este ritmo')
      assert.match(String(goal('japon', 100_000).resultado.estado), /todo lo que hace falta: 400,00 €/)
      assert.match(String(goal('coche', 0).resultado.aviso), /Los tuyos son: «Fondo de emergencia», «Viaje a Japón»/)
      for (const c of [goal('japon', -18_000), goal('japon', 100_000), goal('coche', 0)]) assert.doesNotMatch(calcLocalReply([c]), /undefined/)
    })
  })

  describe('una conclusión a secas lleva el porqué que ya calculó Finax', () => {
    const result = (importe: number) => [runCalc({ herramienta: 'simular', caso: 'compra', importe }, deps())]
    it('se añade si no trae ninguna cifra', () => {
      const text = withCalcSupport('Podrías, pero con bastante cuidado.', result(750))
      assert.match(text, /^Podrías, pero con bastante cuidado\.\n\nTendrías que tirar de tu colchón/)
      assert.match(text, /Los juntarías en/)
      assert.doesNotMatch(text, /Ojo:|undefined/)
    })
    it('un préstamo enseña la cuota y los intereses', () => {
      const loan = [runCalc({ herramienta: 'simular', caso: 'prestamo', importe: 900, meses: 24, interes: 20 }, deps())]
      assert.match(withCalcSupport('Yo preferiría ahorrarlo.', loan), /Cuota: 45,81 € al mes[\s\S]*intereses/)
    })
    it('si ya trae cifras, pregunta o no hay cuentas, no se toca', () => {
      for (const t of ['Sí, te quedarían 130,00 €.', '¿Es para ti o un regalo?']) assert.equal(withCalcSupport(t, result(750)), t)
      assert.equal(withCalcSupport('De nada.', []), 'De nada.')
    })
  })

  it('repetir el precio de la pregunta no es explicar', () => {
    const results = [300, 800].map((importe) => runCalc({ herramienta: 'simular', caso: 'compra', importe }, deps()))
    const bare = 'El de 300,00 € lo puedes permitir con cuidado, pero el de 800,00 € es mucho más arriesgado.'
    const out = withCalcSupport(bare, results, 'el movil de 300 € o el de 800 €?')
    assert.match(out, /arriesgado\.\n\nComprar algo de 300,00 €: [\s\S]*Comprar algo de 800,00 €: /)
    assert.equal(withCalcSupport('El de 300 €: te quedarían 580,00 €.', results, 'el movil de 300 € o el de 800 €?'), 'El de 300 €: te quedarían 580,00 €.')
  })

  describe('gastar menos', () => {
    // Restaurantes: 40 € cada mes cerrado; ahorro de 70 € al mes.
    const hints = { movements: MOVEMENTS, asOf: '2026-10-15', lastReply: 'Restaurantes ha ido subiendo cada mes: es lo que yo vigilaría.' }
    const cut = (m: string, prev?: string, h: Parameters<typeof detectCalc>[4] = hints) => detectCalc(m, prev, false, [], h).map((r) => `${r.caso} ${r.categoria ?? '-'} ${r.importe}`)
    it('«lo» es de lo que se hablaba; la mitad y el porcentaje, de lo que gasta normalmente', () => {
      assert.deepEqual(cut('y si lo bajo a la mitad?'), ['gastar_menos Restaurantes 20'])
      assert.deepEqual(cut('y si gasto la mitad en ropa?'), ['gastar_menos Ropa 15'])
      assert.deepEqual(cut('si recorto un 25 % en restaurantes'), ['gastar_menos Restaurantes 10'])
      assert.deepEqual(cut('y si lo bajo a 10 €?'), ['gastar_menos Restaurantes 30'])
      assert.deepEqual(cut('si gasto 10 € menos en salidas'), ['gastar_menos Restaurantes 10'])
    })
    it('si no se sabe de qué habla, o pide recortar más de lo que gasta, nada', () => {
      assert.deepEqual(cut('y si lo bajo a la mitad?', undefined, { ...hints, lastReply: 'Vas bien.' }), [])
      assert.deepEqual(cut('y si bajan a la mitad mis acciones?'), [])
      assert.deepEqual(cut('y si lo bajo a 90 €?'), [])
      assert.deepEqual(cut('espero a que baje?'), [])
    })
    it('el ahorro SUBE y los objetivos llegan antes', () => {
      const d = deps(-18_000)
      d.snapshot = { ...d.snapshot, objectives: [...d.snapshot.objectives, objective({ name: 'Viaje a Japón', targetCents: 40_000, priority: 2 })] }
      const result = runCalc({ herramienta: 'simular', caso: 'gastar_menos', categoria: 'Restaurantes', importe: 20 }, d)
      const r = result.resultado
      assert.equal(r.ahorro, 'Tu ahorro subiría de 70,00 € a 90,00 € al mes.')
      assert.match(String(r.gasto_normal), /Lo normal son 40,00 € al mes en Restaurantes.*te quedarías en 20,00 €/)
      assert.ok((r.objetivos as string[]).some((t) => /«Viaje a Japón» lo tendrías en 6 meses, en vez de 8 meses/.test(t)), JSON.stringify(r.objetivos))
      assert.equal(r.te_lo_puedes_permitir, undefined)
      assert.ok(isChatToolResults([result]))
      assert.match(withCalcSupport('Yo lo haría.', [result]), /subiría de 70,00 € a 90,00 €/)
      assert.match(calcLocalReply([result]), /subiría de 70,00 € a 90,00 €/)
      assert.doesNotMatch(calcLocalReply([result]), /undefined/)
    })
    it('no recorta más de lo que gasta, y con más sueldo tampoco pregunta si se lo puede permitir', () => {
      assert.match(String(runCalc({ herramienta: 'simular', caso: 'gastar_menos', categoria: 'Restaurantes', importe: 500 }, deps()).resultado.cuenta), /^Gastar 40,00 € menos/)
      const raise = runCalc({ herramienta: 'simular', caso: 'ingreso_mensual', importe: 30 }, deps()).resultado
      assert.equal(raise.ahorro, 'Tu ahorro subiría de 70,00 € a 100,00 € al mes.')
      assert.equal(raise.te_lo_puedes_permitir, undefined)
    })
  })

  describe('¿me estoy pasando con…?', () => {
    const movements = [['2026-07', 9_000], ['2026-08', 13_000], ['2026-09', 17_000], ['2026-10', 21_000]].flatMap(([m, c]) => [ingreso(`${m}-01`, 50_000), gasto(`${m}-08`, c as number, 'Restaurantes')])
    const d = deps(60_000, { asOf: '2026-10-20', snapshot: snapshot({ config: config(60_000), movements }) })
    const ask = (m: string) => detectCalc(m, undefined, false, [], { movements, asOf: '2026-10-20' })
    it('lo compara con tu media y dice si sube', () => {
      for (const m of ['me estoy pasando con las salidas o q', 'gasto demasiado en restaurantes?', 'he gastado mucho en restaurantes?']) assert.deepEqual(ask(m), [{ herramienta: 'gasto_por_categoria', mes: '2026-10', categoria: 'Restaurantes' }], m)
      const result = runDetected(ask('me estoy pasando con las salidas')[0], d)
      assert.equal(result.resultado.media_de_esos_meses, '130,00 €')
      assert.equal(result.resultado.comparado_con_tu_media, '80,00 € más que tu media.')
      assert.match(String(result.resultado.tendencia), /3 meses seguidos subiendo/)
      assert.ok(isChatToolResults([result]))
      assert.match(withCalcSupport('Un poco, sí.', [result]), /octubre de 2026: 210,00 €\. Los meses anteriores, 130,00 € de media: 80,00 € más/)
    })
    it('sin categoría clara, nada', () => for_none(ask))
  })

  it('si sale del colchón: con cuidado, y dice de dónde y cuánto hay que esperar', () => {
    const { resultado: r } = buy(750)
    assert.notEqual(r.te_lo_puedes_permitir, 'sí')
    assert.match(String((r.por_que as string[])[0]), /colchón/)
    assert.match(String(r.esperando), /Los juntarías en/)
    assert.doesNotMatch(JSON.stringify(r.por_que), /seguirían llegando a tiempo/)
    assert.match(String(runCalc({ herramienta: 'simular', caso: 'invertir_una_vez', importe: 750 }, deps()).resultado.si_lo_haces_hoy), /tirar de tu colchón/)
  })

  it('si no llega: no por ahora', () => assert.equal(buy(5_000).resultado.te_lo_puedes_permitir, 'no por ahora'))

  it('sin dos meses completos no inventa un veredicto', () => {
    const r = buy(20, deps(60_000, { snapshot: snapshot({ config: config(60_000), movements: MOVEMENTS.slice(-3) }) })).resultado
    assert.equal(r.te_lo_puedes_permitir, 'no se sabe todavía')
  })

  it('invertir: lo que pones, el abanico y lo que queda limpio', () => {
    const r = runCalc({ herramienta: 'simular', caso: 'invertir_cada_mes', importe: 50, meses: 240 }, deps()).resultado as Record<string, string>
    const n = (s: string) => Number(/[\d.]+/.exec(s)![0].replace(/\./g, ''))
    assert.equal(r.pondrias, '12.000,00 €')
    assert.ok(n(r.si_va_mal) < n(r.normal_limpio) && n(r.normal_limpio) < n(r.normal) && n(r.normal) < n(r.si_va_bien))
  })

  it('a menos de 3 años avisa de que la bolsa no es para eso', () => {
    assert.match(String(runCalc({ herramienta: 'simular', caso: 'invertir_una_vez', importe: 500, meses: 12 }, deps()).resultado.ojo), /menos de 3 años/)
  })

  it('comparar: coste y si llevan lo mismo', () => {
    const r = runCalc({ herramienta: 'comparar_productos', texto: 'Fidelity MSCI World; Vanguard Global Stock' }, deps()).resultado
    assert.equal((r.comparacion as unknown[]).length, 2)
    assert.match(String((r.que_llevan as string[])[0]), /casi lo mismo/)
    assert.match(String(runCalc({ herramienta: 'comparar_productos', texto: 'Fidelity MSCI World; Vanguard Global Stock' }, deps(60_000, { generic: true })).resultado.aviso), /no está disponible/)
  })

  it('todas caben en lo que admite el servidor', () => {
    for (const caso of ['compra', 'gasto_mensual', 'gastar_menos', 'ingreso_mensual', 'invertir_una_vez', 'invertir_cada_mes', 'ahorrar', 'ahorrar_cada_mes'] as const) assert.ok(isChatToolResults([runCalc({ herramienta: 'simular', caso, importe: 123_456.78 }, deps())]), caso)
    assert.ok(isChatToolResults([runCalc({ herramienta: 'simular', caso: 'prestamo', importe: 20_000, meses: 60, interes: 8.5 }, deps())]))
    assert.ok(isChatToolResults([runCalc({ herramienta: 'comparar_productos', texto: 'Fidelity MSCI World; Vanguard FTSE All-World; iShares Core S&P 500' }, deps())]))
  })
})

describe('lo que el modelo puede pedir', () => {
  it('una simulación necesita caso e importe con sentido', () => {
    for (const bad of [
      { herramienta: 'simular' }, { herramienta: 'simular', caso: 'compra' }, { herramienta: 'simular', caso: 'robar', importe: 10 }, { herramienta: 'simular', caso: 'compra', importe: -5 },
      { herramienta: 'simular', caso: 'compra', importe: '120' }, { herramienta: 'simular', caso: 'prestamo', importe: 900 }, { herramienta: 'simular', caso: 'invertir_cada_mes', importe: 50, meses: 7_000 }, { herramienta: 'comparar_productos' },
    ]) assert.equal(parseToolRequest(bad), null, JSON.stringify(bad))
    assert.deepEqual(parseToolRequest({ herramienta: 'simular', mes: null, categoria: null, texto: null, tipo: null, caso: 'compra', importe: 120, meses: null, interes: null }), { herramienta: 'simular', caso: 'compra', importe: 120 })
  })
})

const chatInput = (message: string, extra: Partial<ChatInput> = {}, d = deps()): ChatInput => ({ context: buildFinancialContext(d.snapshot, TODAY), market: null, conversation: { summary: null, recent: [] }, message, ...extra })
const reply = (text: string): ChatReply => ({ text, confidence: 'media', memoryProposal: null, engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() })
const verdict = (text: string, input: ChatInput) => validateChatReply(reply(text), buildChatGuard(input))
const details = (v: ReturnType<typeof verdict>) => (v.ok ? '' : v.violations.map((x) => x.detail).join(' | '))

describe('la respuesta no contradice la cuenta', () => {
  const yes = chatInput('¿me compro unas zapatillas de 120 €?', { toolResults: [buy(120)] })
  const no = chatInput('¿me compro una moto de 5.000 €?', { toolResults: [buy(5_000)] })

  it('puede citar sus cifras y decir que sí', () => {
    const v = verdict('Sí, te las puedes permitir: te quedarían 760,00 € y seguirías ahorrando 70,00 € al mes. Puedes comprar las zapatillas sin tocar tu colchón.', yes)
    assert.ok(v.ok, details(v))
  })
  it('no puede negar lo que sí cuadra ni dar luz verde a lo que no', () => {
    assert.match(details(verdict('No te las puedes permitir ahora.', yes)), /niega una compra/)
    assert.match(details(verdict('Te la puedes permitir, adelante.', no)), /luz verde/)
    assert.ok(verdict('Todavía no te la puedes permitir: no te llega.', no).ok)
    assert.ok(verdict('Cuando los juntes, puedes comprártela.', no).ok)
  })
  it('lo que daría invertir se cuenta como aproximación, nunca como hecho', () => {
    const mid = (yes.toolResults![0].resultado.si_en_vez_de_comprarlo_lo_inviertes as Record<string, string>).normal
    assert.ok(estimateKeys(yes.toolResults).size > 0)
    assert.match(details(verdict(`Invertidos, en 10 años tendrás ${mid}.`, yes)), /previsión presentada como hecho/)
    const v = verdict(`Invertidos, en 10 años podrían ser unos ${mid}, aunque también puede ir peor.`, yes)
    assert.ok(v.ok, details(v))
  })
  it('una cifra inventada se sigue rechazando', () => assert.match(details(verdict('Te quedarían 777,00 €.', yes)), /cifra no permitida/))
  it('comprar un producto financiero no se cuela por ser «comprar»', () => {
    assert.equal(verdict('Mejor compra acciones con ese dinero.', yes).ok, false)
  })
})

describe('una opinión a secas lleva el porqué de su plan', () => {
  // 280 € ahorrados y −180 € de partida: 100 € de 200 € de colchón.
  const poor = deps(-18_000, { memory: { profileFacts: [{ id: 'h', updatedAt: 1, fact: { kind: 'horizon', value: 'long' } }, { id: 'r', updatedAt: 1, fact: { kind: 'riskAttitude', value: 'balanced' } }] } as unknown as CalcDeps['memory'] })
  const ask = (message: string) => chatInput(message, { generic: true, memory: poor.memory }, poor)
  it('dice qué va antes y, si es muy arriesgado, que lo es', () => {
    const crypto = withReason('Yo no me lanzaría a eso ahora mismo.', ask('mi colega dice q meta todo en cripto q va a subir'))
    assert.match(crypto, /^Yo no me lanzaría a eso ahora mismo\.\n\n«Bitcoin y Ethereum» es de riesgo muy alto/)
    assert.match(crypto, /A tu colchón aún le faltan 100,00 €: unos 2 meses/)
    // Lo que contestó la IA de verdad en las pruebas.
    for (const t of ['Ahora mismo yo priorizaría terminar tu colchón.', 'Ahora mismo, lo más inteligente es priorizar el ahorro para terminar de construir tu colchón.', 'Todavía no es el momento de invertir.']) assert.match(withReason(t, ask('mejor ahorrar o invertir')), /le faltan 100,00 €/, t)
  })
  it('algo muy arriesgado lleva el aviso aunque ya haya explicado otra cosa, y solo una vez', () => {
    const q = ask('mi colega dice q meta todo en cripto q va a subir')
    assert.match(withReason('Yo no lo haría ahora mismo. Primero termina tu fondo de emergencia, al que le faltan 100,00 €.', q), /100,00 €\.\n\n«Bitcoin y Ethereum» es de riesgo muy alto: puedes perder gran parte de lo que pongas\.$/)
    const warned = 'Yo no lo haría: es muy arriesgado y a tu fondo de emergencia le faltan 100,00 €.'
    assert.equal(withReason(warned, q), warned)
  })
  it('si ya lo explica, pregunta o no va de dinero, no se toca', () => {
    for (const [t, m] of [
      ['Yo no lo haría: a tu colchón le faltan 100,00 €.', 'invierto?'], ['Yo preguntaría antes: ¿para cuándo lo quieres?', 'invierto?'], ['Gastaste más en noviembre.', 'gasté más en ropa en octubre o en noviembre?'], ['Yo lo haría.', 'te cambio el nombre?'], ['Un fondo indexado copia a un índice y compra un poco de cada empresa.', 'qué es un fondo indexado'],
    ]) assert.equal(withReason(t, ask(m)), t, t)
  })
  it('el motor lo aplica a lo que contesta la IA', async () => {
    const transport: ChatTransport = { isAvailable: async () => true, ask: async () => reply('Yo no lo haría todavía.') }
    assert.match((await createChatEngine({ transport }).ask(ask('invierto?'))).text, /le faltan 100,00 €/)
  })
})

describe('varias consultas seguidas', () => {
  const month = (mes: string): ChatToolRequest => ({ herramienta: 'resumen_mes', mes })
  const run = (requests: ChatToolRequest[], input = chatInput('¿Gasté más en julio o en agosto?')) => {
    const seen: ChatInput[] = []
    const transport: ChatTransport = {
      isAvailable: async () => true,
      ask: async (i) => {
        seen.push(i)
        const next = requests[seen.length - 1]
        return next && (i.toolsLeft ?? 0) > 0 ? { toolRequest: next } : reply('Listo.')
      },
    }
    return { seen, out: createChatEngine({ transport, runTool: (r) => ({ consulta: r, resultado: { ok: 'sí' } }) }).ask(input) }
  }

  it('encadena dos y acumula los resultados', async () => {
    const { seen, out } = run([month('2026-07'), month('2026-08'), month('2026-06')])
    assert.equal((await out).text, 'Listo.')
    assert.deepEqual(seen.map((i) => [i.toolResults?.length ?? 0, i.toolsLeft]), [[0, 2], [1, 1], [2, 0]])
  })
  it('si repite la misma, ya no puede pedir más', async () => {
    const { seen, out } = run([month('2026-07'), month('2026-07')])
    assert.equal((await out).fallbackReason, undefined)
    assert.deepEqual(seen.map((i) => i.toolsLeft), [2, 1, 0])
  })
  it('las cuentas hechas antes viajan en la primera llamada', async () => {
    const { seen, out } = run([], chatInput('¿me compro unas zapatillas de 120 €?', { toolResults: [buy(120)] }))
    await out
    assert.equal(seen.length, 1)
    assert.equal(seen[0].toolResults?.length, 1)
  })
  it('el servidor no admite más resultados de la cuenta', () => {
    const r = buy(120)
    assert.ok(isChatToolResults(Array(TOOL_LIMITS.MAX_RESULTS).fill(r)))
    assert.equal(isChatToolResults(Array(TOOL_LIMITS.MAX_RESULTS + 1).fill(r)), false)
  })
})

describe('servidor', () => {
  const model = (output: unknown): AxisLanguageModel => ({ id: 'test:mock', available: true, complete: async () => output })
  const wants = { reply: 'Lo calculo.', confidence: 'media', nextStep: null, memoryProposal: null, consulta: { herramienta: 'simular', mes: null, categoria: null, texto: null, tipo: null, caso: 'compra', importe: 120, meses: null, interes: null } }
  it('el modelo puede pedir una cuenta', async () => {
    assert.deepEqual(await chatTurnWithProvider(model(wants), chatInput('¿y las zapatillas?', { toolsLeft: 2 })), { toolRequest: { herramienta: 'simular', caso: 'compra', importe: 120 } })
  })
  it('a un cliente antiguo no se le piden cuentas que no sabe hacer', async () => {
    assert.ok('reply' in (await chatTurnWithProvider(model(wants), chatInput('¿y las zapatillas?'))))
    assert.doesNotMatch(buildChatRequest(chatInput('hola'), { tools: true }).user, /simular/)
  })
  it('con consultas por gastar se ofrecen aunque ya haya resultados; sin ninguna, no', () => {
    const input = chatInput('¿me compro unas zapatillas de 120 €?', { toolResults: [buy(120)] })
    assert.match(buildChatRequest({ ...input, toolsLeft: 1 }, { tools: true }).user, /consultas_disponibles.*queda 1 consulta/)
    assert.doesNotMatch(buildChatRequest({ ...input, toolsLeft: 0 }, { tools: true }).user, /consultas_disponibles/)
  })
  it('a un suscriptor no se le ofrece comparar productos concretos', () => {
    assert.match(buildChatRequest(chatInput('hola', { toolsLeft: 2 }), { tools: true }).user, /comparar_productos/)
    assert.doesNotMatch(buildChatRequest(chatInput('hola', { toolsLeft: 2, generic: true }), { tools: true }).user, /comparar_productos/)
  })
  it('la versión corta (Groq) también lleva la cuenta, y cabe', () => {
    const r = buildChatRequest(chatInput('¿me compro unas zapatillas de 120 €?', { toolResults: [buy(120), buy(300)], toolsLeft: 2 }), { tools: true })
    assert.match(r.compact!.user, /resultados_de_consultas/)
    assert.ok(r.compact!.user.length + r.compact!.system.length < AXIS_AI_LIMITS.MAX_REQUEST_CHARS_BY_PROVIDER.groq!)
  })
})

describe('sin IA', () => {
  it('la cuenta se enseña igual, con las mismas cifras', () => {
    const toolResults = [buy(120)]
    const out = composeLocalReply(chatInput('¿me compro unas zapatillas de 120 €?', { toolResults }), 'offline', NOW)
    assert.match(out.text, /sí lo sé calcular/)
    assert.match(out.text, /¿Te lo puedes permitir\? Sí\./)
    assert.doesNotMatch(calcLocalReply(toolResults), /undefined|\[object/)
    assert.ok(toolResultFigures(toolResults).length > 5)
  })
})
