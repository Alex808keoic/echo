/** Quien no es el dueño no ve productos exactos, por ningún camino (2026-12-23). */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { buildChatRequest } from '../chat/prompt'
import { composeLocalReply } from '../chat/local-reply'
import { buildChatGuard, validateChatReply } from '../chat/semantic'
import { replaceProducts, stepPicks } from '../guide/picks'
import { PRODUCT_TYPES } from '../guide/products'
import { buildAllocationPlan, planInvestment } from '../plan/allocation'
import { monthChecklist } from '../plan/checklist'
import { planDisclaimer } from '../plan/describe'
import type { ChatInput, ChatReply } from '../chat/types'
import type { AxisMemory } from '../types'
import { config, gasto, movement, objective, snapshot } from './fixtures'

const FACTS = { horizon: 'long', riskAttitude: 'dynamic', adult: true, work: 'employee', dependents: false, investingExperience: 'some', lossCapacity: 'high' }
function input(message: string, generic: boolean, income = 200_000): ChatInput {
  const movements = ['2026-09', '2026-10', '2026-11'].flatMap((m) => [movement({ type: 'ingreso', amountCents: income, date: `${m}-01`, category: 'Paga' }), gasto(`${m}-10`, 120_000)])
  const context = buildFinancialContext(snapshot({ config: config(460_000), movements, objectives: [objective({ name: 'Fondo de emergencia', targetCents: 360_000, priority: 1 })] }), '2026-12-23')
  const memory = { profileFacts: Object.entries(FACTS).map(([kind, value], i) => ({ id: `f${i}`, updatedAt: i + 1, fact: { kind, value } })) } as unknown as AxisMemory
  return { context, memory, conversation: { summary: null, recent: [] }, message, generic }
}
/** Productos con ISIN o de una entidad que nombra un texto. */
const named = (text: string) => {
  const out: string[] = []
  replaceProducts(text, (p) => {
    if (p.isin || p.offer) out.push(p.name)
    return ''
  })
  return out
}
const QUESTIONS = ['¿Qué ETF compro?', '¿Cuál es mi plan?', '¿Qué empresa compro?', '¿Qué cuenta remunerada me recomiendas?', ...PRODUCT_TYPES.map((t) => `¿Qué ${t.name} me recomiendas?`)]
const payloadOf = (i: ChatInput) => {
  const { user } = buildChatRequest(i)
  return user.slice(user.indexOf('{'))
}

describe('sin productos exactos', () => {
  it('ni el prompt ni la respuesta sin IA nombran ninguno; al dueño, sí', () => {
    for (const q of QUESTIONS) for (const income of [200_000, 125_000]) {
      const i = input(q, true, income)
      assert.deepEqual(named(payloadOf(i)), [], `prompt: ${q}`)
      assert.deepEqual(named(composeLocalReply(i, 'offline').text), [], `local: ${q}`)
    }
    assert.ok(named(payloadOf(input('¿Qué ETF compro?', false))).length > 0)
    assert.ok(named(composeLocalReply(input('¿Qué ETF compro?', false), 'offline').text).length > 0)
  })
  it('si la IA nombra uno, la respuesta se rechaza', () => {
    const reply = { text: 'Podrías mirar el Vanguard FTSE All-World UCITS ETF, por ejemplo.', confidence: 'media', memoryProposal: null } as unknown as ChatReply
    const verdict = (i: ChatInput) => validateChatReply(reply, buildChatGuard(i))
    assert.equal(verdict(input('¿Qué ETF compro?', true)).ok, false)
  })
  it('el plan y la lista del mes conservan importes y pierden los nombres', () => {
    const i = input('', true)
    const decision = decide({ context: i.context, memory: i.memory })
    const generic = buildAllocationPlan(decision, { generic: true })
    const full = buildAllocationPlan(decision)
    assert.deepEqual(planInvestment(generic), planInvestment(full))
    assert.ok(planInvestment(full).monthlyCents > 0 && full.steps.some((s) => stepPicks(s, full).length > 0))
    assert.ok(generic.steps.every((s) => stepPicks(s, generic).length === 0))
    const list = monthChecklist(generic, decision.context.objectives)
    assert.ok(list.every((x) => x.product === undefined))
    assert.deepEqual(named(JSON.stringify(list)), [])
    assert.ok(!planDisclaimer(generic).includes('Los productos se eligen'))
  })
})
