'use client'

import { useState, type FormEvent } from 'react'
import { categoriesFor, RECURRING_FREQUENCIES, requiresMotivo, type Category, type MovementType, type RecurringFrequency, type RecurringMovement, type RecurringMovementInput } from '@/lib/types'
import { amountError, centsToInputValue, CONFIRM_MOVEMENT_CENTS, formatCents, MAX_MOVEMENT_CENTS, parseAmountToCents } from '@/lib/money'
import { isValidISODate, todayISO } from '@/lib/dates'
import { addRecurring, deleteRecurring, updateRecurring } from '@/lib/db/recurring'
import { describeSchedule, nextOccurrence } from '@/lib/finance/recurring'
import { attemptWrite } from '@/lib/db/storage-errors'
import { Button } from '../button'
import { FilterTabs } from '../filter-tabs'
import { AmountInput, ChipGroup, Field, TextInput } from '../field'
import { Confirm } from '../confirm'
import { TrashIcon } from '../icons'
import { useIsMinor } from '@/hooks/use-minor'

const TYPE_OPTIONS = ['Gasto', 'Ingreso'] as const
const FREQUENCY_LABEL: Record<RecurringFrequency, string> = { weekly: 'Cada semana', monthly: 'Cada mes', yearly: 'Cada año' }
const FREQUENCY_OPTIONS = RECURRING_FREQUENCIES.map((f) => FREQUENCY_LABEL[f])
const typeFromLabel = (label: string): MovementType => (label === 'Ingreso' ? 'ingreso' : 'gasto')
const labelFromType = (type: MovementType) => (type === 'ingreso' ? 'Ingreso' : 'Gasto')
const frequencyFromLabel = (label: string): RecurringFrequency => RECURRING_FREQUENCIES.find((f) => FREQUENCY_LABEL[f] === label) ?? 'monthly'

interface RecurringFormProps {
  /** Fijo a editar; ausente para crear uno nuevo. */
  recurring?: RecurringMovement
  /** Valores con los que empieza uno nuevo (atajos del primer uso). */
  preset?: Partial<RecurringMovementInput>
  onDone: () => void
}

interface Errors {
  name?: string
  amount?: string
  category?: string
  date?: string
}

/**
 * Alta y edición de un movimiento fijo. No crea ningún movimiento: cada vez
 * que toca, Finax lo propone y lo confirmas tú.
 */
export function RecurringForm({ recurring, preset, onDone }: RecurringFormProps) {
  const start = recurring ?? preset
  const today = todayISO()
  // Al editar, la fecha es la próxima vez sin confirmar (puede haber pasado, si está pendiente).
  const initialDate = recurring ? nextOccurrence(recurring) : (preset?.startDate ?? today)
  const [name, setName] = useState(start?.name ?? '')
  const [type, setType] = useState<MovementType>(start?.type ?? 'gasto')
  const [amount, setAmount] = useState(start?.amountCents ? centsToInputValue(start.amountCents) : '')
  const [confirmedCents, setConfirmedCents] = useState<number | null>(null)
  const [category, setCategory] = useState<Category | null>(start?.category ?? null)
  const [frequency, setFrequency] = useState<RecurringFrequency>(start?.frequency ?? 'monthly')
  const [date, setDate] = useState(initialDate)
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const minor = useIsMinor()
  const categories = categoriesFor(type, { minor, keep: recurring?.category })
  // Una categoría que ya no se ofrece (atajo de adulto, o al cambiar la edad) cuenta como sin elegir.
  const chosen = category && categories.includes(category) ? category : null
  // Solo se puede elegir una fecha pasada si es la que ya estaba (una vez pendiente).
  const minDate = initialDate < today ? initialDate : today

  function changeType(label: string) {
    const next = typeFromLabel(label)
    setType(next)
    if (category && !categoriesFor(next, { minor, keep: recurring?.category }).includes(category)) setCategory(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const amountCents = parseAmountToCents(amount)
    const next: Errors = {}
    if (!name.trim()) next.name = 'Ponle un nombre (p. ej. «Nómina» o «Alquiler»).'
    if (amountCents === null) next.amount = amountError(amount) ?? 'Revisa el importe (ej. 12,50).'
    else if (amountCents > MAX_MOVEMENT_CENTS) next.amount = `Es demasiado: como mucho ${formatCents(MAX_MOVEMENT_CENTS)}. Revisa que no sobre ningún cero.`
    // Importes muy grandes: hay que confirmarlos pulsando Guardar otra vez con el mismo importe (auditoría A14).
    else if (amountCents > CONFIRM_MOVEMENT_CENTS && confirmedCents !== amountCents) {
      next.amount = `¿Seguro? Son ${formatCents(amountCents)}. Si es correcto, pulsa Guardar otra vez.`
      setConfirmedCents(amountCents)
    }
    if (!chosen) next.category = 'Elige una categoría.'
    if (!isValidISODate(date) || (date < today && date !== initialDate)) next.date = 'Elige hoy o una fecha futura.'
    setErrors(next)
    if (Object.keys(next).length > 0 || amountCents === null || !chosen) return

    const input: RecurringMovementInput = { name, type, amountCents, category: chosen, frequency, startDate: date }
    setBusy(true)
    setSaveError(null)
    const result = await attemptWrite(() => (recurring ? updateRecurring(recurring.id, input) : addRecurring(input)))
    setBusy(false)
    if (result.ok) onDone()
    else setSaveError(result.message)
  }

  if (recurring && confirmingDelete) {
    return (
      <Confirm
        message={`¿Eliminar «${recurring.name}» de tus fijos? Dejará de proponerse; lo que ya confirmaste se queda en tu historial.`}
        confirmLabel="Eliminar"
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={async () => {
          await deleteRecurring(recurring.id)
          onDone()
        }}
      />
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FilterTabs options={TYPE_OPTIONS} value={labelFromType(type)} onChange={changeType} />

      <Field
        label="Nombre"
        error={errors.name}
        hint={category && requiresMotivo(category) ? 'Con «Otros», el nombre es lo que verás en tu historial.' : undefined}
      >
        <TextInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={type === 'ingreso' ? 'Ej. Nómina' : 'Ej. Alquiler, Spotify, gimnasio'}
          maxLength={40}
          autoFocus={!recurring && !preset?.name}
        />
      </Field>

      <Field label="Importe habitual" error={errors.amount} hint="Si alguna vez es distinto, lo cambias al confirmarlo.">
        <AmountInput value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>

      <Field label="Categoría" error={errors.category} group>
        <ChipGroup options={categories} value={chosen} onChange={setCategory} />
      </Field>

      <Field label="Cada cuánto" group>
        <ChipGroup options={FREQUENCY_OPTIONS} value={FREQUENCY_LABEL[frequency]} onChange={(l) => setFrequency(frequencyFromLabel(l))} />
      </Field>

      <Field
        label="Próxima vez"
        error={errors.date}
        hint={isValidISODate(date) ? `${describeSchedule({ frequency, startDate: date })}. Ese día te lo propondremos para que lo confirmes.` : undefined}
      >
        <TextInput type="date" value={date} min={minDate} onChange={(e) => setDate(e.target.value)} />
      </Field>

      {saveError && (
        <p role="alert" className="text-[12.5px] font-medium text-negative">
          {saveError}
        </p>
      )}

      <div className="flex gap-3 pt-1">
        {recurring && (
          <Button type="button" variant="secondary" aria-label="Eliminar fijo" onClick={() => setConfirmingDelete(true)} className="px-4 text-negative">
            <TrashIcon className="h-5 w-5" />
          </Button>
        )}
        <Button type="submit" fullWidth disabled={busy}>
          {recurring ? 'Guardar cambios' : 'Añadir fijo'}
        </Button>
      </div>
    </form>
  )
}
