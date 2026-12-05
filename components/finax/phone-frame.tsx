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
 * Maqueta de dispositivo: marco redondeado, área de contenido con scroll
 * oculto y navegación inferior fija. A pantalla completa en móvil.
 *
 * En el ordenador (desde 1024 px) deja de ser un móvil dibujado: ocupa toda la ventana, el
 * contenido se reparte a lo ancho y la navegación flota abajo en el centro, como un dock.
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
    <div className="relative mx-auto w-full sm:max-w-[400px] lg:max-w-none">
      <div
        className="relative flex h-dvh flex-col overflow-hidden bg-background sm:h-[calc(100dvh-2rem)] sm:min-h-[640px] sm:max-h-[860px] sm:rounded-[2.75rem] sm:border-[6px] sm:border-grafito/90 sm:shadow-[0_40px_80px_-30px_rgba(31,41,55,0.45)] lg:h-dvh lg:max-h-none lg:min-h-0 lg:rounded-none lg:border-0 lg:shadow-none"
      >
        {banner}
        <div
          key={contentKey}
          className={`finax-screen no-scrollbar flex-1 overflow-y-auto overflow-x-hidden sm:pt-4 lg:pb-28 lg:pt-8 ${enter ? `screen-${enter}` : ''}`}
        >
          {children}
        </div>
        {floatingAction && (
          <div className="finax-fab pointer-events-none absolute inset-x-0 bottom-[92px] z-10 flex justify-end px-5 lg:bottom-8 lg:px-8">
            <div className="pointer-events-auto">{floatingAction}</div>
          </div>
        )}
        {/* En el ordenador, la barra flota abajo en el centro (dock), siempre por encima del contenido (globals.css). */}
        <div className="finax-dock lg:pointer-events-none lg:absolute lg:inset-x-0 lg:bottom-6 lg:z-20 lg:flex lg:justify-center">
          <div className="lg:pointer-events-auto lg:w-[480px]">{nav}</div>
        </div>
        {overlay}
      </div>
    </div>
  )
}
