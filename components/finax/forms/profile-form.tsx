'use client'

import { useState, type FormEvent } from 'react'
import { evictionPreviewAll } from '@/lib/axis/chat/memory-editor'
import { CHAT_LIMITS, type UserMemory } from '@/lib/axis/chat/types'
import { deriveProfile } from '@/lib/axis/profile/derive'
import { describeFact } from '@/lib/axis/profile/describe'
import { answersFromProfile, birthDateProposal, PROFILE_QUESTIONS, profileProposals, questionsFor, type ProfileAnswers } from '@/lib/axis/profile/questionnaire'
import { ageOn } from '@/lib/axis/profile/derive'
import { isValidBirthDate } from '@/lib/axis/profile/types'
import { todayISO } from '@/lib/dates'
import { Field, TextInput } from '../field'
import { listUserMemories, saveMemoryProposals, touchUserMemories } from '@/lib/db/axis-memories'
import { writeErrorMessage } from '@/lib/db/storage-errors'
import { cn } from '@/lib/utils'
import { Button } from '../button'

interface ProfileFormProps {
  memories: UserMemory[]
  onDone: () => void
}

/**
 * Cuestionario «Tu perfil»: cuatro preguntas con respuesta cerrada. Se guardan
 * como memorias por la misma vía que el resto (todo o nada, sin olvidar
 * memorias sin confirmarlo). Ninguna pregunta es obligatoria.
 */
export function ProfileForm({ memories, onDone }: ProfileFormProps) {
  const profile = deriveProfile(memories)
  const current = answersFromProfile(profile)
  const [answers, setAnswers] = useState<ProfileAnswers>(current)
  // Fecha de nacimiento (2026-12-12): con ella, la edad sale sola y no hace falta «¿Eres mayor de edad?».
  const [birthDate, setBirthDate] = useState(profile.birthDate ?? '')
  const birthValid = birthDate === '' || isValidBirthDate(birthDate)
  const adultNow = birthDate !== '' && birthValid ? ageOn(birthDate, todayISO()) >= 18 : answers.adult === undefined ? undefined : PROFILE_QUESTIONS.find((q) => q.id === 'adult')?.options[answers.adult]?.fact.value === true
  const questions = questionsFor({ adult: adultNow }).filter((q) => !(q.id === 'adult' && birthDate !== '' && birthValid))
  const [evicting, setEvicting] = useState<UserMemory[] | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const birthProposal = birthValid && birthDate !== '' ? birthDateProposal(birthDate, profile.birthDate) : null
  const proposals = [...profileProposals(answers, current), ...(birthProposal ? [birthProposal] : [])]
  // Respuestas guardadas: si al revisarlas siguen igual, se marcan como revisadas (para el resumen del año).
  const answered = memories.filter((m) => m.fact && (m.fact.kind === 'birthDate' || PROFILE_QUESTIONS.some((q) => q.id === m.fact?.kind)))
  async function keep() {
    setBusy(true)
    try {
      await touchUserMemories(answered.map((m) => m.id))
      onDone()
    } catch (error) {
      setSaveError(writeErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const choose = (id: keyof ProfileAnswers, index: number) => {
    // Actualización funcional: dos pulsaciones seguidas no se pisan.
    setAnswers((prev) => ({ ...prev, [id]: index }))
    setEvicting(null)
    setSaveError(null)
  }

  async function save(confirmed: readonly string[]) {
    if (proposals.length === 0) return
    setBusy(true)
    try {
      // Vista previa con las memorias guardadas AHORA, no con las de cuando se abrió el cuestionario.
      const evicted = evictionPreviewAll(await listUserMemories(), proposals)
      if (evicted.some((m) => !confirmed.includes(m.id))) {
        setEvicting(evicted)
        return
      }
      const outcome = await saveMemoryProposals(proposals, Date.now(), confirmed)
      if (outcome.action === 'saved') onDone()
      else if (outcome.action === 'needs-confirmation') setEvicting(outcome.evicted)
      else setSaveError('No se han podido guardar las respuestas.')
    } catch (error) {
      console.error('Finax: el perfil no se ha guardado', error)
      setSaveError(writeErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void save([])
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-[12.5px] font-medium leading-snug text-muted-foreground text-pretty">
        Con esto AXIS podrá ajustar a ti lo que te propone. Puedes dejar sin responder lo que prefieras y cambiarlo cuando quieras.
      </p>
      <Field label="¿Cuándo naciste?" hint="Con tu fecha de nacimiento, tu plan sabe tu edad y calcula cuánto tendrías a tus 18." error={birthValid ? undefined : 'Revisa la fecha.'}>
        <TextInput type="date" value={birthDate} max={todayISO()} onChange={(e) => { setBirthDate(e.target.value); setEvicting(null); setSaveError(null) }} />
      </Field>
      {questions.map((q) => (
        <fieldset key={q.id} className="space-y-2">
          <legend className="mb-2 text-[13.5px] font-bold leading-snug text-grafito text-pretty">{q.title}</legend>
          {q.hint && <p className="-mt-1 text-[12px] font-medium leading-snug text-muted-foreground text-pretty">{q.hint}</p>}
          <div className="grid gap-2">
            {q.options.map((o, index) => {
              const active = answers[q.id] === index
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose(q.id, index)}
                  className={cn(
                    'min-h-11 rounded-2xl border px-4 py-2.5 text-left text-[13px] font-semibold leading-snug transition-colors',
                    active ? 'border-finax-dark bg-finax-dark text-white' : 'border-border bg-card text-grafito hover:bg-muted',
                  )}
                >
                  {o.label}
                </button>
              )
            })}
          </div>
        </fieldset>
      ))}

      {saveError && <p className="text-[12.5px] font-medium text-negative">{saveError}</p>}

      {evicting && evicting.length > 0 ? (
        <div className="space-y-3 rounded-2xl border border-negative/20 bg-card px-4 py-3">
          <p className="text-[13px] font-medium leading-snug text-grafito/85 text-pretty">
            AXIS guarda como máximo {CHAT_LIMITS.MAX_MEMORIES} memorias. Para guardar tus respuestas, olvidaré:
          </p>
          <ul className="space-y-0.5">
            {evicting.map((m) => (
              <li key={m.id} className="text-[12.5px] font-semibold text-grafito">«{m.fact ? describeFact(m.fact) : m.content}»</li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setEvicting(null)}>
              Cancelar
            </Button>
            <Button type="button" disabled={busy} className="bg-negative shadow-none hover:bg-negative/90" onClick={() => void save(evicting.map((m) => m.id))}>
              Guardar y olvidar
            </Button>
          </div>
        </div>
      ) : proposals.length === 0 && answered.length > 0 ? (
        <Button type="button" fullWidth disabled={busy} onClick={() => void keep()}>
          Sigue todo igual
        </Button>
      ) : (
        <Button type="submit" fullWidth disabled={busy || proposals.length === 0 || !birthValid}>
          Guardar respuestas
        </Button>
      )}
    </form>
  )
}
