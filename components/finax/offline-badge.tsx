'use client'

import { useEffect, useState } from 'react'

/**
 * «Sin conexión» arriba mientras no hay red. Finax funciona entera sin conexión (los
 * datos viven en IndexedDB y AXIS tiene su motor local); esto solo avisa de que AXIS
 * no usa la IA ni hay datos de mercado nuevos. Con conexión no pinta nada.
 */
export function OfflineBadge() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  if (online) return null
  return (
    <div className="flex justify-center px-5 pt-[calc(0.5rem+env(safe-area-inset-top))] sm:pt-3">
      <p role="status" className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-[12px] font-semibold text-muted-foreground">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 20h.01M8.5 16.43a5 5 0 0 1 7 0M5 12.86a10 10 0 0 1 5.17-2.69M19 12.86a10 10 0 0 0-2.01-1.5M2 8.82a15 15 0 0 1 4.18-2.65M22 8.82a15 15 0 0 0-11.29-3.76M2 2l20 20" />
        </svg>
        Sin conexión · AXIS usa su motor local
      </p>
    </div>
  )
}
