'use client'

import { useState, type FormEvent } from 'react'
import { MAX_STAGE_CENTS, DECADE_MONTHS, addMonths, monthDiff, type DecadeStage } from '@/lib/axis/plan/decade-stages'
import { attemptWrite } from '@/lib/db/storage-errors'
import { centsToInputValue, parseBalanceToCents } from '@/lib/money'
import { formatMonthYear } from '@/lib/dates'
import { Button } from '../button'
import { AmountInput, Field, TextInput } from '../field'

interface DecadeStageFormProps {
  /** Ausente: una etapa nueva. */
  stage?: DecadeStage
  others: readonly DecadeStage[]
  /** Mes de hoy, `YYYY-MM`. */
  month: string
  onSave: (stage: DecadeStage) => Promise<void>
  onRemove?: () => Promise<void>
  onDone: () => void
}

/** Una etapa futura de «Tu plan a 10 años»: cuándo empieza y cuánto ingresarás y gastarás. En euros de hoy. */
export function DecadeStageForm({ stage, others, month, onSave, onRemove, onDone }: DecadeStageFormProps) {
  const [label, setLabel] = useState(stage?.label ?? '')
  const [from, setFrom] = useState(stage?.from ?? '')
  const [income, setIncome] = useState(stage ? centsToInputValue(stage.incomeCents) : '')
  const [spending, setSpending] = useState(stage ? centsToInputValue(stage.spendingCents) : '')
  const [upfront, setUpfront] = useState(stage && stage.upfrontCents > 0 ? centsToInputValue(stage.upfrontCents) : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (write: () => Promise<void>) => {
    setBusy(true)
    const result = await attemptWrite(write)
    setBusy(false)
    if (result.ok) onDone()
    else setError(result.message)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const last = addMonths(month, DECADE_MONTHS - 1)
    const cents = [income, spending, upfront.trim() === '' ? '0' : upfront].map(parseBalanceToCents)
    if (label.trim() === '') return setError('Ponle un nombre a la etapa.')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(from) || monthDiff(month, from) < 1 || from > last) return setError(`Elige un mes entre ${formatMonthYear(addMonths(month, 1))} y ${formatMonthYear(last)}, con el formato 2029-09.`)
    if (others.some((o) => o.from === from)) return setError('Ya hay otra etapa que empieza ese mes.')
    if (cents.some((c) => c === null || c < 0 || c > MAX_STAGE_CENTS)) return setError('Revisa los importes: falta alguno o no es válido.')
    const [incomeCents, spendingCents, upfrontCents] = cents as number[]
    setError(null)
    void run(() => onSave({ id: stage?.id ?? crypto.randomUUID(), kind: stage?.kind ?? 'other', label: label.trim(), from, incomeCents, spendingCents, upfrontCents }))
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Etapa">
        <TextInput value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Ej. Máster fuera de casa" />
      </Field>
      <Field label="Empieza en">
        <TextInput type="month" value={from} min={addMonths(month, 1)} max={addMonths(month, DECADE_MONTHS - 1)} onChange={(e) => setFrom(e.target.value)} placeholder="2029-09" />
      </Field>
      <Field label="Ingresarás al mes (neto)">
        <AmountInput value={income} onChange={(e) => setIncome(e.target.value)} />
      </Field>
      <Field label="Gastarás al mes" hint="Todo: vivienda, comida, transporte, ocio…">
        <AmountInput value={spending} onChange={(e) => setSpending(e.target.value)} />
      </Field>
      <Field label="Gasto de una vez al empezar" hint="Fianza, muebles, matrícula, un coche. Puedes dejarlo vacío.">
        <AmountInput value={upfront} onChange={(e) => setUpfront(e.target.value)} />
      </Field>
      <p className="text-[12px] font-medium leading-snug text-muted-foreground text-pretty">Con los precios de hoy: de la inflación me encargo yo.</p>
      {error && (
        <p role="alert" className="text-[12.5px] font-medium text-negative">
          {error}
        </p>
      )}
      <Button type="submit" fullWidth disabled={busy}>
        Guardar
      </Button>
      {onRemove && (
        <Button type="button" variant="secondary" fullWidth disabled={busy} onClick={() => void run(onRemove)}>
          Quitar esta etapa
        </Button>
      )}
    </form>
  )
}

/** Extras de media al mes ahora: el plan mensual no los cuenta porque no son fijos, pero en 10 años pesan. */
export function DecadeExtrasForm({ currentCents, onSave, onDone }: { currentCents: number; onSave: (cents: number) => Promise<void>; onDone: () => void }) {
  const [value, setValue] = useState(currentCents > 0 ? centsToInputValue(currentCents) : '')
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const cents = parseBalanceToCents(value.trim() === '' ? '0' : value)
    if (cents === null || cents < 0 || cents > MAX_STAGE_CENTS) return setError('Introduce un importe válido (puede ser 0).')
    const result = await attemptWrite(() => onSave(cents))
    if (result.ok) onDone()
    else setError(result.message)
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Extras de media al mes" error={error ?? undefined} hint="Trabajos sueltos, regalos, ventas. Si ganas 600 € al año, pon 50 €. Cuenta solo lo que ahorrarías.">
        <AmountInput value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Button type="submit" fullWidth>
        Guardar
      </Button>
    </form>
  )
}
