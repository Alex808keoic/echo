/**
 * GET /api/access — ¿puede usar esta app quien llama? (D-036). Mismo archivo en las cuatro apps.
 * La app lo pregunta al abrirse con el token de Supabase; la respuesta trae el estado y la página
 * del producto en Whop. DELETE borra el pase (al cerrar sesión).
 */
import { authorize, clearPassCookie } from '@/lib/access/server'
import { httpStatusOf } from '@/lib/access/rules'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { verdict, setCookie } = await authorize(request)
  const res = Response.json(verdict, { status: httpStatusOf(verdict.status), headers: { 'cache-control': 'no-store' } })
  if (setCookie) res.headers.append('set-cookie', setCookie)
  return res
}

export async function DELETE() {
  return new Response(null, { status: 204, headers: { 'set-cookie': clearPassCookie(), 'cache-control': 'no-store' } })
}
