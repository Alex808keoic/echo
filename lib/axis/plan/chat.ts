/**
 * Plan de reparto en la conversación (fase 2d). El plan no viaja desde el
 * cliente: se recalcula en cada lado con `decide` sobre el mismo contexto y la
 * misma memoria que ya recibe el chat, así que no sale ningún dato nuevo.
 *
 * - `planForPrompt`: lo que ve el modelo, con los MISMOS textos que la
 *   pantalla «Tu plan» (`describeStep`), para que no haya dos versiones.
 * - `planFigures`: las cifras de esos textos, que el chat puede citar.
 * - `planLocalReply`: el plan en texto, para la respuesta sin IA.
 */
import type { AllowedFigure } from '../core/figures'
import { extractFigures } from '../core/figures'
import type { AxisDecision } from '../types'
import { buildAllocationPlan, type AllocationPlan } from './allocation'
import { describeStep, planDisclaimer } from './describe'
import { stepReasons } from './why'
import { fullWhy, pickProducts, productFacts, productLine, stepPicks, type MixPick, type Product } from '../guide/picks'
import { marketPlanOptions } from './options'
import type { MarketContext } from '../../market/types'

export interface ChatPlan {
  plan: AllocationPlan
  /** Pasos del plan con sus textos, en orden. */
  steps: Array<{ title: string; detail?: string; warning?: string; note?: string; why?: string[]; picks?: MixPick[] }>
}

/** Los productos que propone el plan este mes: el chat puede recomendarlos. */
export const planProducts = ({ steps }: ChatPlan): Product[] => steps.flatMap((s) => (s.picks ?? []).flatMap((p) => pickProducts(p.pick)))

export function chatPlanOf(decision: AxisDecision, market?: MarketContext | null, generic = false): ChatPlan {
  const plan = buildAllocationPlan(decision, { ...marketPlanOptions(market), generic })
  const steps = plan.steps.map((s) => {
    const v = describeStep(s, plan, decision.context.objectives)
    const why = stepReasons(s, plan, decision.profile.fields)
    const picks = stepPicks(s, plan)
    return {
      title: v.title,
      ...(v.detail ? { detail: v.detail } : {}),
      ...(v.warning ? { warning: v.warning } : {}),
      ...(v.note ? { note: v.note } : {}),
      ...(why.length > 0 ? { why } : {}),
      ...(picks.length > 0 ? { picks } : {}),
    }
  })
  return { plan, steps }
}

/** Bloque `plan_de_reparto` del prompt del chat. */
export function planForPrompt({ plan, steps }: ChatPlan) {
  return {
    estado: plan.status === 'ready' ? 'listo' : 'bloqueado',
    ...(plan.monthly ? { ahorro_habitual_al_mes: plan.monthly.savingsCents / 100, gasto_habitual_al_mes: plan.monthly.spendingCents / 100 } : {}),
    // Plan provisional: el ahorro es una previsión con el ingreso fijo declarado, nunca dinero real.
    ...(plan.monthly?.forecast ? { ahorro_es_prevision: true } : {}),
    invierte_este_mes: plan.longTerm.monthlyCents > 0,
    pasos: steps.map((s, i) => ({
      orden: i + 1,
      titulo: s.title,
      ...(s.detail ? { detalle: s.detail } : {}),
      ...(s.warning ? { aviso: s.warning } : {}),
      ...(s.note ? { nota: s.note } : {}),
      // Por qué, con los datos y las respuestas del usuario: el chat lo usa para explicar el plan.
      ...(s.why ? { porque: s.why } : {}),
      // El producto exacto de cada parte (guide/picks.ts): lo elige Finax, nunca el modelo.
      ...(s.picks ? { productos: s.picks.map((p) => ({ para: p.label, nombre: p.pick.main.name, ficha: productFacts(p.pick.main), ...(p.pick.companion ? { junto_con: productLine(p.pick) } : {}), por_que: fullWhy(p.pick), otras_opciones: p.pick.alternatives.map((a) => a.product.name) })) } : {}),
    })),
  }
}

/** Cifras de los textos del plan (las mismas que ve el usuario en «Tu plan»): el chat puede citarlas. */
export function planFigures({ steps }: ChatPlan): AllowedFigure[] {
  const texts = steps.flatMap((s) => [s.title, s.detail ?? '', s.warning ?? '', s.note ?? '', ...(s.why ?? []), ...(s.picks ?? []).flatMap((p) => [fullWhy(p.pick), productLine(p.pick), ...p.pick.alternatives.map((a) => a.why)])])
  return texts.flatMap((t) =>
    extractFigures(t).flatMap((f): AllowedFigure[] => {
      const n = Number(f.key.slice(2))
      if (f.kind === 'money') return [{ key: f.key, kind: 'money', cents: Math.round(n * 100), text: f.raw.trim(), label: 'Plan de reparto', source: 'decision-text' }]
      if (f.kind === 'percent' || f.kind === 'count') return [{ key: f.key, kind: f.kind, value: n, text: f.raw.trim(), label: 'Plan de reparto', source: 'decision-text' }]
      return []
    }),
  )
}

/** Preguntas sobre qué hacer con el dinero: la respuesta local enseña el plan. */
/**
 * Solo las explícitas («mi plan», «¿cuánto invierto?», «¿qué hago con mi
 * dinero?»). Una pregunta sobre el ahorro de un objetivo («¿cuánto tendría que
 * ahorrar al mes?») la responde mejor la lectura de AXIS.
 */
export const PLAN_QUESTION =
  /(?:\b(?:mi|tu|el|este) plan\b|\bplan de reparto\b|\brepart\w*|\binvert\w*|\binviert\w*|\binversi[oó]n\w*|\bfondo de emergencia\b|\brenta (?:fija|variable)\b|\bparte arriesgada\b|\bdinero parado\b|\bdeudas?\b|\bamortiz\w*|\bpr[eé]stamos?\b|\bqu[eé] (?:hago|hacer) con (?:mi |el )?(?:dinero|ahorro)\b|\bd[oó]nde (?:meto|pongo|guardo) (?:mi |el )?(?:dinero|ahorro)\b)/i

/** El plan en texto, para la respuesta sin IA. */
export function planLocalReply({ plan, steps }: ChatPlan): string {
  const lines = steps.map(
    (s, i) => `${i + 1}. ${s.title}.${s.detail ? ` ${s.detail}` : ''}${s.warning ? ` ${s.warning}` : ''}${s.note ? ` ${s.note}` : ''}${s.why ? ` Por qué: ${s.why.join(' ')}` : ''}${s.picks ? ` Qué elegiría: ${s.picks.map((p) => productLine(p.pick)).join('; ')}.` : ''}`,
  )
  return `Tu plan de este mes, según tus datos:\n\n${lines.join('\n')}\n\n${planDisclaimer(plan)}`
}

/** Primeras frases hasta `max` caracteres, sin cortar ninguna a medias. */
export function firstSentences(text: string, max: number): string {
  let out = ''
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    if (out && out.length + s.length + 1 > max) break
    out = out ? `${out} ${s}` : s
  }
  return out
}

/**
 * El mismo plan para el proveedor de respaldo, que admite peticiones más pequeñas: mismos pasos, importes y productos,
 * con cada producto explicado una sola vez y en corto. Con `minimal`, solo títulos, detalles y avisos.
 */
export function planForCompactPrompt(chat: ChatPlan, minimal = false) {
  const plan = planForPrompt(chat)
  const seen = new Set<string>()
  return {
    ...plan,
    pasos: plan.pasos.map(({ porque: _why, nota, productos, ...step }) => ({
      ...step,
      ...(nota && !minimal ? { nota } : {}),
      ...(productos
        ? {
            productos: productos.map(({ por_que, otras_opciones: _others, ...p }) => {
              const known = seen.has(p.nombre)
              seen.add(p.nombre)
              return known ? { para: p.para, nombre: p.nombre } : { ...p, ...(minimal ? {} : { por_que: firstSentences(por_que, 160) }) }
            }),
          }
        : {}),
    })),
  }
}
