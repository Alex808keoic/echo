'use client'

import { useState, type FormEvent } from 'react'
import type { Objective, ObjectiveInput } from '@/lib/types'
import { centsToInputValue, parseAmountToCents } from '@/lib/money'
import { isValidISODate } from '@/lib/dates'
import { addObjective, deleteObjective, updateObjective } from '@/lib/db/objectives'
import { Button } from '../button'
import { AmountInput, Field, TextInput } from '../field'
import { Confirm } from '../confirm'
import { attemptWrite } from '@/lib/db/storage-errors'
import { TrashIcon } from '../icons'

interface ObjectiveFormProps {
  objective?: Objective
  /** Valores iniciales al crear (p. ej. desde una nota de AXIS). */
  initial?: { name?: string; target?: string; date?: string }
  /** Tras crear el objetivo y antes de `onDone` (p. ej. borrar la nota que lo origina). */
  onCreated?: () => Promise<void>
  onDone: () => void
}

interface Errors {
  name?: string
  target?: string
  date?: string
}

/**
 * Alta y edición de objetivos de ahorro: nombre, meta y fecha. No hay cantidad
 * actual: el progreso se calcula solo con tu dinero líquido y el orden.
 */
export function ObjectiveForm({ objective, initial, onCreated, onDone }: ObjectiveFormProps) {
  const [name, setName] = useState(objective?.name ?? initial?.name ?? '')
  const [target, setTarget] = useState(objective ? centsToInputValue(objective.targetCents) : (initial?.target ?? ''))
  const [date, setDate] = useState(objective?.targetDate ?? initial?.date ?? '')
  const [keepGrowing, setKeepGrowing] = useState(objective?.keepGrowing === true)
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  /** Error al guardar (almacenamiento), distinto de la validación de cada campo. */
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const targetCents = parseAmountToCents(target)
    const next: Errors = {}
    if (!name.trim()) next.name = 'Ponle un nombre al objetivo.'
    if (targetCents === null) next.target = 'Introduce una cantidad mayor que cero.'
    if (date && !isValidISODate(date)) next.date = 'Fecha no válida.'
    setErrors(next)
    if (Object.keys(next).length > 0 || targetCents === null) return

    const input: ObjectiveInput = { name, targetCents, targetDate: date || undefined, keepGrowing }
    setBusy(true)
    setSaveError(null)
    const result = await attemptWrite(async () => {
      if (objective) return updateObjective(objective.id, input)
      await addObjective(input)
      await onCreated?.()
    })
    setBusy(false)
    if (result.ok) onDone()
    else setSaveError(result.message)
  }

  if (objective && confirmingDelete) {
    return (
      <Confirm
        message={`¿Eliminar el objetivo «${objective.name}»? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={async () => {
          await deleteObjective(objective.id)
          onDone()
        }}
      />
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Nombre" error={errors.name}>
        <TextInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej. Viaje a Japón"
          maxLength={60}
          autoFocus
        />
      </Field>
      <Field label="Cantidad objetivo" error={errors.target}>
        <AmountInput value={target} onChange={(e) => setTarget(e.target.value)} />
      </Field>
      <Field label="Fecha objetivo (opcional)" error={errors.date}>
        <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border bg-background px-4 py-3">
        <input
          type="checkbox"
          checked={keepGrowing}
          onChange={(e) => setKeepGrowing(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-finax"
        />
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold text-grafito">Es para que siga creciendo</span>
          <span className="mt-0.5 block text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
            No lo vas a gastar al llegar la fecha: tu plan lo trata como largo plazo y puede proponerte invertirlo.
          </span>
        </span>
      </label>
      {saveError && (
        <p role="alert" className="text-[12.5px] font-medium text-negative">
          {saveError}
        </p>
      )}

      <div className="flex gap-3 pt-1">
        {objective && (
          <Button
            type="button"
            variant="secondary"
            aria-label="Eliminar objetivo"
            onClick={() => setConfirmingDelete(true)}
            className="px-4 text-negative"
          >
            <TrashIcon className="h-5 w-5" />
          </Button>
        )}
        <Button type="submit" fullWidth disabled={busy}>
          {objective ? 'Guardar cambios' : 'Crear objetivo'}
        </Button>
      </div>
    </form>
  )
}
