/**
 * «Tu decisión del mes»: el plan convertido en una lista corta de cosas
 * concretas que hacer, con importes, en el mismo orden que «Tu plan». Pura:
 * sale solo del plan. Los ids son estables dentro del mes (por paso y por
 * tipo de inversión), para que lo marcado siga marcado aunque cambie un importe.
 */
import { formatCents } from '../../money'
import type { ObjectiveContext } from '../types'
import { CUSHION_OBJECTIVE_NAME, EXTRAS_MIN_CENTS, type AllocationPlan, type PlanStep } from './allocation'
import { isSmallSplit, type MixPart, type SleeveKey } from './mix'
import type { DataIssue } from './data-checks'
import type { ChoiceContext } from '../guide/choose'
import { productLine, sleevePick, splitsSmall, stepPicks, type MixPick } from '../guide/picks'

/**
 * Adónde lleva tocar un paso (2026-12-11): a los datos concretos que hay que revisar, no a una pantalla genérica
 * cuando se sabe cuál es (un movimiento, una deuda, un objetivo, una inversión, el saldo inicial o el perfil).
 */
export type ChecklistTarget =
  | { kind: 'screen'; screen: 'movimientos' | 'estadisticas' | 'objetivos' | 'deudas' | 'inversiones' | 'memoria' | 'dinero' }
  | { kind: 'movement'; id: string }
  | { kind: 'objective'; id: string }
  | { kind: 'debt'; id: string }
  | { kind: 'position'; id: string }
  | { kind: 'initial-balance' }
  | { kind: 'profile' }

export interface ChecklistItem {
  id: string
  text: string
  /** Lo que hay que revisar: tocar el paso lleva ahí. */
  target?: ChecklistTarget
  /** Para un paso de invertir: el tipo y el importe, para apuntarlo en Inversiones. */
  invest?: { sleeve: SleeveKey; cents: number; name?: string }
  /** Qué producto exacto elegiría AXIS para este paso (guide/picks.ts). */
  product?: string
}

const eur = (cents: number) => formatCents(cents)
const screen = (s: Extract<ChecklistTarget, { kind: 'screen' }>['screen']): ChecklistTarget => ({ kind: 'screen', screen: s })
/** «12/10» */
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`

/** Un paso por dato dudoso, cada uno con su movimiento u objetivo (antes, uno solo para todos). */
function dataIssueItem(issue: DataIssue): ChecklistItem {
  switch (issue.kind) {
    case 'loan-as-expense':
      return { id: `check-data:${issue.movementId}`, text: `Revisa «${issue.label}» del ${dayMonth(issue.date)} (${eur(issue.cents)}): parece un préstamo apuntado como gasto`, target: { kind: 'movement', id: issue.movementId } }
    case 'habitual-marked-one-off':
      return { id: `check-data:${issue.movementId}`, text: `Revisa «${issue.label}» del ${dayMonth(issue.date)} (${eur(issue.cents)}): está como puntual, pero parece de cada mes`, target: { kind: 'movement', id: issue.movementId } }
    case 'goal-differs-from-memory':
      return {
        id: `check-data:${issue.memoryId}`,
        text: issue.closest ? `Revisa la meta de «${issue.closest.name}» (${eur(issue.closest.targetCents)}): le dijiste a AXIS ${eur(issue.saidCents)}` : `Le dijiste a AXIS una meta de ${eur(issue.saidCents)}, pero no tienes ese objetivo`,
        target: issue.closest ? { kind: 'objective', id: issue.closest.objectiveId } : screen('objetivos'),
      }
    case 'unlinked-return':
      return { id: `check-data:${issue.movementId}`, text: `Une «${issue.label}» del ${dayMonth(issue.date)} (${eur(issue.cents)}) al adelanto que te devolvieron`, target: { kind: 'movement', id: issue.movementId } }
    case 'old-advance':
      return {
        id: `check-data:${issue.movementId}`,
        text: `Recuérdale${issue.quien ? ` a ${issue.quien}` : ''} que te debe ${eur(issue.pendingCents)} de «${issue.label}» (hace ${issue.days} días)`,
        target: { kind: 'movement', id: issue.movementId },
      }
  }
}
const lower = (s: string) => `${s.charAt(0).toLowerCase()}${s.slice(1)}`

/**
 * Aportación pequeña repartida en varias partes (`isSmallSplit`): una sola línea, como dice «Tu plan» (2026-11-08:
 * «invierte 5 € en…» y «invierte 1 € en…» contradecían la nota de un solo fondo). La parte arriesgada sigue aparte.
 */
function togetherItems(idPrefix: string, lead: string, mix: readonly MixPart[], picks: readonly MixPick[], generic = false): ChecklistItem[] {
  const productOf = (key: SleeveKey) => picks.find((p) => p.sleeves.includes(key))?.pick
  const diversified = mix.filter((p) => p.cents > 0 && p.key !== 'risky')
  const total = diversified.reduce((t, p) => t + p.cents, 0)
  // La proporción de tu mezcla (los `pct`), no la de los euros redondeados de este mes (11 € → 8 € y 3 € no es 73/27).
  const pctTotal = diversified.reduce((t, p) => t + p.pct, 0)
  const equity = diversified.find((p) => p.key === 'global-equity')?.pct ?? 0
  const equityPct = pctTotal > 0 ? Math.round((equity / pctTotal) * 100) : 0
  const mixed = productOf('global-equity')
  const bonds = productOf('bonds')
  const apart = splitsSmall(picks)
  const where = `${apart ? 'en dos fondos' : 'en un solo fondo mixto'} (unos ${equityPct} % acciones y ${100 - equityPct} % bonos)`
  const items: ChecklistItem[] = [
    {
      id: `${idPrefix}:together`,
      ...(mixed ? { product: apart && bonds ? `${productLine(mixed)} y ${productLine(bonds)}` : productLine(mixed) } : {}),
      // Por debajo del mínimo de los extras, la misma regla: juntar primero (2026-11-11, QA: «invierte 4 €» chocaba con «menos de 50 €, júntalo»).
      text:
        total < EXTRAS_MIN_CENTS
          ? `Aparta ${eur(total)} para invertir y júntalos con los de los próximos meses: cuando llegues a ${eur(EXTRAS_MIN_CENTS)}, inviértelos ${where}`
          : `${lead} ${eur(total)} ${where} o júntalos con los de los próximos meses`,
    },
  ]
  for (const p of mix) if (p.key === 'risky' && p.cents > 0) items.push({ id: `${idPrefix}:${p.key}`, text: `${lead} ${eur(p.cents)} en la ${lower(p.label)}`, ...investing(p, true, undefined, generic) })
  return items
}

/** Dinero sin destino y ahorro del mes en una sola compra: lo de este mes, listo para apuntarlo en Inversiones. */
function joinedItems(s: Extract<PlanStep, { kind: 'idle-money' }>, plan: AllocationPlan): ChecklistItem[] {
  const { mix } = s.monthly!
  const parts = mix.filter((p) => p.cents > 0)
  const total = parts.reduce((t, p) => t + p.cents, 0)
  const left = s.spreadMonths > 1 ? `te quedan ${s.spreadMonths} meses, o de una vez ${eur(s.idleCents)}` : 'el último mes'
  if (s.doneThisMonth) return [{ id: 'idle-next', text: `Este mes ya has invertido ${eur(s.investedNowCents ?? 0)}: el que viene, otros ${eur(total)}` }]
  const picks = stepPicks(s, plan)
  if (splitsSmall(picks))
    return parts.map((p) => {
      const pick = picks.find((x) => x.sleeves.includes(p.key))!.pick
      return { id: `idle-now:${p.key}`, text: `Invierte ${eur(p.cents)} en ${p.key === 'risky' ? 'la ' : ''}${lower(p.label)} (${left})`, product: productLine(pick), invest: { sleeve: p.key, cents: p.cents, name: pick.main.name } }
    })
  const pick = picks[0]?.pick
  return [{ id: 'idle-now:plan', text: `Invierte ${eur(total)} en un solo fondo mixto (${left})`, ...(pick ? { product: productLine(pick), invest: { sleeve: 'global-equity' as const, cents: total, name: pick.main.name } } : {}) }]
}

/** El importe para apuntarlo en Inversiones y el producto que elegiría AXIS. */
function investing(p: MixPart, longHorizon: boolean, choice?: ChoiceContext, generic = false): Pick<ChecklistItem, 'invest' | 'product'> {
  if (generic) return { invest: { sleeve: p.key, cents: p.cents, name: p.label } }
  const picked = sleevePick(p.key, longHorizon, choice)
  return { invest: { sleeve: p.key, cents: p.cents, name: picked.main.name }, product: productLine(picked) }
}

export function monthChecklist(plan: AllocationPlan, objectives: readonly ObjectiveContext[]): ChecklistItem[] {
  const name = (id: string) => objectives.find((o) => o.id === id)?.name ?? 'tu objetivo'
  const items: ChecklistItem[] = []
  for (const s of plan.steps) {
    switch (s.kind) {
      case 'fix-negative-liquidity':
        items.push({ id: s.kind, text: 'Revisa tu saldo inicial: ¿es lo que tenías cuando empezaste a apuntar?', target: { kind: 'initial-balance' } })
        items.push({ id: `${s.kind}:movements`, text: 'Revisa tus movimientos hasta volver a tener dinero en positivo', target: screen('movimientos') })
        break
      case 'reduce-spending':
        items.push({ id: s.kind, text: 'Revisa en qué se va tu dinero y gasta menos de lo que ingresas', target: screen('estadisticas') })
        break
      case 'register-data':
        items.push({ id: s.kind, text: 'Registra todos tus movimientos del mes', target: screen('movimientos') })
        break
      case 'create-cushion':
        items.push({ id: s.kind, text: `Crea tu «${CUSHION_OBJECTIVE_NAME}» de ${eur(s.targetCents)}` })
        break
      case 'move-cushion-first':
        items.push({ id: s.kind, text: `Pon tu «${CUSHION_OBJECTIVE_NAME}» el primero de tus objetivos` })
        break
      case 'raise-cushion':
        items.push({ id: s.kind, text: `Sube tu «${CUSHION_OBJECTIVE_NAME}» a ${eur(s.suggestedCents)} (${s.months} meses de tu gasto de ahora)` })
        break
      case 'fill-cushion':
        items.push({ id: s.kind, text: `Deja ${eur(s.monthlyCents)} en tu cuenta para el colchón${s.starter ? ' mínimo' : ''}, sin gastarlos` })
        break
      case 'pay-debt':
        items.push({ id: `pay-debt:${s.debtId}`, text: `Paga ${eur(s.monthlyCents)} de más de «${s.name}» (además de la cuota) y actualiza lo que queda en Deudas`, target: { kind: 'debt', id: s.debtId } })
        if (s.lumpSumCents > 0) items.push({ id: 'pay-debt-lump', text: `Decide si devuelves ${eur(s.lumpSumCents)} de «${s.name}» de una vez con tu dinero líquido`, target: { kind: 'debt', id: s.debtId } })
        break
      case 'debt-choice':
        items.push({ id: `debt-choice:${s.debtId}`, text: `Decide si los ${eur(s.investMonthlyCents)} del largo plazo van a invertir o a devolver antes «${s.name}»`, target: { kind: 'debt', id: s.debtId } })
        break
      case 'debt-load':
        items.push({ id: s.kind, text: 'No pidas ningún préstamo nuevo este mes', target: screen('deudas') })
        break
      case 'short-term-objectives':
        items.push({ id: s.kind, text: `Deja ${eur(s.monthlyCents)} en tu cuenta para ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')}` })
        break
      case 'invest-long-term':
        // Va en la misma compra que el dinero sin destino.
        if (s.joined) break
        if (isSmallSplit(s.mix)) {
          items.push(...togetherItems('invest', 'Invierte', s.mix, stepPicks(s, plan), plan.generic))
          break
        }
        for (const p of s.mix)
          if (p.cents > 0) items.push({ id: `invest:${p.key}`, text: `Invierte ${eur(p.cents)} en ${p.key === 'risky' ? 'la ' : ''}${lower(p.label)}`, ...investing(p, !s.mediumHorizon, plan.choice, plan.generic) })
        break
      case 'rest-to-objectives':
        items.push({ id: s.kind, text: s.noObjectives ? `Deja ${eur(s.monthlyCents)} en tu cuenta` : `Deja ${eur(s.monthlyCents)} en tu cuenta para tus objetivos` })
        break
      case 'idle-money':
        if (s.boost) {
          for (const p of s.boost.mix)
            if (p.cents > 0) items.push({ id: `idle-now:${p.key}`, text: `Invierte ya ${eur(p.cents)} de tu dinero sin destino en ${p.key === 'risky' ? 'la ' : ''}${lower(p.label)} (la bolsa ha caído)`, ...investing(p, !s.mediumHorizon, plan.choice, plan.generic) })
          break
        }
        if (s.monthly) {
          items.push(...joinedItems(s, plan))
          break
        }
        items.push({
          id: s.kind,
          text: s.safe
            ? `Pasa ${eur(s.idleCents)} a ahorro seguro (cuenta remunerada, depósito o Letras del Tesoro)`
            : `Decide qué hacer con tus ${eur(s.idleCents)} sin destino: de una vez o ${eur(s.perMonthCents)} al mes durante ${s.spreadMonths} meses`,
        })
        break
      case 'invest-for-goals':
        if (isSmallSplit(s.mix)) {
          items.push(...togetherItems('goal-invest', `Para ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')}, invierte`, s.mix, stepPicks(s, plan), plan.generic))
          break
        }
        for (const p of s.mix)
          if (p.cents > 0)
            items.push({ id: `goal-invest:${p.key}`, text: `Para ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')}, invierte ${eur(p.cents)} en ${lower(p.label)}`, ...investing(p, !s.mediumHorizon, plan.choice, plan.generic) })
        break
      case 'move-goal-to-safe':
        items.push({
          id: `to-safe:${s.objectiveId}`,
          text: s.spreadMonths > 1 ? `Pasa ${eur(s.perMonthCents)} de lo invertido para «${name(s.objectiveId)}» a ahorro seguro` : `Pasa los ${eur(s.investedCents)} invertidos para «${name(s.objectiveId)}» a ahorro seguro`,
        })
        break
      case 'invest-goal-money':
        items.push({
          id: s.kind,
          text: `Decide si inviertes los ${eur(s.cents)} de ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')}: de una vez o ${eur(s.perMonthCents)} al mes durante ${s.spreadMonths} meses`,
        })
        break
      case 'goal-cash-to-safe':
        items.push({ id: s.kind, text: `Pasa los ${eur(s.cents)} de ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')} a ahorro seguro y apúntalo en Inversiones` })
        break
      case 'overdue-goal':
        items.push({ id: `overdue:${s.objectiveId}`, text: `Marca «${name(s.objectiveId)}» como conseguido o ponle otra fecha`, target: { kind: 'objective', id: s.objectiveId } })
        break
      case 'follow-priority':
        items.push({ id: s.kind, text: `Decide si «${name(s.objectiveId)}» va el primero en Objetivos`, target: screen('objetivos') })
        break
      case 'create-spend-goal':
        items.push({ id: s.kind, text: `Crea el objetivo «${s.name}» con lo que quieras tener para gastar` })
        break
      case 'minor-invest':
        items.push({ id: s.kind, text: 'Habla con tus padres o tutores para abrir la cuenta donde invertir', ...(s.account === null ? { target: { kind: 'profile' as const } } : {}) })
        break
      case 'plan-gifts':
        items.push({ id: s.kind, text: `Aparta ${eur(s.perMonthCents)} para regalos y cumpleaños` })
        break
      case 'too-much-cash':
        items.push({ id: s.kind, text: `Ingresa ${eur(s.cashCents - s.keepCents)} de tu efectivo en la cuenta`, target: screen('dinero') })
        break
      case 'confirm-horizon':
        items.push({ id: s.kind, text: `Aclara si usarás el dinero de ${s.objectiveIds.map((id) => `«${name(id)}»`).join(', ')} en su fecha (cambia tu plazo o la marca «sigue creciendo»)`, ...(s.objectiveIds[0] ? { target: { kind: 'objective' as const, id: s.objectiveIds[0] } } : {}) })
        break
      case 'answer-profile':
        items.push({ id: s.kind, text: 'Responde «Tu perfil» (4 preguntas)', target: { kind: 'profile' } })
        break
      case 'review-notes':
        // Las notas que AXIS entiende ya cuentan solas (2026-12-11): solo quedan las que no entiende y las que chocan con tu perfil.
        for (const sug of s.suggestions ?? []) items.push({ id: `note-suggest:${sug.noteId}`, text: `${sug.text}: decide cuál vale`, target: { kind: 'profile' } })
        if (s.count > 0) items.push({ id: s.kind, text: s.count === 1 ? 'Dile a AXIS qué es la nota que no entiende' : `Dile a AXIS qué son las ${s.count} notas que no entiende`, target: screen('memoria') })
        break
      case 'check-data':
        items.push(...s.issues.map(dataIssueItem))
        break
      case 'trim-risky':
        items.push({ id: s.kind, text: `Vende unos ${eur(s.sellCents)} de la parte arriesgada y pásalos a lo diversificado` })
        break
      case 'rebalance-sell':
        items.push({ id: `${s.kind}:${s.from}`, text: `Pasa ${eur(s.sellCents)} de ${lower(s.from === 'bonds' ? 'Renta fija' : 'Renta variable global')} a ${lower(s.to[0]?.key === 'bonds' ? 'Renta fija' : 'Renta variable global')} (con un traspaso si son fondos)` })
        break
      case 'risky-drop':
        items.push({ id: `risky-drop:${s.positionId}`, text: `Revisa por qué ha caído «${s.name}» antes de meterle más dinero`, target: { kind: 'position', id: s.positionId } })
        break
      // «Actualiza el valor de tus inversiones» ya lo añade Finax cada mes (`UPDATE_INVESTMENTS_ITEM`).
      case 'stale-values':
      case 'forecast-basis':
        break
    }
  }
  return items
}

/** Paso «Actualiza el valor de tus inversiones»: lo añade Finax (no el plan) si tienes alguna. */
export const UPDATE_INVESTMENTS_ID = 'update-investments'

export const UPDATE_INVESTMENTS_ITEM: ChecklistItem = Object.freeze({ id: UPDATE_INVESTMENTS_ID, text: 'Actualiza el valor de tus inversiones' })

/**
 * Se da por hecho solo cuando todas tus inversiones tienen un valor apuntado
 * en `month` (`YYYY-MM`): no hace falta marcarlo.
 */
export function investmentsUpToDate(positions: ReadonlyArray<{ valueHistory?: ReadonlyArray<{ date: string }> }>, month: string): boolean {
  return positions.length > 0 && positions.every((p) => (p.valueHistory ?? []).some((h) => h.date.startsWith(month)))
}
