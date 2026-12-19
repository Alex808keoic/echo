/**
 * Transporte del navegador hacia el servidor de Finax (`/api/axis`).
 *
 * El navegador nunca habla con el proveedor de IA ni conoce su clave: envía
 * el contexto financiero al servidor de la propia app y recibe un análisis.
 */
import type { AITransport } from '../ai-engine'
import type { AxisInput, FinancialContext } from '../types'
import { ecosystemToken } from '../../ecosystem/client'

export const AXIS_API_PATH = '/api/axis'

/**
 * Cabeceras del POST: el servidor pide la sesión de Google y una suscripción (D-036 de AXIS). Sin acceso
 * responde 401/403 sin llamar a la IA, y el cliente sigue con el motor local como ante cualquier fallo.
 */
export async function axisPostHeaders(): Promise<Record<string, string>> {
  const token = await ecosystemToken().catch(() => null)
  return token ? { 'content-type': 'application/json', authorization: `Bearer ${token}` } : { 'content-type': 'application/json' }
}

/**
 * Contexto que viaja al servidor: el `FinancialContext` sin la serie diaria
 * (`flows.history`). El servidor la descarta antes de construir el prompt;
 * enviarla solo engorda el cuerpo (un punto por día con movimientos) y puede
 * superar el límite de 40 000 caracteres. El resto va íntegro; no muta el original.
 */
export function contextForRequest(context: FinancialContext): FinancialContext {
  return { ...context, flows: { ...context.flows, history: [] } }
}

export const browserTransport: AITransport = {
  async isAvailable() {
    const res = await fetch(AXIS_API_PATH, { method: 'GET', cache: 'no-store' })
    if (!res.ok) return false
    const body: unknown = await res.json()
    return typeof body === 'object' && body !== null && (body as { available?: unknown }).available === true
  },

  async analyze(input: AxisInput, signal: AbortSignal) {
    const res = await fetch(AXIS_API_PATH, {
      method: 'POST',
      headers: await axisPostHeaders(),
      body: JSON.stringify({ context: contextForRequest(input.context), market: input.market ?? undefined, memory: input.memory }),
      signal,
    })
    if (!res.ok) throw new Error(`axis api ${res.status}`)
    const body: unknown = await res.json()
    if (typeof body !== 'object' || body === null || !('analysis' in body)) throw new Error('axis api: respuesta sin análisis')
    return (body as { analysis: unknown }).analysis
  },
}
