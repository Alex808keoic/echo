'use client'

import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { answerAdvice, INVEST_ANSWER_LABEL, investCapProposal, skippedInvesting, type InvestAnswer } from '@/lib/axis/plan/habits'
import { monthlyInvestCents, type AllocationPlan } from '@/lib/axis/plan/allocation'
import type { UserMemory } from '@/lib/axis/chat/types'
import { deleteUserMemory, saveMemoryProposals } from '@/lib/db/axis-memories'
import { listPlanChecks, setInvestAnswer } from '@/lib/db/plan-checks'
import { writeErrorMessage } from '@/lib/db/storage-errors'
import type { Position } from '@/lib/types'
import { formatCents } from '@/lib/money'
import { todayISO } from '@/lib/dates'
import { FinancialCard } from './card'
import { Button } from './button'

/** «Llevas 3 meses sin invertir lo que propone el plan»: pregunta por qué y ajusta el plan a lo que puedes (plan/habits.ts). */
export function InvestHabitCard({ plan, positions, memories, minor }: { plan: AllocationPlan; positions: readonly Position[]; memories: UserMemory[]; minor: boolean }) {
  const months = useLiveQuery(listPlanChecks, [], undefined)
  const [answered, setAnswered] = useState<InvestAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cap = memories.find((m) => m.fact?.kind === 'investCap')
  if (!months) return null
  const asOf = todayISO()

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(writeErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const answer = (value: InvestAnswer, cents?: number) =>
    run(async () => {
      if (cents !== undefined) {
        const outcome = await saveMemoryProposals([investCapProposal(cents)])
        // Nunca se olvida otra memoria tuya para guardar esto.
        if (outcome.action === 'needs-confirmation') return setError('AXIS ya guarda el máximo de memorias. Borra alguna en Memoria y vuelve a intentarlo.')
        if (outcome.action !== 'saved') return setError('No se ha podido guardar. Vuelve a intentarlo.')
      }
      await setInvestAnswer(asOf.slice(0, 7), value)
      setAnswered(value)
    })

  const skipped = skippedInvesting(months, positions.map((p) => p.date), asOf, monthlyInvestCents(plan) > 0)
  if (answered)
    return (
      <FinancialCard>
        <p role="status" className="text-[13px] font-semibold leading-snug text-grafito text-pretty">{answerAdvice(answered, minor)}</p>
      </FinancialCard>
    )
  if (skipped)
    return (
      <FinancialCard className="space-y-3">
        <div>
          <p className="text-[15px] font-bold text-grafito text-pretty">Llevas {skipped.months.length} meses sin invertir. ¿Qué pasa?</p>
          <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
            Tu plan te proponía {formatCents(skipped.proposedCents)} al mes y no he visto que los invirtieras ni los apartaras. No pasa nada: dime por qué y lo ajusto a ti.
          </p>
        </div>
        <div className="grid gap-2">
          {skipped.options.map((cents) => (
            <Button key={cents} variant="secondary" fullWidth disabled={busy} onClick={() => void answer('less', cents)}>
              Es mucho: mejor {formatCents(cents)} al mes
            </Button>
          ))}
          {(['how', 'forgot', 'did', 'pause'] as const).map((a) => (
            <Button key={a} variant="secondary" fullWidth disabled={busy} onClick={() => void answer(a, a === 'pause' ? 0 : undefined)}>
              {INVEST_ANSWER_LABEL[a]}
            </Button>
          ))}
        </div>
        {error && <p role="alert" className="text-[12.5px] font-medium text-negative">{error}</p>}
      </FinancialCard>
    )
  if (cap?.fact?.kind !== 'investCap') return null
  return (
    <div className="space-y-1 rounded-2xl bg-muted px-4 py-3">
      <p className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        {cap.fact.cents > 0 ? `Tu plan no te pide invertir más de ${formatCents(cap.fact.cents)} al mes, como me dijiste.` : 'Tu plan no te pide invertir, como me dijiste.'}
      </p>
      <button type="button" disabled={busy} onClick={() => void run(() => deleteUserMemory(cap.id))} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
        {cap.fact.cents > 0 ? 'Ya puedo más: quitar el tope' : 'Quiero volver a invertir'}
      </button>
      {error && <p role="alert" className="text-[12.5px] font-medium text-negative">{error}</p>}
    </div>
  )
}
