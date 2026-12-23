import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ChevronLeft } from './icons'

interface PageHeaderProps {
  title: string
  subtitle?: string
  action?: ReactNode
}

/**
 * Cabecera de pantalla: título grande + subtítulo opcional a la izquierda,
 * acción (icono) opcional a la derecha.
 */
export function PageHeader({ title, subtitle, action }: PageHeaderProps) {
  return (
    <header className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[26px] lg:text-[30px] font-extrabold leading-tight tracking-tight text-grafito text-balance">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-[13px] font-medium text-muted-foreground text-pretty">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}

interface SectionHeaderProps {
  title: string
  actionLabel?: string
  onAction?: () => void
}

/** Cabecera de sección con enlace "Ver todos / Ver todas" a la derecha. */
export function SectionHeader({ title, actionLabel, onAction }: SectionHeaderProps) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-[17px] font-bold tracking-tight text-grafito">{title}</h2>
      {actionLabel && (
        <button
          onClick={onAction}
          className="relative text-[13px] font-semibold text-finax-dark transition-colors hover:text-grafito after:absolute after:-inset-x-2 after:-inset-y-2.5"
        >
          {actionLabel}
        </button>
      )}
    </div>
  )
}

interface IconButtonProps {
  children: ReactNode
  label: string
  onClick?: () => void
  variant?: 'plain' | 'circle'
  className?: string
}

/** Botón de icono redondo usado en cabeceras (perfil, ajustes...). */
export function IconButton({ children, label, onClick, variant = 'circle', className }: IconButtonProps) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className={cn(
        variant === 'circle'
          ? 'flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-grafito shadow-[0_2px_8px_-6px_rgba(31,41,55,0.3)] transition-colors hover:bg-muted'
          : '-mr-1 flex h-10 w-10 items-center justify-center rounded-full text-grafito transition-colors hover:bg-muted',
        className,
      )}
    >
      {children}
    </button>
  )
}

interface SubPageHeaderProps {
  title: string
  subtitle?: string
  onBack: () => void
  action?: ReactNode
}

/** Cabecera de pantalla secundaria: botón «atrás» + título. */
export function SubPageHeader({ title, subtitle, onBack, action }: SubPageHeaderProps) {
  return (
    <header className="flex items-start gap-3">
      <IconButton label="Volver" onClick={onBack}>
        <ChevronLeft className="h-5 w-5" />
      </IconButton>
      <div className="min-w-0 flex-1">
        <h1 className="pt-1 text-[22px] lg:pt-0.5 lg:text-[26px] font-extrabold leading-tight tracking-tight text-grafito text-balance">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-[12.5px] font-medium text-muted-foreground text-pretty">{subtitle}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}
