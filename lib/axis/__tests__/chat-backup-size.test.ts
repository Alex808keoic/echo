/** El proveedor de respaldo (Groq gratuito) tiene que poder responder: su versión reducida debe caber (2026-12-24). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { AXIS_AI_LIMITS } from '../ai/server/limits'
import { buildChatRequest } from '../chat/prompt'
import { requestChars } from '../language/model'
import type { AxisMemory } from '../types'
import { config, movement, objective, snapshot } from './fixtures'

const FACTS = { horizon: 'medium', riskAttitude: 'balanced', adult: false, birthDate: '2011-06-29', work: 'student', dependents: false, investingExperience: 'none', lossCapacity: 'high' }
const memory = { profileFacts: Object.entries(FACTS).map(([kind, value], n) => ({ id: `f${n}`, updatedAt: n + 1, fact: { kind, value } })) } as unknown as AxisMemory
const movements = ['2026-10', '2026-11', '2026-12'].flatMap((m) => [movement({ type: 'ingreso', date: `${m}-01`, amountCents: 3_500, category: 'Paga' }), movement({ type: 'gasto', date: `${m}-10`, amountCents: 2_600, category: 'Supermercado' })])
// Con dinero sin destino y dos fondos: el plan más largo que ve la IA.
const context = buildFinancialContext(snapshot({ config: config(105_400), movements, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 28_200, priority: 1 })] }), '2026-12-24')
const recent = ['user', 'assistant', 'user', 'assistant'].map((role, i) => ({ id: `m${i}`, role, text: 'Texto de una conversación normal. '.repeat(6), createdAt: i }))
const request = (message: string, generic = false) => buildChatRequest({ context, market: null, memory, conversation: { summary: null, recent }, message, generic } as never, { tools: true })

describe('la petición de reserva cabe en Groq', () => {
  for (const q of ['hola', '¿Cuánto he gastado este mes?', '¿Dónde invierto 100 €?', '¿ETF, fondo indexado, bonos o acciones?', 'Pondré 50 € en gastos, 282 € de colchón, 650 € en un fondo indexado y 100 € en acciones, ¿no?'])
    for (const generic of [false, true])
      it(`${q.slice(0, 40)}${generic ? ' (suscriptor)' : ''}`, () => {
        const size = requestChars(request(q, generic).compact!)
        assert.ok(size <= AXIS_AI_LIMITS.MAX_REQUEST_CHARS_BY_PROVIDER.groq!, `${size}`)
      })
  it('conserva los pasos, los importes y los productos del plan', () => {
    const parse = (u: string) => JSON.parse(u.slice(u.indexOf('{'))).datos_actuales.plan_de_reparto.pasos as Array<{ titulo: string; detalle?: string; productos?: Array<{ nombre: string }> }>
    const r = request('¿Dónde invierto 100 €?')
    const pick = (u: string) => parse(u).map((p) => [p.titulo, p.detalle, p.productos?.map((x) => x.nombre)])
    assert.deepEqual(pick(r.compact!.user), pick(r.user))
  })
})
