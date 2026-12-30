'use client'

import { formatCents, parseAmountToCents } from '@/lib/money'
import { monthlyEquivalentCents } from '@/lib/finance/recurring'
import { FREQUENCY_LABEL } from '@/lib/axis/profile/describe'
import type { RecurringIncomeFrequency } from '@/lib/axis/profile/types'
import { AmountInput, ChipGroup, Field } from '../field'

const LABELS = ['Cada semana', 'Cada mes'] as const
const FREQUENCY_OF: Record<(typeof LABELS)[number], RecurringIncomeFrequency> = { 'Cada semana': 'weekly', 'Cada mes': 'monthly' }

interface IncomeAmountFieldsProps {
  amount: string
  frequency: RecurringIncomeFrequency
  onChange: (next: { amount?: string; frequency?: RecurringIncomeFrequency }) => void
}

/** «Cada cuánto» y el importe de un ingreso que le cuentas a AXIS. Si es semanal, dice cuánto supone al mes, que es con lo que calcula AXIS. */
export function IncomeAmountFields({ amount, frequency, onChange }: IncomeAmountFieldsProps) {
  const cents = frequency === 'weekly' ? parseAmountToCents(amount) : null
  return (
    <>
      <Field label="Cada cuánto" group>
        <ChipGroup options={LABELS} value={frequency === 'weekly' ? 'Cada semana' : 'Cada mes'} onChange={(label) => onChange({ frequency: FREQUENCY_OF[label] })} />
      </Field>
      <Field
        label={`Importe ${FREQUENCY_LABEL[frequency]}`}
        hint={cents ? `Son unos ${formatCents(monthlyEquivalentCents({ amountCents: cents, frequency }))} al mes: con eso hace AXIS sus previsiones.` : undefined}
      >
        <AmountInput value={amount} onChange={(e) => onChange({ amount: e.target.value })} />
      </Field>
    </>
  )
}
