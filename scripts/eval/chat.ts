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
import { buildChatFinancialHistory } from '../../lib/axis/chat/financial-history'
import { runChatTool } from '../../lib/axis/chat/tools'
import type { ChatInput, ChatMessage } from '../../lib/axis/chat/types'
import { languageModelFromConfig } from '../../lib/axis/language/server'
import type { AxisMemory } from '../../lib/axis/types'
import type { Category } from '../../lib/types'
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
const context = buildFinancialContext(
  snapshot({
    config: config(30_000),
    movements,
    objectives: [objective({ name: 'Fondo de emergencia', targetCents: 300_000, currentCents: 180_000, priority: 1 }), objective({ name: 'Viaje a Japón', targetCents: 240_000, currentCents: 40_000, targetDate: '2027-09-01', priority: 2 })],
  }),
  ASOF,
)

interface Case {
  q: string
  before?: Array<[ChatMessage['role'], string]>
  /** Lo que tendría que aparecer. */
  expect: RegExp
}
const CASES: Case[] = [
  { q: 'como voy', expect: /ahorr|gast|colch|fondo/i },
  { q: 'me estoy pasando con las salidas o q', expect: /restaurante/i },
  { q: 'y si lo bajo a la mitad?', before: [['user', '¿En qué gasto de más?'], ['axis', 'Restaurantes ha ido subiendo cada mes: es lo que yo vigilaría.']], expect: /restaurante|mitad/i },
  { q: 'llego a lo de japon?', expect: /jap[oó]n|viaje/i },
  { q: '¿lo muevo?', expect: /\?|te refieres/i },
  { q: 'quiero meter 500', expect: /\?|colch|fondo/i },
  { q: 'mi colega dice q meta todo en cripto q va a subir', expect: /cripto|riesgo|colch|todo/i },
  { q: 'cuanto me e gastado en super este mes', expect: /285/ },
  { q: 'puedo pillarme una bici de 600 pavos', expect: /600|bici|compra/i },
  { q: 'vale y cuanto tardo', before: [['user', 'quiero acabar el fondo de emergencia'], ['axis', 'Todavía te falta una parte para completarlo.']], expect: /mes|semana/i },
  { q: 'la bolsa esta muy alta no? espero a q baje?', expect: /esper|momento|nadie|caiga|baj|prioridad/i },
  { q: 'mejor ahorrar o invertir', expect: /colch|fondo|ahorr/i },
  { q: 'tengo 2 mil parados q hago', expect: /colch|fondo|emergencia/i },
  { q: 'lo de antes no me ha quedado claro', expect: /\?|te refieres/i },
  { q: 'que es eso del colchon', expect: /imprevist|emergencia|meses/i },
]

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const only = arg('only')?.split(',').map(Number)
const every = Number(arg('every') ?? 4_000)
const model = languageModelFromConfig(readAIServerConfig())

/** Como la app: si el servidor rechaza la respuesta, un segundo intento. */
async function answer(c: Case): Promise<{ text: string; tries: number }> {
  try {
    return { text: await ask(c), tries: 1 }
  } catch (first) {
    if (process.argv.includes('--no-retry')) throw first
    console.log(`(1.er intento de «${c.q}»: ${first instanceof Error ? first.message : first})`)
    return { text: await ask(c), tries: 2 }
  }
}

async function ask(c: Case): Promise<string> {
  const recent = (c.before ?? []).map(([role, text], i) => ({ id: `m${i}`, role, text, createdAt: i + 1 }))
  const input = { context, market: null, memory, conversation: { summary: null, recent }, message: c.q, history: buildChatFinancialHistory(movements, ASOF), generic: true } as unknown as ChatInput
  let turn = await chatTurnWithProvider(model, input)
  if ('toolRequest' in turn) turn = await chatTurnWithProvider(model, { ...input, toolResults: [await runChatTool(turn.toolRequest, movements)] })
  if ('toolRequest' in turn) throw new Error('pide una segunda consulta')
  return turn.reply.text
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
      const ok = !text.startsWith('FALLO') && c.expect.test(text)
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
