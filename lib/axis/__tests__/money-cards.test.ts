/** Fichas del dinero de cada día (2026-12-31): salen con su pregunta, no con otras, y contestan también sin IA. */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AI_ENGINE_INFO } from '../ai-engine'
import { AXIS_AI_LIMITS } from '../ai/server/limits'
import { composeLocalReply } from '../chat/local-reply'
import { buildChatRequest } from '../chat/prompt'
import { buildChatGuard, validateChatReply } from '../chat/semantic'
import type { ChatInput } from '../chat/types'
import { parseChatReply } from '../chat/validate'
import { buildFinancialContext } from '../context'
import { chatMoneyCards, MAX_MONEY_CARDS, MONEY_CARDS, moneyCardsFor, moneyCandidates } from '../guide/money-cards'
import { MONEY_ASKS } from '../guide/money-asks'
import { CUSHION_OBJECTIVE_NAME } from '../plan/allocation'
import { config, gasto, ingreso, NOW, objective, snapshot, TODAY } from './fixtures'

/** Una pregunta de verdad por ficha, escrita como se escribe en el móvil. */
const QUESTIONS: Record<string, string> = {
  bizum: 'me ha llegado una solicitud de bizum de uno que me compra la bici, la acepto?',
  'banco-falso': 'me ha llegado un sms del banco con un enlace',
  'cargo-raro': 'tengo un cargo de 30 € que no reconozco',
  'dinero-facil': 'un chico me ofrece un curso de trading con cuenta fondeada',
  apuestas: 'he perdido 40 € en apuestas deportivas, como los recupero',
  trading: '¿merece la pena hacer trading?',
  'vender-usado': 'quiero vender ropa que no uso',
  'segunda-mano': '¿me fío de wallapop para un móvil?',
  devolver: 'puedo devolver unas zapatillas que compré online?',
  garantia: 'se me ha roto el portátil al año, qué hago',
  rebajas: 'merece la pena esperar al black friday?',
  suscripciones: 'tengo mil suscripciones',
  impulso: 'no puedo parar de comprar tonterías',
  revolving: 'qué es una tarjeta revolving',
  'tarjeta-credito': '¿crédito o débito?',
  'a-plazos': 'lo pago a plazos sin intereses?',
  tae: 'qué diferencia hay entre tin y tae',
  prestar: 'un amigo me debe 50 € y no me los devuelve',
  deudas: '¿qué deuda pago primero?',
  'trabajar-menor': 'tengo 15 años, puedo trabajar en verano?',
  'primer-sueldo': 'voy a cobrar mi primer sueldo',
  nomina: 'no entiendo mi nómina',
  paro: 'me han despedido, y ahora qué',
  'ganar-mas': '¿cómo puedo ganar más dinero?',
  renta: '¿tengo que hacer la declaración de la renta?',
  alquiler: 'qué fianza me pueden pedir por un piso',
  hipoteca: 'cuánto me deja el banco para una hipoteca',
  coche: 'cuánto cuesta mantener un coche',
  seguros: '¿merece la pena un seguro del móvil?',
  recibos: 'cómo bajo la factura de la luz',
  'pagar-fuera': '¿dónde es mejor cambiar dinero para el viaje?',
  'gastos-anuales': 'cuánto me gasto en regalos de navidad?',
  'gastos-a-medias': 'cómo dividir gastos con mis compañeros de piso',
  agobio: 'me agobia mirar las cuentas',
  presupuesto: '¿cómo hago un presupuesto?',
  'ahorrar-mas': '¿cómo puedo ahorrar más?',
  inflacion: 'qué es la inflación',
  'interes-compuesto': 'qué es el interés compuesto',
  'cuenta-menor': '¿cómo abro una cuenta siendo menor?',
  'barato-o-caro': 'el movil de 300 € o el de 800 €?',
  colchon: 'que es eso del colchon',
  autonomo: '¿cuánto paga un autónomo al empezar?',
  becas: '¿cómo pido una beca?',
  multa: 'me han puesto una multa, ¿la pago ya?',
  'web-fiable': '¿cómo sé si una tienda online es de fiar?',
  'alquilar-o-comprar': '¿es mejor alquilar o comprar?',
  'comisiones-banco': 'el banco me cobra comisiones',
}

const movements = [
  ...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)]),
  ingreso('2026-09-01', 200_000),
  gasto('2026-09-05', 50_000),
]
const net = movements.reduce((t, m) => t + (m.type === 'ingreso' ? m.amountCents : -m.amountCents), 0)
const context = buildFinancialContext(snapshot({ config: config(800_000 - net), movements, objectives: [objective({ name: CUSHION_OBJECTIVE_NAME, targetCents: 300_000, priority: 1 })] }), TODAY)
const input = (message: string, before: string[] = []): ChatInput => ({
  context, market: null, message,
  conversation: { summary: null, recent: before.map((text) => ({ role: 'user' as const, text })) },
})
const verdict = (text: string, i: ChatInput) =>
  validateChatReply(parseChatReply({ reply: text, confidence: 'media', nextStep: null, memoryProposal: null, engine: AI_ENGINE_INFO, generatedAt: NOW.toISOString() }), buildChatGuard(i))

/**
 * Preguntas que NO se usaron para ajustar los ejemplos, escritas con prisa y a su manera. Miden si la IA recibe la
 * ficha buena cuando nadie ha previsto la frase. Si alguna falla, no se copia a los ejemplos: dejaría de medir.
 * El 31-12-2026, antes de los ejemplos, llegaban 3 de 24; ahora, 18 de 24.
 */
const UNSEEN: ReadonlyArray<readonly [string, string]> = [
  ['el cajero de paris me ha cobrado 7 euros', 'pagar-fuera'],
  ['mi compañero de piso no suelta un duro', 'gastos-a-medias'],
  ['me salen anuncios de elon musk para invertir', 'dinero-facil'],
  ['pedi unas botas y me han llegado rotas', 'devolver,garantia'],
  ['me renuevan el gimnasio solo', 'suscripciones'],
  ['para un piso de 200 mil cuanto necesito', 'hipoteca'],
  ['puedo currar de socorrista con 17', 'trabajar-menor'],
  ['cobro 1300 y me llegan 1100', 'nomina'],
  ['me sale a pagar hacienda', 'renta'],
  ['no se en q se me va la pasta', 'ahorrar-mas,presupuesto'],
  ['vi unas nike y las compre sin pensarlo', 'impulso'],
  ['hago dibujos por encargo, tengo q declararlo?', 'autonomo'],
  ['me piden el dni por wasap para alquilar un piso', 'dinero-facil,alquiler,banco-falso'],
  ['tengo q pagar la matricula y no me llega', 'becas'],
  ['aparque en zona azul y me han puesto un papelito', 'multa'],
  ['la pagina tiene zapatillas a 20 euros, me fio?', 'web-fiable'],
  ['se me ha caido el movil al agua, lo cubre?', 'garantia,seguros'],
  ['me compensa sacarme el coche ya', 'coche'],
  ['mi tio dice q me deja 1000 y se los devuelvo', 'prestar,deudas'],
  ['q pasa si pago la tarjeta poco a poco', 'revolving,tarjeta-credito'],
  ['me aburro y me pongo a mirar vinted', 'impulso'],
  ['en el super me gasto una barbaridad', 'ahorrar-mas,presupuesto'],
  ['con mi primera paga q hago', 'primer-sueldo,presupuesto'],
  ['meter 20 al mes desde ya sirve?', 'interes-compuesto'],
]

describe('fichas del día a día', () => {
  it('la IA recibe la buena también con frases que nadie previó', () => {
    const got = UNSEEN.filter(([text, ids]) => moneyCandidates(text).some((c) => ids.split(',').includes(c.id)))
    assert.ok(got.length >= 17, `${got.length} de ${UNSEEN.length}`)
  })
  it('todas tienen ejemplos, y ninguno es de una ficha que no existe', () => {
    assert.deepEqual(Object.keys(MONEY_ASKS).sort(), MONEY_CARDS.map((c) => c.id).sort())
    for (const [id, asks] of Object.entries(MONEY_ASKS)) assert.ok(asks.length >= 4, id)
  })
  it('cada ficha es la primera en salir con su pregunta', () => {
    assert.deepEqual(Object.keys(QUESTIONS).sort(), MONEY_CARDS.map((c) => c.id).sort())
    for (const [id, q] of Object.entries(QUESTIONS)) assert.equal(moneyCardsFor(q)[0]?.id, id, q)
  })
  it('cortas, sin marcar género ni recomendar un producto', () => {
    for (const c of MONEY_CARDS) {
      assert.ok(c.text.length <= 440, `${c.id}: ${c.text.length}`)
      assert.doesNotMatch(c.text, /[!¡]|\b(?:tranquil|segur|preocupad|agobiad)[oa] (?:de|por|con)\b/i, c.id)
    }
  })
  it('la IA puede decir cada ficha: pasa la misma validación que sus respuestas, con sus cifras', () => {
    for (const c of MONEY_CARDS) {
      const v = verdict(c.text, input(QUESTIONS[c.id]))
      assert.ok(v.ok, `${c.id}: ${JSON.stringify(v)}`)
    }
  })
  it('un plazo o un tope que no está en la ficha, no', () => {
    assert.equal(verdict('Tienes 45 días para devolverlo.', input(QUESTIONS.devolver)).ok, false)
    assert.equal(verdict('Como mucho pierdes 150 €.', input(QUESTIONS['cargo-raro'])).ok, false)
    assert.equal(verdict('Tiene 5 años de garantía.', input(QUESTIONS.garantia)).ok, false)
    // Un plazo corriente sigue pasando.
    assert.ok(verdict('Apúntalo y en 5 días míralo otra vez.', input(QUESTIONS.garantia)).ok)
  })
  it('no salta con lo corriente', () => {
    for (const q of [
      '¿cómo voy este mes?', '¿cuánto he gastado en restaurantes?', '¿en qué invierto?', '¿qué es un ETF?', 'apuesto por ahorrar', '¿es seguro un depósito?',
      '¿llego a mi objetivo?', 'hola', '¿qué fondo compro?', 'gracias', '¿me cubre el fondo de garantía de depósitos?', '¿qué comisión tiene este fondo?',
    ]) assert.deepEqual(moneyCardsFor(q).map((c) => c.id), [], q)
  })
  it('dos como mucho, y una pregunta corta sigue con el tema de antes', () => {
    for (const q of Object.values(QUESTIONS)) assert.ok(moneyCardsFor(q).length <= MAX_MONEY_CARDS)
    assert.equal(chatMoneyCards(input('¿y si ya la he aceptado?', [QUESTIONS.bizum]))[0]?.id, 'bizum')
    assert.deepEqual(chatMoneyCards(input('¿cómo voy?')), [])
  })
})

describe('en el chat', () => {
  it('el modelo recibe la ficha, también en la versión reducida, que sigue cabiendo en Groq', () => {
    for (const q of Object.values(QUESTIONS)) {
      const r = buildChatRequest(input(q))
      assert.match(r.user, /"lo_que_sabe_un_experto"/, q)
      assert.match(r.compact!.user, /"lo_que_sabe_un_experto"/, q)
      const size = r.compact!.system.length + r.compact!.user.length + JSON.stringify(r.compact!.schema).length
      assert.ok(size <= AXIS_AI_LIMITS.MAX_REQUEST_CHARS_BY_PROVIDER.groq!, `${q}: ${size}`)
    }
    assert.doesNotMatch(buildChatRequest(input('¿cómo voy este mes?')).user, /lo_que_sabe_un_experto/)
  })
  it('sin IA, contesta la ficha en vez de una lectura general', () => {
    const say = (q: string) => composeLocalReply(input(q), 'unavailable', NOW).text
    assert.match(say(QUESTIONS.garantia), /3 años de garantía legal/)
    assert.match(say(QUESTIONS['ahorrar-mas']), /el día que entra el dinero/)
    assert.doesNotMatch(say('¿cómo voy este mes?'), /esto sí lo sé/)
  })
  it('un aviso va antes que la guía: «me ofrecen ganar dinero seguro con cripto»', () => {
    assert.match(composeLocalReply(input('me ofrecen ganancias garantizadas con cripto'), 'offline', NOW).text, /forma de una estafa/)
  })
})
