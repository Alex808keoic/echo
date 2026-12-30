'use client'

import { useLiveQuery } from 'dexie-react-hooks'
import { groupMemories, memoryDate, type MemoryView } from '@/lib/axis/chat/memory-editor'
import type { UserMemory } from '@/lib/axis/chat/types'
import { describeFact } from '@/lib/axis/profile/describe'
import type { MemoryFact } from '@/lib/axis/profile/types'
import { deleteUserMemory, listUserMemories, setNotePlanIgnored } from '@/lib/db/axis-memories'
import { listObjectives } from '@/lib/db/objectives'
import { SubPageHeader, IconButton } from '../page-header'
import { FinancialCard } from '../card'
import { EmptyState } from '../empty-state'
import { Button } from '../button'
import { Confirm } from '../confirm'
import { ScreenLoading } from '../loading'
import { useSheet } from '../sheet'
import { MemoryForm } from '../forms/memory-form'
import { ConvertNoteForm } from '../forms/convert-note-form'
import { NoteImpact } from '../note-impact'
import { useFinancialOverview } from '@/hooks/use-financial-overview'
import { NOTE_USE_LABEL, type NoteUse } from '@/lib/axis/plan/note-auto'
import { ProfileForm } from '../forms/profile-form'
import { deriveProfile } from '@/lib/axis/profile/derive'
import { answeredCount, PROFILE_QUESTIONS } from '@/lib/axis/profile/questionnaire'
import { PlusIcon, TrashIcon } from '../icons'
import { AxisMark } from '../axis-mark'
import type { ScreenProps } from './types'

/**
 * «Lo que AXIS sabe de ti»: todas las memorias de AXIS, qué hace con cada una
 * y de dónde vienen. Crear, editar y borrar pasa por la misma vía que el chat.
 */
export function MemoryScreen({ onBack }: ScreenProps) {
  const memories = useLiveQuery(listUserMemories, [])
  const objectives = useLiveQuery(listObjectives, [])
  const { open, close } = useSheet()
  const overview = useFinancialOverview()

  if (memories === undefined) return <ScreenLoading />

  const describe = (fact: MemoryFact) => describeFact(fact, (id) => objectives?.find((o) => o.id === id)?.name)
  const { facts, notes } = groupMemories(memories, describe)
  const openNew = () => open('Añadir memoria', <MemoryForm memories={memories} onDone={close} />)
  const openProfile = () => open('Tu perfil', <ProfileForm memories={memories} onDone={close} />)
  // Los datos del cuestionario (horizonte, riesgo, ingresos, edad) se cambian desde el cuestionario.
  const openEdit = (m: UserMemory) =>
    m.fact && PROFILE_QUESTIONS.some((q) => q.id === m.fact?.kind) ? openProfile() : open('Editar memoria', <MemoryForm memory={m} memories={memories} onDone={close} />)
  const openForm = (m: UserMemory) => open('Usar en tu plan', <ConvertNoteForm note={m} memories={memories} onDone={close} />)
  // Primero, «Esto cambia tu plan así» (fase 4); el formulario de datos queda como alternativa.
  const openConvert = (m: UserMemory) =>
    overview ? open('Usar en tu plan', <NoteImpact overview={overview} note={m} onDone={close} onConvertInstead={() => openForm(m)} />) : openForm(m)
  const togglePlan = (m: UserMemory) => void setNotePlanIgnored(m.id, m.planIgnored !== true)
  const confirmDelete = (v: MemoryView) =>
    open(
      '¿Eliminar esta memoria?',
      <Confirm
        message={`AXIS dejará de usar este dato como memoria: «${v.title}».`}
        confirmLabel="Eliminar"
        destructive
        onCancel={close}
        onConfirm={async () => {
          await deleteUserMemory(v.memory.id)
          close()
        }}
      />,
    )

  return (
    <div className="space-y-6 px-5 pb-8 pt-3">
      <SubPageHeader
        title="Lo que AXIS sabe de ti"
        subtitle="Lo que recuerda y para qué lo usa"
        onBack={onBack}
        action={
          <IconButton label="Añadir memoria" onClick={openNew}>
            <PlusIcon className="h-5 w-5" />
          </IconButton>
        }
      />

      <ProfileCard memories={memories} onOpen={openProfile} />

      {memories.length === 0 ? (
        <EmptyState
          title="AXIS todavía no tiene memorias guardadas"
          description="Puedes contarle algo en la conversación o añadirlo tú: una nota, un ingreso de cada semana o de cada mes, o el mínimo de dinero líquido que quieres tener siempre."
          action={<Button onClick={openNew}>Añadir memoria</Button>}
        />
      ) : (
        <>
          {facts.length > 0 && <Section title="Datos que tengo en cuenta" items={facts} onEdit={openEdit} onDelete={confirmDelete} />}
          {notes.length > 0 && (
            <Section
              title="Notas"
              items={notes}
              onEdit={openEdit}
              onDelete={confirmDelete}
              onConvert={openConvert}
              onTogglePlan={togglePlan}
              noteUses={new Map((overview?.noteUses ?? []).map((u) => [u.noteId, u]))}
            />
          )}
          <Button variant="secondary" fullWidth onClick={openNew} icon={<PlusIcon className="h-4 w-4" />}>
            Añadir memoria
          </Button>
        </>
      )}

      <p className="flex gap-2.5 rounded-2xl bg-muted px-4 py-3 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">
        <AxisMark size={16} className="mt-0.5 shrink-0" />
        <span>
          Estas memorias se guardan en este dispositivo. Cuando conversas con AXIS, se envían al servidor de Finax y al proveedor de IA para
          poder responderte. Se borran al eliminarlas aquí o con «Borrar todos los datos» en Ajustes.
        </span>
      </p>
    </div>
  )
}

interface SectionProps {
  title: string
  items: MemoryView[]
  onEdit: (m: UserMemory) => void
  onDelete: (v: MemoryView) => void
  /** Solo en las notas: convertirlas en un dato para el plan, o marcar que no cuentan. */
  onConvert?: (m: UserMemory) => void
  onTogglePlan?: (m: UserMemory) => void
  /** Qué hace AXIS con cada nota (2026-12-11: las que entiende cuentan solas). */
  noteUses?: ReadonlyMap<string, NoteUse>
}

const NOTE_USE_TONE: Record<NoteUse['status'], string> = {
  applied: 'bg-finax-soft text-finax-dark',
  matches: 'bg-finax-soft text-finax-dark',
  suggests: 'bg-axis-soft text-axis-indigo',
  context: 'bg-muted text-muted-foreground',
  unread: 'bg-negative/8 text-negative',
}

/** El botón de cada nota: decirle qué es si no la entiende, o confirmar el importe que ha estimado. */
const NOTE_ACTION: Partial<Record<NoteUse['status'], string>> = { unread: 'Decirle qué es', applied: 'Confirmar o ajustar' }

function Section({ title, items, onEdit, onDelete, onConvert, onTogglePlan, noteUses }: SectionProps) {
  return (
    <section>
      <h2 className="mb-3 text-[17px] font-bold tracking-tight text-grafito">{title}</h2>
      <ul className="space-y-3">
        {items.map((v) => {
          const use = noteUses?.get(v.memory.id)
          const action = use ? NOTE_ACTION[use.status] : 'Usar en tu plan'
          return (
          <li key={v.memory.id}>
            <FinancialCard className="space-y-2">
              <p className="text-[14px] font-bold leading-snug text-grafito text-pretty">{v.title}</p>
              <p className="text-[11.5px] font-semibold text-muted-foreground">
                {v.sourceLabel} · {memoryDate(v.memory)}
              </p>
              {use && (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${NOTE_USE_TONE[use.status]}`}>{NOTE_USE_LABEL[use.status]}</span>
                  {use.title && <span className="text-[12px] font-semibold text-grafito">{use.title}</span>}
                </p>
              )}
              <p className="text-[12.5px] font-medium leading-snug text-grafito/75 text-pretty">{use ? use.summary : v.usage}</p>
              {onConvert && action && v.memory.planIgnored !== true && v.memory.planChange === undefined && (
                <Button variant="secondary" fullWidth onClick={() => onConvert(v.memory)}>
                  {action}
                </Button>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                {v.editable && (
                  <button type="button" onClick={() => onEdit(v.memory)} className="tap text-[12.5px] font-semibold text-axis-indigo underline-offset-2 hover:underline">
                    Editar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDelete(v)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-muted-foreground transition-colors hover:text-negative"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  Eliminar
                </button>
                {onTogglePlan && (
                  <button type="button" onClick={() => onTogglePlan(v.memory)} className="tap text-[12.5px] font-semibold text-muted-foreground underline-offset-2 hover:underline">
                    {v.memory.planIgnored ? 'Volver a tenerla en cuenta' : 'No cuenta para el plan'}
                  </button>
                )}
              </div>
            </FinancialCard>
          </li>
          )
        })}
      </ul>
    </section>
  )
}

/** «Tu perfil»: cuántas preguntas del cuestionario tiene respondidas y acceso a responderlas o cambiarlas. */
function ProfileCard({ memories, onOpen }: { memories: UserMemory[]; onOpen: () => void }) {
  const answered = answeredCount(deriveProfile(memories))
  const total = PROFILE_QUESTIONS.length
  const complete = answered === total
  return (
    <FinancialCard className="space-y-3">
      <div>
        <p className="text-[15px] font-bold text-grafito">Tu perfil</p>
        <p className="mt-1 text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
          {answered === 0
            ? `${total} preguntas rápidas para conocerte: tus plazos, el riesgo, tu trabajo, quién depende de ti, tus ingresos y tu edad.`
            : complete
              ? 'Has respondido todas las preguntas. Puedes cambiarlas cuando quieras.'
              : `Has respondido ${answered} de ${total} preguntas.`}
        </p>
      </div>
      <Button variant={complete ? 'secondary' : 'primary'} fullWidth onClick={onOpen}>
        {answered === 0 ? 'Responder' : complete ? 'Cambiar respuestas' : 'Completar'}
      </Button>
    </FinancialCard>
  )
}
