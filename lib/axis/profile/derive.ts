/**
 * Derivación y reconciliación del perfil (fase 2 · bloque 2). Dos funciones
 * puras y deterministas, con responsabilidades separadas:
 *
 *   deriveProfile(memories)      solo memorias aceptadas → UserProfile.
 *                                No conoce el contexto financiero.
 *   reconcileProfile(profile, ctx)  contrasta el perfil con los datos actuales:
 *                                solo QUITA lo que el contexto invalida
 *                                (prioridades sobre objetivos inexistentes o
 *                                completados). Nunca añade ni cambia hechos.
 *
 * Precedencia: los datos del FinancialContext mandan siempre. El perfil no
 * contiene cifras del contexto; su única cifra (liquidez mínima) es una
 * preferencia declarada, que las reglas usarán como umbral en el bloque 3.
 */
import { isCushionName } from '../../finance/objectives'
import type { AxisMemory, FinancialContext, ProfileFactEntry } from '../types'
import type { UserMemory } from '../chat/types'
import { EMPTY_PROFILE, isValidMemoryFact, MEMORY_FACT_KINDS, RECURRING_INCOME_CATEGORIES, type DroppedPriority, type MemoryFact, type MemoryFactKind, type ProfileConflict, type ReconciledProfile, type UserProfile } from './types'

/** Lo único que la derivación lee de una memoria. */
type FactSource = Pick<UserMemory, 'id' | 'updatedAt' | 'fact'>
type Candidate = { memory: FactSource; fact: MemoryFact }

/** Mismo tope que las memorias guardadas (`CHAT_LIMITS.MAX_MEMORIES`). */
const MAX_PROFILE_FACTS = 30

/** Hechos de perfil de las memorias aceptadas, para enviarlos con `AxisMemory.profileFacts`. */
export function profileFactsOf(memories: UserMemory[]): ProfileFactEntry[] {
  return memories.flatMap(({ id, updatedAt, fact }) => (isValidMemoryFact(fact) ? [{ id, updatedAt, fact }] : []))
}

/**
 * Firma determinista de los hechos de perfil de la memoria: cambia si y solo
 * si cambia lo que `profileFromMemory` puede derivar (alta, edición u olvido
 * de un hecho). No incluye conclusiones ni el texto de las memorias, así que
 * guardar la conclusión de un análisis no la altera y no relanza el análisis.
 * Independiente del orden de entrada.
 */
export function profileSignature(memory: AxisMemory | null | undefined): string {
  const raw: unknown = memory?.profileFacts
  if (!Array.isArray(raw) || raw.length === 0) return ''
  return raw
    .map((e: unknown) => {
      const { id, updatedAt, fact } = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>
      return JSON.stringify([id, updatedAt, fact])
    })
    .sort()
    .join('|')
}

/**
 * Perfil a partir de `memory.profileFacts`. La memoria puede venir del
 * cliente: se descarta cualquier entrada sin id, sin fecha entera o con un
 * hecho inválido, y se acota el número de entradas. Sin hechos → perfil vacío.
 */
export function profileFromMemory(memory: AxisMemory | null | undefined): UserProfile {
  const raw: unknown = memory?.profileFacts
  if (!Array.isArray(raw)) return { sources: {}, conflicts: [] }
  const entries = raw.slice(0, MAX_PROFILE_FACTS).flatMap((e: unknown): FactSource[] => {
    if (typeof e !== 'object' || e === null) return []
    const { id, updatedAt, fact } = e as Record<string, unknown>
    if (typeof id !== 'string' || id.length === 0 || id.length > 64 || !Number.isSafeInteger(updatedAt)) return []
    return isValidMemoryFact(fact) ? [{ id, updatedAt: updatedAt as number, fact }] : []
  })
  return deriveProfile(entries)
}

/** Más reciente primero; a igual `updatedAt`, id lexicográfico ascendente (estable e independiente del orden de entrada). */
const byRecency = (a: Candidate, b: Candidate) => b.memory.updatedAt - a.memory.updatedAt || (a.memory.id < b.memory.id ? -1 : a.memory.id > b.memory.id ? 1 : 0)

/**
 * Perfil a partir de las memorias aceptadas. Solo cuentan las memorias con un
 * hecho estructurado válido (`fact`); el texto libre no aporta nada. Por clase
 * gana la memoria actualizada más recientemente (empate: id); el resto queda
 * en `conflicts`. Los ingresos recurrentes se resuelven igual, pero por
 * categoría: la paga y los regalos conviven. Sin hechos → perfil vacío.
 */
export function deriveProfile(memories: readonly FactSource[]): UserProfile {
  const candidates: Candidate[] = memories.flatMap((memory) => (isValidMemoryFact(memory.fact) ? [{ memory, fact: memory.fact }] : []))
  if (candidates.length === 0) return { sources: {}, conflicts: [] }

  const profile: UserProfile = { sources: {}, conflicts: [] }
  const resolve = (kind: MemoryFactKind, group: Candidate[]) => {
    const ranked = [...group].sort(byRecency)
    const winner = ranked[0]
    if (!winner) return
    if (ranked.length > 1) {
      const conflict: ProfileConflict = { kind, winnerId: winner.memory.id, loserIds: ranked.slice(1).map((c) => c.memory.id) }
      profile.conflicts.push(conflict)
    }
    apply(profile, winner.fact, winner.memory.id)
  }
  for (const kind of MEMORY_FACT_KINDS) {
    const ofKind = candidates.filter((c) => c.fact.kind === kind)
    if (kind !== 'recurringIncome') {
      resolve(kind, ofKind)
      continue
    }
    for (const category of RECURRING_INCOME_CATEGORIES) {
      resolve(kind, ofKind.filter((c) => c.fact.kind === 'recurringIncome' && c.fact.category === category))
    }
  }
  return profile
}

function apply(profile: UserProfile, fact: MemoryFact, sourceId: string): void {
  switch (fact.kind) {
    case 'horizon':
      profile.horizon = fact.value
      profile.sources.horizon = sourceId
      return
    case 'riskAttitude':
      profile.riskAttitude = fact.value
      profile.sources.riskAttitude = sourceId
      return
    case 'minLiquidity':
      profile.minLiquidityCents = fact.cents
      profile.sources.minLiquidityCents = sourceId
      return
    case 'irregularIncome':
      profile.irregularIncome = fact.value
      profile.sources.irregularIncome = sourceId
      return
    case 'priorities':
      profile.priorities = [...fact.objectiveIds]
      profile.sources.priorities = sourceId
      return
    case 'recurringIncome':
      profile.recurringIncomes = [...(profile.recurringIncomes ?? []), { category: fact.category, cents: fact.cents, frequency: fact.frequency, sourceMemoryId: sourceId }]
      return
    case 'adult':
      profile.adult = fact.value
      profile.sources.adult = sourceId
      return
    case 'work':
      profile.work = fact.value
      profile.sources.work = sourceId
      return
    case 'dependents':
      profile.dependents = fact.value
      profile.sources.dependents = sourceId
      return
    case 'investingExperience':
      profile.investingExperience = fact.value
      profile.sources.investingExperience = sourceId
      return
    case 'lossCapacity':
      profile.lossCapacity = fact.value
      profile.sources.lossCapacity = sourceId
      return
    case 'birthDate':
      profile.birthDate = fact.value
      profile.sources.birthDate = sourceId
      return
    case 'spendAtHorizon':
      profile.spendAtHorizon = fact.value
      profile.sources.spendAtHorizon = sourceId
      return
    case 'investAccount':
      profile.investAccount = fact.value
      profile.sources.investAccount = sourceId
      return
    case 'investPlatform':
      profile.investPlatform = fact.value
      profile.sources.investPlatform = sourceId
      return
    case 'worldScope':
      profile.worldScope = fact.value
      profile.sources.worldScope = sourceId
      return
    case 'ethicalInvesting':
      profile.ethicalInvesting = fact.value
      profile.sources.ethicalInvesting = sourceId
      return
    case 'investCap':
      profile.investCapCents = fact.cents
      profile.sources.investCapCents = sourceId
      return
  }
}

/**
 * Contrasta el perfil con los datos actuales. Solo las prioridades dependen
 * del contexto: se conservan las que apuntan a un objetivo existente y no
 * completado; el resto se elimina y se explica en `droppedPriorities`. Si no
 * queda ninguna, el campo desaparece (y su `source`). Idempotente: reconciliar
 * un perfil ya reconciliado devuelve exactamente lo mismo.
 */
export function reconcileProfile(profile: UserProfile | ReconciledProfile, ctx: FinancialContext): ReconciledProfile {
  const previouslyDropped: DroppedPriority[] = 'droppedPriorities' in profile ? profile.droppedPriorities : []
  const byId = new Map(ctx.objectives.map((o) => [o.id, o]))
  const kept: string[] = []
  const dropped: DroppedPriority[] = []
  for (const id of profile.priorities ?? []) {
    const objective = byId.get(id)
    if (!objective) dropped.push({ objectiveId: id, reason: 'missing' })
    else if (objective.completed) dropped.push({ objectiveId: id, reason: 'completed' })
    else kept.push(id)
  }
  const sources = { ...profile.sources }
  const out: ReconciledProfile = {
    ...(profile.horizon !== undefined ? { horizon: profile.horizon } : {}),
    ...(profile.riskAttitude !== undefined ? { riskAttitude: profile.riskAttitude } : {}),
    ...(profile.minLiquidityCents !== undefined ? { minLiquidityCents: profile.minLiquidityCents } : {}),
    ...(profile.irregularIncome !== undefined ? { irregularIncome: profile.irregularIncome } : {}),
    ...(profile.adult !== undefined ? { adult: profile.adult } : {}),
    ...(profile.work !== undefined ? { work: profile.work } : {}),
    ...(profile.dependents !== undefined ? { dependents: profile.dependents } : {}),
    ...(profile.investingExperience !== undefined ? { investingExperience: profile.investingExperience } : {}),
    ...(profile.lossCapacity !== undefined ? { lossCapacity: profile.lossCapacity } : {}),
    ...(profile.birthDate !== undefined ? { birthDate: profile.birthDate } : {}),
    ...(profile.spendAtHorizon !== undefined ? { spendAtHorizon: profile.spendAtHorizon } : {}),
    ...(profile.investAccount !== undefined ? { investAccount: profile.investAccount } : {}),
    ...(profile.investPlatform !== undefined ? { investPlatform: profile.investPlatform } : {}),
    ...(profile.worldScope !== undefined ? { worldScope: profile.worldScope } : {}),
    ...(profile.ethicalInvesting !== undefined ? { ethicalInvesting: profile.ethicalInvesting } : {}),
    ...(profile.investCapCents !== undefined ? { investCapCents: profile.investCapCents } : {}),
    // Un ingreso previsto no depende de los datos actuales: se conserva tal cual (copiado).
    ...(profile.recurringIncomes !== undefined ? { recurringIncomes: profile.recurringIncomes.map((r) => ({ ...r })) } : {}),
    sources,
    conflicts: profile.conflicts.map((c) => ({ ...c, loserIds: [...c.loserIds] })),
    droppedPriorities: [...previouslyDropped, ...dropped],
  }
  if (kept.length > 0) out.priorities = kept
  else delete out.sources.priorities
  // Con fecha de nacimiento, la mayoría de edad sale de ella (2026-12-12): manda sobre «¿Eres mayor de edad?» y cambia sola al cumplir 18.
  if (profile.birthDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(ctx.asOf)) {
    const age = ageOn(profile.birthDate, ctx.asOf)
    out.age = { years: age, adulthoodDate: adulthoodDate(profile.birthDate) }
    out.adult = age >= ADULT_AGE
    if (profile.sources.birthDate) out.sources.adult = profile.sources.birthDate
  }
  // Plazo de lo que se invierte (2026-12-12): si al llegar la fecha gastarás solo una parte (y esa parte ya tiene su
  // objetivo con fecha) o casi nada, el resto no se toca: es largo plazo. Idempotente: no vuelve a cambiarlo.
  const declared = 'declaredHorizon' in profile && profile.declaredHorizon !== undefined ? profile.declaredHorizon : profile.horizon
  if ((declared === 'short' || declared === 'medium') && (profile.spendAtHorizon === 'little' || (profile.spendAtHorizon === 'part' && hasSpendGoal(ctx)))) {
    out.declaredHorizon = declared
    out.horizon = 'long'
  }
  return out
}

/** Mayoría de edad en España. */
export const ADULT_AGE = 18

/** Es menor de edad: por su fecha de nacimiento si la ha dado; si no, por lo que respondió. Sin nada, no. */
export function isMinorOn(profile: Pick<UserProfile, 'birthDate' | 'adult'>, asOf: string): boolean {
  return profile.birthDate !== undefined ? ageOn(profile.birthDate, asOf) < ADULT_AGE : profile.adult === false
}

/** Años cumplidos el día `asOf` (fechas `YYYY-MM-DD`). */
export function ageOn(birthDate: string, asOf: string): number {
  const years = Number(asOf.slice(0, 4)) - Number(birthDate.slice(0, 4))
  return asOf.slice(5) >= birthDate.slice(5) ? years : years - 1
}

/** El día en que cumples 18 (un 29 de febrero, el 1 de marzo si ese año no es bisiesto). */
export function adulthoodDate(birthDate: string): string {
  const y = Number(birthDate.slice(0, 4)) + ADULT_AGE
  const [m, d] = [Number(birthDate.slice(5, 7)), Number(birthDate.slice(8, 10))]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.toISOString().slice(0, 10)
}

/**
 * Objetivo para la parte que gastarás: con fecha, que se gasta en la fecha (no «sigue creciendo»), sin conseguir y que
 * no es el colchón. Con él, lo demás puede invertirse a largo plazo.
 */
export function hasSpendGoal(ctx: Pick<FinancialContext, 'objectives'>): boolean {
  return ctx.objectives.some((o) => o.targetDate !== undefined && o.keepGrowing !== true && o.status !== 'achieved' && !isCushionName(o.name))
}

/** Perfil vacío reconciliado (lo que devuelve `reconcileProfile(EMPTY_PROFILE, ctx)`). */
export const EMPTY_RECONCILED_PROFILE: Readonly<ReconciledProfile> = Object.freeze({ ...EMPTY_PROFILE, droppedPriorities: Object.freeze([]) as unknown as DroppedPriority[] })

export type { MemoryFactKind }
