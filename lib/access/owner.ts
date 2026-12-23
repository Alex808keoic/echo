'use client'

/**
 * ¿Es la cuenta del dueño (lista blanca, `ALLOWED_EMAILS`)? Solo a ella Finax le enseña productos exactos y las
 * recomendaciones de «Qué podría pasar» (2026-12-23): a quien paga una suscripción, información general por tipo de
 * producto. Lo decide el servidor (`/api/access`); ante la duda, no.
 */
import { createContext, useContext } from 'react'

export const OwnerContext = createContext(false)
export const useOwner = (): boolean => useContext(OwnerContext)
