'use client'

import { useState } from 'react'
import type { MarketBaseline } from '@/lib/market/moves'
import { readSeason } from '@/lib/market/season'
import { trackRecord, type SeasonEntry } from '@/lib/market/track'
import type { MarketResearch } from '@/lib/market/types'
import { weeklyBrief } from '@/lib/market/weekly'
import { FinancialCard } from './card'

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="text-[12px] font-bold text-grafito">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  )
}

/** «En qué época estamos», qué ha cambiado y el marcador de aciertos (`lib/market/season.ts`, `weekly.ts`, `track.ts`). */
export function SeasonCards({ research, baseline, seasons, owner }: { research: MarketResearch; baseline: MarketBaseline | null; seasons: SeasonEntry[]; owner: boolean }) {
  const [open, setOpen] = useState(false)
  const season = readSeason(research.indicators)
  if (!season) return null
  const weekly = weeklyBrief(research, baseline)
  const track = trackRecord(seasons, research.indicators)
  return (
    <>
      <FinancialCard className="space-y-3">
        <div className="space-y-1">
          <p className="text-[12px] font-semibold text-muted-foreground">En qué época estamos</p>
          <p className="text-[18px] font-extrabold leading-snug text-grafito text-pretty">{season.title}</p>
          <p className="text-[13px] font-medium leading-snug text-grafito/85 text-pretty">{season.summary}</p>
        </div>
        <List title="Lo que lo dice" items={[...season.because, ...season.but]} />
        {owner && <List title="Qué cambia en tu plan" items={season.doing} />}
        {open && (
          <div className="space-y-3 border-t border-border pt-3">
            <List title="El error típico" items={[season.avoid]} />
            <List title="Qué pasó en épocas parecidas" items={[season.past.text]} />
            {season.expensive && <List title="La bolsa está cara" items={[season.expensive]} />}
            <p className="text-[11.5px] font-medium leading-snug text-muted-foreground text-pretty">Son pocas épocas y de un solo país: orientan, no dicen qué pasará ahora.</p>
          </div>
        )}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="tap text-[12.5px] font-bold text-finax-dark">
          {open ? 'Ver menos' : 'Ver qué pasó en épocas parecidas'}
        </button>
      </FinancialCard>

      {weekly && (
        <FinancialCard className="space-y-2.5">
          <List title="Qué ha cambiado" items={weekly.lines} />
          {owner && <p className="text-[13px] font-bold leading-snug text-grafito text-pretty">{weekly.todo}</p>}
        </FinancialCard>
      )}

      {owner && seasons.length > 0 && (
        <FinancialCard className="space-y-2">
          <p className="text-[12px] font-bold text-grafito">¿Acierta Finax?</p>
          {track.results.length > 0 ? (
            <>
              <p className="text-[13px] font-medium leading-snug text-grafito/85 text-pretty">
                Lo que cambió por la época fue mejor que lo de siempre en {track.good} de {track.results.length}.
              </p>
              <ul className="space-y-1.5">
                {track.results.slice(0, 6).map((r) => (
                  <li key={`${r.date}${r.what}`} className="text-[12.5px] font-medium leading-snug text-grafito/85 text-pretty">
                    <span className="font-bold text-grafito">
                      {r.good ? 'Acertó' : 'Falló'} · {r.what}
                    </span>{' '}
                    ({day(r.date)}). {r.detail}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-[13px] font-medium leading-snug text-grafito/85 text-pretty">
              {track.nextDate ? `Finax ya está apuntando lo que recomienda. La primera comprobación será a partir del ${day(track.nextDate)}: con menos de 3 meses sería suerte.` : 'Todavía no hay nada que comprobar.'}
            </p>
          )}
        </FinancialCard>
      )}
    </>
  )
}
