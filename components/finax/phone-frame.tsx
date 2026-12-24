import type { ReactNode } from 'react'

interface PhoneFrameProps {
  children: ReactNode
  nav: ReactNode
  /** botón de acción flotante (FAB) fijado sobre la navegación */
  floatingAction?: ReactNode
  /** capa superpuesta al contenido (hojas inferiores, diálogos) */
  overlay?: ReactNode
  /** aviso fijo encima del contenido (p. ej. «Sin conexión»); no se desplaza con él */
  banner?: ReactNode
  /** cambia al cambiar de pantalla para reiniciar el scroll */
  contentKey?: string
  /**
   * Animación de entrada sin View Transitions (navegadores sin soporte): hacia delante, hacia atrás o
   * fundido. Con soporte la anima app/page.tsx y aquí llega `undefined`.
   */
  enter?: ScreenEnter
}

export type ScreenEnter = 'forward' | 'back' | 'fade'

/**
 * El armazón de la app: área de contenido con scroll oculto y navegación inferior fija. Ocupa siempre
 * la pantalla entera (móvil pequeño, grande, girado, plegable o tableta), con el contenido en una columna.
 *
 * En el ordenador (desde 1024 px), la barra lateral (components/desk) lleva las pestañas y la acción principal.
 */
export function PhoneFrame({
  children,
  nav,
  floatingAction,
  overlay,
  banner,
  contentKey,
  enter,
}: PhoneFrameProps) {
  return (
    <div className="relative w-full">
      <div
        className="relative flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)]"
      >
        {banner}
        <div
          key={contentKey}
          className={`finax-screen safe-x no-scrollbar flex-1 overflow-y-auto overflow-x-hidden lg:pb-10 lg:pt-6 ${enter ? `screen-${enter}` : ''}`}
        >
          {children}
        </div>
        {floatingAction && (
          <div className="finax-fab safe-x pointer-events-none absolute inset-x-0 bottom-[calc(80px+max(0.75rem,env(safe-area-inset-bottom)))] z-10 short:bottom-[calc(56px+max(0.375rem,env(safe-area-inset-bottom)))] lg:hidden">
            <div className="mx-auto flex max-w-[640px] justify-end px-5">
              <div className="pointer-events-auto">{floatingAction}</div>
            </div>
          </div>
        )}
        <div className="lg:hidden">{nav}</div>
        {overlay}
      </div>
    </div>
  )
}
