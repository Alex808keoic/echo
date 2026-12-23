'use client'

import { useMemo, useState } from 'react'
import { advanceCents, isAdvance, movementLabel, pendingAdvances, returnedByAdvance } from '@/lib/types'
import { formatCents } from '@/lib/money'
import { formatDayHeading, groupByDay } from '@/lib/dates'
import { PageHeader, IconButton } from '../page-header'
import { FilterTabs } from '../filter-tabs'
import { SearchBar } from '../search-bar'
import { FinancialCard } from '../card'
import { TransactionRow } from '../transaction-row'
import { EmptyState } from '../empty-state'
import { Button } from '../button'
import { ScreenLoading } from '../loading'
import { useSheet } from '../sheet'
import { MOVEMENT_DETAIL_TITLE, MovementDetail } from '../forms/movement-detail'
import { MovementForm } from '../forms/movement-form'
import { IMPORT_STATEMENT_TITLE, ImportStatement } from '../forms/import-statement'
import { ChevronRight, SettingsIcon, SearchIcon } from '../icons'
import { RecurringPending } from '../recurring-pending'
import { useRecurring } from '@/hooks/use-recurring'
import type { ScreenProps } from './types'

const FILTERS = ['Todos', 'Ingresos', 'Gastos'] as const

export function TransactionsScreen({ overview, onNavigate }: ScreenProps) {
  const [filter, setFilter] = useState<string>('Todos')
  const [query, setQuery] = useState('')
  const { open, close } = useSheet()
  const fixed = useRecurring()

  const movements = overview?.movements
  // Nombre de cada fijo, para enseñar «Spotify» en lugar de su categoría.
  const fixedNames = useMemo(() => new Map((fixed?.recurring ?? []).map((r) => [r.id, r.name])), [fixed])
  const filtered = useMemo(() => {
    if (!movements) return []
    const q = query.trim().toLowerCase()
    return movements.filter((m) => {
      const byType =
        filter === 'Todos' ||
        (filter === 'Ingresos' && m.type === 'ingreso') ||
        (filter === 'Gastos' && m.type === 'gasto')
      const byQuery =
        q === '' ||
        movementLabel(m).toLowerCase().includes(q) ||
        (m.recurringId !== undefined && fixedNames.get(m.recurringId)?.toLowerCase().includes(q)) ||
        m.category.toLowerCase().includes(q)
      return byType && byQuery
    })
  }, [movements, filter, query, fixedNames])
  const groups = useMemo(() => groupByDay(filtered), [filtered])

  // Adelantos (2026-11-11): lo que aún te deben de cada uno y los pendientes, para la tarjeta «Te deben».
  const advances = useMemo(() => {
    const all = movements ?? []
    const returned = returnedByAdvance(all)
    const pendingById = new Map(all.filter(isAdvance).map((m) => [m.id, Math.max(0, advanceCents(m) - (returned.get(m.id) ?? 0))]))
    const pending = pendingAdvances(all)
    return { pendingById, pending, totalCents: pending.reduce((t, a) => t + a.pendingCents, 0) }
  }, [movements])

  /** Lo que el usuario está viendo ahora mismo: cuántos y cuánto suman. */
  const shown = useMemo(() => {
    const incomeCents = filtered.filter((m) => m.type === 'ingreso').reduce((t, m) => t + m.amountCents, 0)
    const expenseCents = filtered.filter((m) => m.type === 'gasto').reduce((t, m) => t + m.amountCents, 0)
    return { count: filtered.length, incomeCents, expenseCents }
  }, [filtered])

  if (!overview) return <ScreenLoading />

  const hasAny = overview.movements.length > 0

  return (
    // En el ordenador: la lista, como un extracto, a la izquierda; filtros y herramientas a la derecha, siempre a la vista.
    <div className="space-y-5 px-5 pb-24 pt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:items-start lg:gap-x-6 lg:space-y-0">
      <div className="lg:col-span-2 lg:mb-5">
        <PageHeader
          title="Movimientos"
          action={
            <IconButton label="Ajustes" className="lg:hidden" onClick={() => onNavigate('ajustes')}>
              <SettingsIcon className="h-5 w-5" />
            </IconButton>
          }
        />
      </div>

      <div className="space-y-5 lg:sticky lg:top-0 lg:col-start-2 lg:row-start-2">
      {fixed && <RecurringPending pending={fixed.pending} onSeeAll={() => onNavigate('fijos')} />}

      <button
        type="button"
        onClick={() => onNavigate('fijos')}
        className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-bold text-grafito">Movimientos fijos</span>
          <span className="block text-[12px] font-medium text-muted-foreground text-pretty">
            {!fixed || fixed.recurring.length === 0
              ? 'Nómina, alquiler, suscripciones: te los proponemos cada vez'
              : `${fixed.recurring.length} fijo${fixed.recurring.length === 1 ? '' : 's'}${fixed.pending.length > 0 ? ` · ${fixed.pending.length} por confirmar` : ''}`}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
      </button>

      <button
        type="button"
        onClick={() => open(IMPORT_STATEMENT_TITLE, <ImportStatement onDone={close} />)}
        className="-mt-2 flex w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-bold text-grafito">Importar extracto del banco</span>
          <span className="block text-[12px] font-medium text-muted-foreground text-pretty">Sube el PDF y revisa los movimientos antes de añadirlos</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
      </button>

      {advances.pending.length > 0 && (
        <FinancialCard padded={false} className="px-4 py-3">
          <p className="text-[13.5px] font-bold text-grafito">
            Te deben {formatCents(advances.totalCents)}
          </p>
          <p className="text-[12px] font-medium text-muted-foreground text-pretty">
            Ya salió de tu dinero. Cuando te lo devuelvan, entra en el adelanto y pulsa «Ya me lo ha devuelto».
          </p>
          <div className="mt-2 divide-y divide-border">
            {advances.pending.map(({ movement: m, pendingCents }) => (
              <button
                key={m.id}
                type="button"
                onClick={() => open(MOVEMENT_DETAIL_TITLE, <MovementDetail movement={m} onDone={close} />)}
                className="flex min-h-[44px] w-full items-center gap-3 py-2 text-left transition-opacity active:opacity-60"
              >
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-grafito">
                  {m.porDevolver?.quien ? `${m.porDevolver.quien} · ` : ''}
                  {movementLabel(m)}
                </span>
                <span className="shrink-0 text-[13px] font-bold tabular-nums text-grafito">{formatCents(pendingCents)}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
              </button>
            ))}
          </div>
        </FinancialCard>
      )}

      <FilterTabs options={FILTERS} value={filter} onChange={setFilter} />

      <SearchBar placeholder="Buscar movimiento..." value={query} onChange={setQuery} />

      {shown.count > 0 && (
        // Cada parte entera: a 360 px se partía entre la cifra y «en gastos».
        <p className="-mt-1 flex flex-wrap gap-x-1 text-[13px] text-muted-foreground">
          <span className="whitespace-nowrap">{shown.count === 1 ? '1 movimiento' : `${shown.count} movimientos`}</span>
          {shown.incomeCents > 0 && <span className="whitespace-nowrap">· {formatCents(shown.incomeCents)} en ingresos</span>}
          {shown.expenseCents > 0 && <span className="whitespace-nowrap">· {formatCents(shown.expenseCents)} en gastos</span>}
        </p>
      )}
      </div>

      <div className="lg:col-start-1 lg:row-start-2">
      {groups.length === 0 ? (
        hasAny ? (
          <EmptyState
            title="Sin resultados"
            description="No hemos encontrado movimientos con estos filtros."
            icon={<SearchIcon className="h-6 w-6" />}
          />
        ) : (
          <EmptyState
            title="Aquí empieza tu historia"
            description="Registra tu primer ingreso o gasto para empezar a ver tu dinero con sentido."
            action={
              <Button onClick={() => open('Nuevo movimiento', <MovementForm onDone={close} />)}>
                Añadir movimiento
              </Button>
            }
          />
        )
      ) : (
        // key = filtro: al cambiar Todos/Ingresos/Gastos la lista entra con suavidad (al buscar, no).
        <div key={filter} className="content-swap space-y-5 lg:space-y-0 lg:divide-y lg:divide-border lg:overflow-hidden lg:rounded-3xl lg:border lg:border-border lg:bg-card">
          {groups.map((group) => (
            <section key={group.date} className="lg:grid lg:grid-cols-[112px_minmax(0,1fr)] lg:gap-x-4 lg:px-6 lg:py-2">
              <h2 className="mb-2 text-[13px] font-bold text-muted-foreground lg:mb-0 lg:pt-[22px]">
                {formatDayHeading(group.date)}
              </h2>
              <FinancialCard padded={false} className="px-4 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-0 lg:shadow-none">
                <div className="divide-y divide-border lg:divide-y-0">
                  {group.items.map((m) => (
                    <TransactionRow
                      key={m.id}
                      movement={m}
                      fixedName={m.recurringId ? fixedNames.get(m.recurringId) : undefined}
                      pendingCents={advances.pendingById.get(m.id)}
                      onClick={() => open(MOVEMENT_DETAIL_TITLE, <MovementDetail movement={m} onDone={close} />)}
                    />
                  ))}
                </div>
              </FinancialCard>
            </section>
          ))}
        </div>
      )}
      </div>
    </div>
  )
}
