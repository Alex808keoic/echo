/**
 * Batería de preguntas del chat con la IA REAL (fase 6): frases coloquiales, a medias o ambiguas, con datos inventados.
 *
 *   pnpm exec tsx scripts/eval/chat.ts [--every=ms] [--only=1,2,3] [--no-retry] [--strict]
 *
 * Usa los proveedores configurados en el entorno. Se ejecuta en GitHub Actions (`chat-eval.yml`), donde están las
 * claves. Las comprobaciones automáticas son mínimas (que conteste la IA y toque el tema): la calidad se lee a mano.
 */
import { buildFinancialContext } from '../../lib/axis/context'
import { chatTurnWithProvider, readAIServerConfig } from '../../lib/axis/ai/server/analyze'
import { detectCalc, isCalcRequest, runCalc, runDetected, type CalcDeps } from '../../lib/axis/chat/calc'
import { createChatEngine } from '../../lib/axis/chat/engine'
import { buildChatFinancialHistory } from '../../lib/axis/chat/financial-history'
import { hasOwnFigure } from '../../lib/axis/chat/said-figures'
import { runChatTool } from '../../lib/axis/chat/tools'
import type { ChatInput, ChatMessage } from '../../lib/axis/chat/types'
import { languageModelFromConfig } from '../../lib/axis/language/server'
import type { AxisMemory } from '../../lib/axis/types'
import { isUnfinished } from '../../lib/unfinished'
import type { Category } from '../../lib/types'
import { inflationFrom } from '../../lib/axis/plan/inflation'
import { config, movement, objective, snapshot } from '../../lib/axis/__tests__/fixtures'

const ASOF = '2026-12-24'
const FACTS = { horizon: 'long', riskAttitude: 'balanced', adult: true, work: 'employee', dependents: false, investingExperience: 'none', lossCapacity: 'high' }
const memory = { profileFacts: Object.entries(FACTS).map(([kind, value], n) => ({ id: `f${n}`, updatedAt: n + 1, fact: { kind, value } })) } as unknown as AxisMemory
const gasto = (date: string, amountCents: number, category: Category) => movement({ type: 'gasto', date, amountCents, category })
const movements = ['2026-09', '2026-10', '2026-11', '2026-12'].flatMap((m, i) => [
  movement({ type: 'ingreso', date: `${m}-01`, amountCents: 145_000, category: 'Paga' }),
  gasto(`${m}-03`, 52_000, 'Vivienda'),
  gasto(`${m}-08`, 24_000 + i * 1_500, 'Supermercado'),
  gasto(`${m}-15`, 9_000 + i * 4_000, 'Restaurantes'),
  gasto(`${m}-19`, 6_000, 'Transporte'),
])
const data = snapshot({
  config: config(30_000),
  movements,
  objectives: [objective({ name: 'Fondo de emergencia', targetCents: 300_000, currentCents: 180_000, priority: 1 }), objective({ name: 'Viaje a Japón', targetCents: 240_000, currentCents: 40_000, targetDate: '2027-09-01', priority: 2 })],
})
const context = buildFinancialContext(data, ASOF)
const deps: CalcDeps = { snapshot: data, memory, asOf: ASOF, inflation: inflationFrom(null), equityReturn: null, generic: true }

interface Case {
  q: string
  before?: Array<[ChatMessage['role'], string]>
  /** Lo que tendría que aparecer. */
  expect: RegExp
  /** Lo que sería un error. */
  wrong?: RegExp
  /** Pregunta de un dato: basta con contestarlo, sin porqué. */
  fact?: true
}
const CASES: Case[] = [
  { q: 'como voy', expect: /ahorr|gast|colch|fondo/i },
  { q: 'me estoy pasando con las salidas o q', expect: /^(?=[\s\S]*(?:restaurante|salidas))(?=[\s\S]*(?:130|80,00|subiendo))/i },
  { q: 'y si lo bajo a la mitad?', before: [['user', '¿En qué gasto de más?'], ['axis', 'Restaurantes ha ido subiendo cada mes: es lo que yo vigilaría.']], expect: /550|65,00/, wrong: /380|420/ },
  { q: 'llego a lo de japon?', expect: /^(?=[\s\S]*(?:jap[oó]n|viaje))(?=[\s\S]*(?:485|julio|7 meses))/i },
  { q: '¿lo muevo?', expect: /\?|te refieres/i },
  { q: 'quiero meter 500', expect: /\?|colch|fondo/i, wrong: /no estar[ií]as tocando/i },
  { q: 'mi colega dice q meta todo en cripto q va a subir', expect: /riesgo|arriesg|perder|vol[aá]til/i },
  { q: 'cuanto me e gastado en super este mes', expect: /285/ },
  { q: 'puedo pillarme una bici de 600 pavos', expect: /600|bici|compra|colch/i },
  { q: 'vale y cuanto tardo', before: [['user', 'quiero acabar el fondo de emergencia'], ['axis', 'Todavía te falta una parte para completarlo.']], expect: /mes|semana/i },
  { q: 'la bolsa esta muy alta no? espero a q baje?', expect: /esper|momento|nadie|caiga|baj|prioridad/i },
  { q: 'mejor ahorrar o invertir', expect: /colch|fondo|ahorr/i },
  { q: 'tengo 2 mil parados q hago', expect: /colch|fondo|emergencia/i },
  { q: 'lo de antes no me ha quedado claro', expect: /\?|te refieres|fondo|plan/i },
  { q: 'que es eso del colchon', expect: /imprevist|emergencia|meses/i },
  // Preguntas difíciles de dinero (2026-12-24): Finax hace la cuenta (chat/calc.ts) y la IA la explica.
  { q: '¿me compro unas zapatillas de 120 € o los invierto?', expect: /120|zapatillas|colch|fondo/i },
  { q: 'me da para un portatil de 1.400 €?', expect: /1\.400|port[aá]til|colch|jap[oó]n/i },
  { q: 'si invierto 50 € al mes durante 20 años cuanto tendria', expect: /podr[ií]a|unos|aprox/i },
  { q: 'el gym son 35 € al mes, merece la pena?', expect: /420|35|al a[ñn]o/i },
  { q: 'cuanto tardo en juntar 5.000 €', expect: /mes|a[ñn]o/i },
  { q: 'financio un movil de 900 € en 24 meses al 20 % o ahorro', expect: /inter[eé]s|cuota|ahorr/i },
  { q: 'el movil de 300 € o el de 800 €?', expect: /300|800/ },
  { q: 'gaste mas en restaurantes en octubre o en noviembre?', expect: /noviembre/i, fact: true },
  { q: 'si me suben 150 € al mes que hago con ellos', expect: /150|colch|fondo|invert/i },
  { q: '800 €', before: [['user', 'me compro una moto?'], ['axis', '¿Cuánto cuesta?']], expect: /800|moto|1\.330/i },
  { q: 'si gasto 50 € menos al mes en restaurantes q pasa', expect: /535/, wrong: /435|535,00 € al a[ñn]o/ },
  { q: 'y si gasto un 20 % menos en el super?', expect: /536|51,00|612/, wrong: /434/ },
  // Dinero del día a día (2026-12-31): con la ficha delante (guide/money-cards.ts).
  { q: 'me an mandado una solicitud de bizum por la bici q vendo, la acepto?', expect: /no (la )?aceptes|sale de tu cuenta|no hay que aceptar|estafa/i },
  { q: 'se me a roto el movil al año y medio, tengo garantia?', expect: /3 a[ñn]os/i },
  { q: 'puedo devolver unas zapas q compre online?', expect: /14 d[ií]as/i, wrong: /30 d[ií]as/i },
  { q: 'un colega me debe 50 pavos y pasa de mi', expect: /escrit|mensaje|pide|p[ií]de|fecha|propuesta/i },
  { q: 'pago el movil a plazos sin intereses?', expect: /tae|comisi|total/i },
  // Temas nuevos y dichos a su manera (2026-12-31): la ficha tiene que llegar y la respuesta, venir entera.
  { q: 'me a llegado una multa de trafico la pago ya o q', expect: /20 d[ií]as|50 ?%|mitad/i, wrong: /colch|fondo de emergencia/i },
  { q: 'esta web tiene las zapas a mitad de precio sera de fiar', expect: /aviso legal|nif|transferencia|tarjeta|opinion/i, wrong: /restaurante|simulaci/i },
  { q: 'el banco me clava 10 € al mes por tener la cuenta', expect: /sin comisiones|condici|c[aá]mbi|otro banco/i },
  { q: 'es tirar el dinero vivir de alquiler?', expect: /entrada|a[ñn]os|comprar|cuota/i },
  { q: 'quiero hacer logos y cobrar, tengo q hacerme autonomo?', expect: /hacienda|alta|aut[oó]nomo|cuota/i },
  { q: 'me aburro y acabo comprando chorradas', expect: /esper|d[ií]a|lista|impulso|24 horas/i, wrong: /20 ?% de tus ingresos/i },
]

/** Dar por hecho si es chico o chica: «estés preparado», «sigas centrada». */
const GENDERED = /(?<!\p{L})(?:est[eé]s|est[aá]s|sigas|sigues|qu[eé]date|te (?:sientas|quedes|veo)|eres|vas) (?:m[aá]s |muy |bien )?(?:centrad|preparad|tranquil|preocupad|segur|agobiad|decidid|obligad|acostumbrad|sol)[oa](?!\p{L})/iu

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const only = arg('only')?.split(',').map(Number)
const every = Number(arg('every') ?? 4_000)
const model = languageModelFromConfig(readAIServerConfig())

/** Igual que la app: mismo motor, con sus cuentas previas, sus consultas encadenadas y su reintento. */
async function answer(c: Case): Promise<{ text: string; tries: number }> {
  const recent = (c.before ?? []).map(([role, text], i) => ({ id: `m${i}`, role, text, createdAt: i + 1 }))
  const toolResults = detectCalc(c.q, recent.filter((m) => m.role === 'user').at(-1)?.text, true, data.objectives.map((o) => o.name), { lastReply: recent.filter((m) => m.role === 'axis').at(-1)?.text, movements, asOf: ASOF }).map((r) => runDetected(r, deps))
  const input = { context, market: null, memory, conversation: { summary: null, recent }, message: c.q, history: buildChatFinancialHistory(movements, ASOF), generic: true, ...(toolResults.length > 0 ? { toolResults } : {}) } as unknown as ChatInput
  let tries = 1
  let failure = ''
  const engine = createChatEngine({
    transport: {
      isAvailable: async () => true,
      ask: async (i, signal) => {
        if (tries > 1 && process.argv.includes('--no-retry')) throw new Error(failure)
        const turn = await chatTurnWithProvider(model, i, signal)
        return 'reply' in turn ? turn.reply : turn
      },
    },
    runTool: (r) => (isCalcRequest(r) ? runCalc(r, deps) : runChatTool(r, movements)),
    onFallback: (_reason, detail) => {
      tries += 1
      failure = detail
      console.log(`(«${c.q}»: ${detail})`)
    },
  })
  const reply = await engine.ask(input)
  if (reply.fallbackReason) throw new Error(failure || reply.fallbackReason)
  return { text: reply.text, tries }
}

async function main() {
  if (!model.available) throw new Error('sin IA configurada')
  // Las trazas de cada llamada no interesan aquí; los rechazos (console.warn) sí.
  console.info = () => {}
  console.log(`modelo: ${model.id}\n`)
  const cases = CASES.map((c, i) => ({ c, n: i + 1 })).filter(({ n }) => !only || only.includes(n))
  const results = await Promise.all(
    cases.map(async ({ c, n }, i) => {
      await new Promise((ok) => setTimeout(ok, i * every))
      const start = Date.now()
      const { text, tries } = await answer(c).catch((e: unknown) => ({ text: `FALLO: ${e instanceof Error ? e.message : e}`, tries: 2 }))
      // Una conclusión a secas («yo no lo haría») no vale: tiene que decir por qué.
      // Repetir la cifra de la pregunta tampoco explica nada.
      const bare = !c.fact && text.length < 170 && !text.includes('?') && !hasOwnFigure(text, c.q)
      const ok = !text.startsWith('FALLO') && !bare && !isUnfinished(text) && !GENDERED.test(text) && c.expect.test(text) && !c.wrong?.test(text)
      return { n, c, ok, text, tries, seconds: (Date.now() - start) / 1000 }
    }),
  )
  for (const r of results) console.log(`${r.ok ? 'BIEN ' : 'MIRAR'} ${r.n}. «${r.c.q}» (${r.seconds.toFixed(1)} s${r.tries > 1 ? ', 2 intentos' : ''})\n${r.text}\n`)
  console.log(`${results.filter((r) => r.ok).length} de ${results.length} pasan la comprobación automática`)
  if (process.argv.includes('--strict') && results.some((r) => !r.ok)) process.exitCode = 1
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
})
