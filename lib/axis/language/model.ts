/**
 * Modelo de lenguaje de AXIS.
 *
 * AXIS no es Gemini: Gemini (o Groq, o Cloudflare, o ninguno) es un motor
 * lingüístico intercambiable. Esta interfaz es lo único que el resto de AXIS
 * conoce de él: recibe una petición ya preparada (instrucciones, contexto,
 * esquema) y devuelve la salida cruda, que siempre se valida después. Nunca
 * decide: la decisión (`AxisDecision`) se toma antes y sin él.
 *
 * Implementaciones: `fromProvider` (envuelve los proveedores existentes sin
 * modificarlos), `fallbackChain` (varios proveedores en orden, con un plazo
 * total compartido) y `noModel` (sin modelo: AXIS responde en local).
 */
import type { MarketAIProvider } from '../../ai/providers/types'
import { AIProviderError, type AIProvider, type AIRequest, type ProviderDiagnostics } from '../ai/provider'

/** Resultado de un intento contra un proveedor concreto. Solo para logs: sin textos ni claves. */
export interface AttemptReport {
  /** `proveedor:modelo` del intento. */
  model: string
  /** 1 = proveedor principal; 2 o más = fallback. */
  attempt: number
  /** `skipped`: no se intentó porque no quedaba tiempo en el plazo de la cadena. */
  outcome: 'ok' | 'error' | 'skipped'
  maxOutputTokens: number
  errorKind?: string
  diagnostics: ProviderDiagnostics
}

export interface LanguageOptions {
  maxOutputTokens: number
  signal?: AbortSignal
  /** Recibe un informe por cada intento contra un proveedor (uso de tokens, motivo de fin, límites, error). Solo para logs. */
  onAttempt?: (report: AttemptReport) => void
  /**
   * Validación de AXIS sobre la salida de CADA intento (`modelId`: quién la dio). Devuelve lo que
   * `complete` entrega en lugar de la salida cruda; si lanza un `malformed`, en una cadena se prueba el
   * siguiente proveedor. Sin ella, la salida cruda (la validación queda para después de la cadena).
   */
  accept?: (raw: unknown, modelId: string) => unknown | Promise<unknown>
  /** Plazo total de una cadena para esta llamada; sin él, el de la cadena. */
  deadlineMs?: number
}

export interface AxisLanguageModel {
  /** Identificador legible (`proveedor:modelo` o `none`), para diagnósticos; nunca secretos. */
  readonly id: string
  /** `false` en `noModel`: no se hace ninguna llamada. */
  readonly available: boolean
  /** Tope de salida propio del proveedor; si existe, sustituye al que pida el llamador. */
  readonly maxOutputTokens?: number
  /** Tamaño máximo de petición (instrucciones + datos + esquema, en caracteres) que admite; sin él, cualquiera. */
  readonly maxRequestChars?: number
  /** Devuelve la salida cruda del modelo (JSON parseado) o lanza `AIProviderError`. */
  complete(request: AIRequest, options: LanguageOptions): Promise<unknown>
}

/** Tipo de error apto para logs: la clase del `AIProviderError` o el nombre del error. */
export function errorKindOf(error: unknown): string {
  return error instanceof AIProviderError ? error.kind : error instanceof Error ? error.name : 'unknown'
}

/** Envuelve un proveedor existente (Gemini, Groq, Cloudflare, mock) sin tocarlo. */
export function fromProvider(provider: AIProvider | MarketAIProvider, opts: { maxOutputTokens?: number; maxRequestChars?: number } = {}): AxisLanguageModel {
  return {
    id: provider.id,
    available: true,
    maxOutputTokens: opts.maxOutputTokens,
    ...(opts.maxRequestChars !== undefined ? { maxRequestChars: opts.maxRequestChars } : {}),
    async complete(request, options) {
      const maxOutputTokens = opts.maxOutputTokens ?? options.maxOutputTokens
      const report = (r: Pick<AttemptReport, 'outcome' | 'errorKind' | 'diagnostics'>) => options.onAttempt?.({ model: provider.id, attempt: 1, maxOutputTokens, ...r })
      try {
        if ('completeWithUsage' in provider) {
          const c = await provider.completeWithUsage(request, { maxOutputTokens, signal: options.signal })
          report({ outcome: 'ok', diagnostics: c.diagnostics ?? {} })
          return options.accept ? await acceptOrReject(options.accept, c.output, provider.id) : c.output
        }
        const output = await provider.complete(request, options.signal)
        report({ outcome: 'ok', diagnostics: {} })
        return options.accept ? await acceptOrReject(options.accept, output, provider.id) : output
      } catch (error) {
        // Un rechazo de la validación ya se informó como intento correcto: no se cuenta dos veces.
        if (error instanceof AxisRejection) throw error.cause

        report({ outcome: 'error', errorKind: errorKindOf(error), diagnostics: error instanceof AIProviderError ? (error.diagnostics ?? {}) : {} })
        throw error
      }
    },
  }
}

async function acceptOrReject(accept: NonNullable<LanguageOptions['accept']>, raw: unknown, modelId: string): Promise<unknown> {
  try {
    return await accept(raw, modelId)
  } catch (error) {
    throw new AxisRejection(error)
  }
}

/** Envuelve el error de `accept` para distinguirlo de un fallo del proveedor dentro de `fromProvider`. */
class AxisRejection extends Error {
  constructor(readonly cause: unknown) {
    super('rechazo de la validación de AXIS')
  }
}

/** Sin modelo de lenguaje: cualquier intento de usarlo falla como «no disponible». */
export const noModel: AxisLanguageModel = {
  id: 'none',
  available: false,
  complete: () => Promise.reject(new AIProviderError('unavailable', 'sin modelo de lenguaje configurado')),
}

/** Acepta un modelo ya envuelto o un proveedor crudo (compatibilidad con el código existente). */
export function asLanguageModel(model: AxisLanguageModel | AIProvider | MarketAIProvider): AxisLanguageModel {
  return 'available' in model ? model : fromProvider(model)
}

/* ---------------------------- cadena de fallback ---------------------------- */

/**
 * ¿Es un fallo DEL PROVEEDOR, que justifica probar el siguiente? Sí: límite
 * (429), timeout, error de red, 5xx, respuesta vacía, truncada o que no es
 * JSON (`malformed`) y credenciales rechazadas (401/403: el token de ESE
 * proveedor está mal o caducado; el siguiente tiene las suyas). No: otros
 * 4xx (petición o modelo erróneos: el siguiente no lo arreglaría) y negativas.
 * Con `accept` (el chat), una respuesta que la validación de AXIS rechaza
 * (`malformed`) también pasa al siguiente proveedor. Sin `accept` (el
 * análisis), la validación semántica ocurre DESPUÉS de la cadena, así que un
 * rechazo de Decision First nunca llega aquí: va directo al motor local.
 */
export function isProviderFailure(error: unknown): boolean {
  if (!(error instanceof AIProviderError)) return false
  switch (error.kind) {
    case 'rate-limit':
    case 'timeout':
    case 'malformed':
    case 'unavailable':
      return true
    case 'http': {
      const status = error.diagnostics?.status
      return status === undefined || status >= 500
    }
    default:
      return false
  }
}

/** Si todos los intentos fueron 429, un 429 (el cliente dice «sin cupo»); si no, el último fallo que no lo fue. */
function finalError(errors: unknown[]): unknown {
  const notRateLimit = [...errors].reverse().find((e) => !(e instanceof AIProviderError && e.kind === 'rate-limit'))
  return notRateLimit ?? errors[errors.length - 1]
}

/** Tamaño de una petición en caracteres: instrucciones, datos y esquema. */
export function requestChars(request: AIRequest): number {
  return request.system.length + request.user.length + JSON.stringify(request.schema).length
}

export interface ChainTiming {
  /** Plazo total de la cadena, en ms. */
  deadlineMs: number
  /** Tiempo reservado para cada proveedor posterior al que se está probando. */
  reserveMs: number
  /** Tiempo mínimo restante para empezar otro intento. */
  minAttemptMs: number
}

/**
 * Varios modelos en orden (principal → fallback) con un plazo total
 * compartido. Cada intento recibe el tiempo restante menos la reserva del
 * siguiente (una sola: un tercero no le quita tiempo al principal); si el anterior falla por un fallo del proveedor
 * (`isProviderFailure`) y queda tiempo, se prueba el siguiente. Cualquier
 * otro error, o que el llamador cancele, termina la cadena. Si todos
 * fallan, el error llega a la ruta y el cliente responde con el motor local.
 */
export function fallbackChain(models: AxisLanguageModel[], timing: ChainTiming): AxisLanguageModel {
  const usable = models.filter((m) => m.available)
  if (usable.length === 0) return noModel
  if (usable.length === 1) return usable[0]
  return {
    id: usable.map((m) => m.id).join(' > '),
    available: true,
    async complete(request, options) {
      const deadline = Date.now() + (options.deadlineMs ?? timing.deadlineMs)
      const errors: unknown[] = []
      // Un proveedor que no admite una petición tan grande no se intenta ni se le reserva tiempo: el plazo
      // entero va a los que sí (Groq gratuito responde 413 a lo que no cabe en su cupo por minuto).
      // Si la completa no cabe pero hay versión reducida que sí (`compact`), ese proveedor recibe la reducida.
      const size = requestChars(request)
      const compactSize = request.compact ? requestChars(request.compact) : Infinity
      const requestFor = (m: AxisLanguageModel): AIRequest | null =>
        m.maxRequestChars === undefined || size <= m.maxRequestChars ? request : request.compact && compactSize <= m.maxRequestChars ? request.compact : null
      const fitting = usable.filter((m) => requestFor(m) !== null)
      const order = fitting.length > 0 ? fitting : usable
      for (const model of usable) {
        if (order.includes(model)) continue
        options.onAttempt?.({ model: model.id, attempt: usable.indexOf(model) + 1, outcome: 'skipped', maxOutputTokens: model.maxOutputTokens ?? options.maxOutputTokens, errorKind: 'too-large', diagnostics: {} })
      }
      for (let i = 0; i < order.length; i++) {
        const model = order[i]
        const attempt = usable.indexOf(model) + 1
        const later = order.length - (i + 1)
        const remaining = deadline - Date.now()
        if (i > 0 && remaining < timing.minAttemptMs) {
          options.onAttempt?.({ model: model.id, attempt, outcome: 'skipped', maxOutputTokens: model.maxOutputTokens ?? options.maxOutputTokens, errorKind: 'deadline', diagnostics: {} })
          break
        }
        const budget = Math.min(remaining, Math.max(remaining - Math.min(later, 1) * timing.reserveMs, timing.minAttemptMs))
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), budget)
        const onAbort = () => controller.abort()
        if (options.signal?.aborted) controller.abort()
        options.signal?.addEventListener('abort', onAbort)
        try {
          return await model.complete(requestFor(model) ?? request, { ...options, signal: controller.signal, onAttempt: (r) => options.onAttempt?.({ ...r, attempt }) })
        } catch (error) {
          if (options.signal?.aborted || !isProviderFailure(error)) throw error
          errors.push(error)
        } finally {
          clearTimeout(timer)
          options.signal?.removeEventListener('abort', onAbort)
        }
      }
      throw finalError(errors)
    },
  }
}
