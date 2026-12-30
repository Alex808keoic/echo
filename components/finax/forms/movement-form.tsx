'use client'

import { useEffect, useState, type FormEvent } from 'react'
import {
  CATEGORY_DEUDA,
  categoriesFor,
  isExtraIncome,
  requiresMotivo,
  type Category,
  type Movement,
  type MovementInput,
  type MovementType,
} from '@/lib/types'
import { amountError, centsToInputValue, CONFIRM_MOVEMENT_CENTS, formatCents, MAX_MOVEMENT_CENTS, parseAmountToCents } from '@/lib/money'
import { isValidISODate, todayISO } from '@/lib/dates'
import { addMovement, listMovements, updateMovement } from '@/lib/db/movements'
import { suggestedCategory } from '@/lib/finance/suggestions'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button } from '../button'
import { FilterTabs } from '../filter-tabs'
import { AmountInput, ChipGroup, Field, TextArea, TextInput } from '../field'
import { attemptWrite } from '@/lib/db/storage-errors'
import { TrashIcon } from '../icons'
import { useSheet } from '../sheet'
import { useConfirmMovementDeletion } from './delete-movement'
import { useIsMinor } from '@/hooks/use-minor'

/** «Adelanto» (2026-11-11): un gasto que pagas tú y del que alguien te devolverá una parte o todo (`porDevolver`). */
const TYPE_OPTIONS = ['Gasto', 'Ingreso', 'Adelanto'] as const
const ADVANCE_LABEL = 'Adelanto'
const typeFromLabel = (label: string): MovementType => (label === 'Ingreso' ? 'ingreso' : 'gasto')
const labelFromType = (type: MovementType, advance: boolean) => (type === 'ingreso' ? 'Ingreso' : advance ? ADVANCE_LABEL : 'Gasto')
const WALLET_OPTIONS = ['Tarjeta', 'Efectivo'] as const

interface MovementFormProps {
  /** Movimiento a editar; ausente para crear uno nuevo. */
  movement?: Movement
  /** Valores con los que empieza un movimiento nuevo (p. ej. un fijo al confirmarlo). */
  initial?: MovementInput
  /** Guarda en lugar de añadir un movimiento nuevo (p. ej. confirmar un fijo). */
  onSave?: (input: MovementInput) => Promise<unknown>
  submitLabel?: string
  /** Un movimiento nuevo que empieza como ingreso puntual (p. ej. «He recibido un dinero extra»). */
  oneOffIncome?: boolean
  onDone: () => void
}

interface Errors {
  amount?: string
  date?: string
  category?: string
  motivo?: string
  advance?: string
}

/** Alta y edición de movimientos. Importes en céntimos, fecha sin hora. */
export function MovementForm({ movement, initial, onSave, submitLabel, oneOffIncome = false, onDone }: MovementFormProps) {
  const start = movement ?? initial
  // Historial propio para sugerir categoría al crear (nunca al editar: ahí manda lo guardado).
  const history = useLiveQuery(listMovements, [], undefined)
  const [type, setType] = useState<MovementType>(start?.type ?? (oneOffIncome ? 'ingreso' : 'gasto'))
  const [amount, setAmount] = useState(start ? centsToInputValue(start.amountCents) : '')
  const [confirmedCents, setConfirmedCents] = useState<number | null>(null)
  const [date, setDate] = useState(start?.date ?? todayISO())
  const [category, setCategory] = useState<Category | null>(start?.category ?? null)
  // La sugerencia se aplica una sola vez por tipo y solo si el usuario no ha elegido ya.
  const [suggestedFor, setSuggestedFor] = useState<MovementType | null>(start ? type : null)
  const [motivo, setMotivo] = useState(start?.motivo ?? '')
  const [nota, setNota] = useState(start?.nota ?? '')
  const [puntual, setPuntual] = useState(start ? start.puntual === true : oneOffIncome)
  const [cash, setCash] = useState(start?.wallet === 'efectivo')
  const [lastPayment, setLastPayment] = useState(start?.type === 'gasto' && start.ultimoPago === true)
  const [advance, setAdvance] = useState(start?.type === 'gasto' && start.porDevolver !== undefined)
  // Vacío = te lo devuelven todo.
  const [advanceAmount, setAdvanceAmount] = useState(start?.porDevolver ? centsToInputValue(start.porDevolver.cents) : '')
  const [advanceWho, setAdvanceWho] = useState(start?.porDevolver?.quien ?? '')
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  /** Error al guardar (almacenamiento), distinto de la validación de cada campo. */
  const [saveError, setSaveError] = useState<string | null>(null)
  const { open } = useSheet()
  const confirmDeletion = useConfirmMovementDeletion()

  const minor = useIsMinor()
  const categories = categoriesFor(type, { minor, keep: start?.category })
  // Lo que te devuelven de una deuda ya cuenta siempre como puntual.
  const isDebtRepayment = type === 'ingreso' && category === CATEGORY_DEUDA
  const needsMotivo = category !== null && requiresMotivo(category)
  const isAdvanceForm = type === 'gasto' && advance
  // Un trabajo suelto, una venta o un regalo ya cuentan siempre como extra (salvo que vengan de «Fijos»).
  const isExtra = category !== null && isExtraIncome({ type, category, recurringId: start?.recurringId })

  // Valor por defecto inteligente: la categoría que el usuario más usa para este tipo.
  useEffect(() => {
    if (start || history === undefined || suggestedFor === type) return
    setSuggestedFor(type)
    if (category !== null) return
    const suggestion = suggestedCategory(history, type, todayISO())
    if (suggestion) setCategory(suggestion)
  }, [history, type, start, category, suggestedFor])

  function changeType(label: string) {
    const next = typeFromLabel(label)
    setType(next)
    setAdvance(label === ADVANCE_LABEL)
    // Al cambiar de tipo, la categoría anterior deja de valer: se vacía y se vuelve a sugerir.
    if (category && !categoriesFor(next, { minor, keep: start?.category }).includes(category)) setCategory(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const amountCents = parseAmountToCents(amount)
    const next: Errors = {}
    if (amountCents === null) next.amount = amountError(amount) ?? 'Revisa el importe (ej. 12,50).'
    else if (amountCents > MAX_MOVEMENT_CENTS) next.amount = `Es demasiado: como mucho ${formatCents(MAX_MOVEMENT_CENTS)}. Revisa que no sobre ningún cero.`
    // Importes muy grandes: hay que confirmarlos pulsando Guardar otra vez con el mismo importe (auditoría A14).
    else if (amountCents > CONFIRM_MOVEMENT_CENTS && confirmedCents !== amountCents) {
      next.amount = `¿Seguro? Son ${formatCents(amountCents)}. Si es correcto, pulsa Guardar otra vez.`
      setConfirmedCents(amountCents)
    }
    if (!isValidISODate(date)) next.date = 'Fecha no válida.'
    if (!category) next.category = 'Elige una categoría.'
    if (needsMotivo && !motivo.trim()) next.motivo = 'El motivo es obligatorio en «Otros».'
    const advanceCents = isAdvanceForm ? (advanceAmount.trim() === '' ? amountCents : parseAmountToCents(advanceAmount)) : null
    if (isAdvanceForm && amountCents !== null) {
      if (advanceCents === null) next.advance = 'Introduce cuánto te devolverán (ej. 10) o déjalo vacío si es todo.'
      else if (advanceCents > amountCents) next.advance = 'No pueden devolverte más de lo que pagaste.'
    }
    setErrors(next)
    if (Object.keys(next).length > 0 || amountCents === null || !category) return

    const input: MovementInput = {
      type,
      amountCents,
      date,
      category,
      motivo,
      nota,
      ...(puntual && !isDebtRepayment && !isAdvanceForm && !isExtra ? { puntual: true as const } : {}),
      ...(type === 'gasto' && !isAdvanceForm && lastPayment ? { ultimoPago: true as const } : {}),
      ...(cash ? { wallet: 'efectivo' as const } : {}),
      ...(isAdvanceForm && advanceCents ? { porDevolver: { cents: advanceCents, ...(advanceWho.trim() ? { quien: advanceWho.trim() } : {}) } } : {}),
      // Una devolución de un adelanto sigue enlazada a él mientras siga siendo de «Deuda».
      ...(isDebtRepayment && start?.devolucionDe ? { devolucionDe: start.devolucionDe } : {}),
    }
    setBusy(true)
    setSaveError(null)
    const result = await attemptWrite(() => (movement ? updateMovement(movement.id, input) : onSave ? onSave(input) : addMovement(input)))
    setBusy(false)
    if (result.ok) onDone()
    else setSaveError(result.message)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <FilterTabs options={TYPE_OPTIONS} value={labelFromType(type, advance)} onChange={changeType} />
      {isAdvanceForm && (
        <p className="-mt-1 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
          Pagas tú y alguien te devolverá una parte o todo. Sale entero de tu dinero; cuando te lo devuelvan, pulsa «Ya me lo ha devuelto» y se suma.
        </p>
      )}

      <Field label="Importe" error={errors.amount}>
        <AmountInput value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      </Field>

      <Field label={type === 'ingreso' ? 'Lo recibes en' : 'Pagado con'} group>
        <FilterTabs options={WALLET_OPTIONS} value={cash ? 'Efectivo' : 'Tarjeta'} onChange={(v) => setCash(v === 'Efectivo')} size="sm" />
      </Field>

      <Field label="Fecha" error={errors.date}>
        <TextInput type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
      </Field>

      <Field label="Categoría" error={errors.category} group>
        <ChipGroup options={categories} value={category} onChange={setCategory} />
      </Field>

      {needsMotivo && (
        <Field label="Motivo" error={errors.motivo} hint="Sustituye a «Otros» en el historial.">
          <TextInput
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej. Gasolina"
            maxLength={60}
          />
        </Field>
      )}

      {isAdvanceForm && (
        <>
          <Field label="¿Cuánto te devolverán?" error={errors.advance} hint="Déjalo vacío si te lo devuelven todo.">
            <AmountInput value={advanceAmount} onChange={(e) => setAdvanceAmount(e.target.value)} placeholder={amount || '0,00'} />
          </Field>
          <Field label="¿Quién? (opcional)">
            <TextInput value={advanceWho} onChange={(e) => setAdvanceWho(e.target.value)} placeholder="Ej. Lucas" maxLength={40} />
          </Field>
        </>
      )}

      {isAdvanceForm ? null : isDebtRepayment ? (
        <p className="rounded-2xl border border-border bg-background px-4 py-3 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
          Es dinero que te debían: vuelve a ti, no es un ingreso nuevo. Tu plan no lo cuenta como algo que ganas cada mes.
        </p>
      ) : isExtra ? (
        <p className="rounded-2xl border border-border bg-background px-4 py-3 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
          Es un extra: cuenta en tu dinero, pero tu plan no lo toma como algo que cobras siempre. Si te llega cada semana o cada mes, apúntalo en «Fijos».
        </p>
      ) : (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border bg-background px-4 py-3">
          <input
            type="checkbox"
            checked={puntual}
            onChange={(e) => setPuntual(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-finax"
          />
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold text-grafito">Es puntual (no suele pasar)</span>
            <span className="mt-0.5 block text-[12px] font-medium text-muted-foreground text-pretty">
              {type === 'ingreso'
                ? 'Por ejemplo, un trabajo suelto o un regalo grande. Cuenta en tu dinero, pero AXIS y tu plan no lo toman como algo de cada mes.'
                : 'Por ejemplo, una reparación o un viaje. Cuenta en tu dinero, pero AXIS y tu plan no lo toman como algo de cada mes.'}
            </span>
          </span>
        </label>
      )}

      {type === 'gasto' && !isAdvanceForm && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border bg-background px-4 py-3">
          <input type="checkbox" checked={lastPayment} onChange={(e) => setLastPayment(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-finax" />
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold text-grafito">Era el último pago (ya no lo pagaré)</span>
            <span className="mt-0.5 block text-[12px] font-medium text-muted-foreground text-pretty">
              Para algo que pagabas cada mes y has dejado, como una suscripción. Este y los anteriores con el mismo motivo o nota dejan de contar como gasto de cada mes.
            </span>
          </span>
        </label>
      )}

      <Field label="Nota (opcional)" hint="Solo se muestra en el detalle del movimiento.">
        <TextArea value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} />
      </Field>

      {saveError && (
        <p role="alert" className="text-[12.5px] font-medium text-negative">
          {saveError}
        </p>
      )}

      <div className="flex gap-3 pt-1">
        {movement && (
          <Button
            type="button"
            variant="secondary"
            aria-label="Eliminar movimiento"
            onClick={() => confirmDeletion(movement, () => open('Editar movimiento', <MovementForm movement={movement} onDone={onDone} />))}
            className="px-4 text-negative"
          >
            <TrashIcon className="h-5 w-5" />
          </Button>
        )}
        <Button type="submit" fullWidth disabled={busy}>
          {submitLabel ?? (movement ? 'Guardar cambios' : 'Añadir movimiento')}
        </Button>
      </div>
    </form>
  )
}
