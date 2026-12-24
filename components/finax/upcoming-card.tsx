'use client'

import type { AxisDecision } from '@/lib/axis/types'
import type { AllocationPlan } from '@/lib/axis/plan/allocation'
import { freeCents, roomText, spendingRoom, upcomingAdvice, upcomingExpenses } from '@/lib/axis/plan/upcoming'
import type { FinancialSnapshot } from '@/lib/axis/context'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { FinancialCard } from './card'

/** «Lo que puedes gastar»: lo que queda este mes sin bajar tu ahorro y los gastos que ya se ven venir (plan/upcoming.ts). */
export function UpcomingCard({ snapshot, plan, decision }: { snapshot: FinancialSnapshot; plan: AllocationPlan; decision: AxisDecision }) {
  const { asOf, wealth } = decision.context
  const { movements, recurring } = snapshot
  const room = spendingRoom({ movements, recurring, asOf, plan })
  const coming = upcomingExpenses({ movements, recurring, asOf, giftsCovered: plan.steps.some((s) => s.kind === 'plan-gifts') })
  if (!room && !coming) return null
  const advice = coming && upcomingAdvice(coming, freeCents(plan, wealth))
  return (
    <FinancialCard className="space-y-3">
      {room && (
        <div>
          <p className="text-[12px] font-semibold text-muted-foreground">{room.leftCents > 0 ? 'Aún puedes gastar este mes' : 'Este mes ya no te queda margen'}</p>
          <p className={cn('mt-0.5 text-[22px] font-extrabold leading-tight tabular-nums', room.leftCents > 0 ? 'text-grafito' : 'text-negative')}>{formatCents(Math.max(0, room.leftCents))}</p>
          <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">{roomText(room)}</p>
        </div>
      )}
      {coming && (
        <div className={cn('space-y-1.5', room && 'border-t border-border pt-3')}>
          <p className="text-[13px] font-bold text-grafito">Lo que viene</p>
          {coming.items.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
              {coming.items.map((i) => (
                <li key={i.text}>{i.text}</li>
              ))}
            </ul>
          )}
          {advice && <p className="text-[12.5px] font-semibold leading-snug text-grafito text-pretty">{advice}</p>}
          {coming.hint && <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">{coming.hint}</p>}
        </div>
      )}
    </FinancialCard>
  )
}
