/** Lo propio de Finax en los textos legales (`lib/legal/content.ts`). */
import type { LegalApp } from './content'

export const LEGAL_APP: LegalApp = {
  name: 'Finax',
  url: 'https://finax-app.vercel.app',
  what: 'una app de finanzas personales para apuntar tus ingresos y gastos, seguir tus objetivos de ahorro y aprender a invertir, con una guía y AXIS para explicártelo.',
  access: 'Finax se abre con la suscripción a Finax o con el Pack completo. La compra se vincula una vez en la app AXIS.',
  local:
    'Lo que apuntas en Finax se guarda en tu dispositivo: tus cuentas, movimientos, objetivos, inversiones y tus conversaciones con AXIS. Si importas un extracto del banco, se lee en tu dispositivo.',
  cloud: [
    'Una copia de tus datos de Finax, para tenerlos en otro dispositivo. Puedes borrarla desde Ajustes («Borrar la copia de la nube»).',
    'Si lo activas en Ajustes, un resumen mensual para la app AXIS, con lo habitual de cada mes. Nunca tus movimientos uno a uno. «Dejar de compartir» lo borra.',
  ],
  ai: 'Cuando pides un análisis o hablas con AXIS, la IA recibe un resumen de tus finanzas (patrimonio, ingresos y gastos del mes, objetivos e inversiones) y tu mensaje. Lo procesa Cloudflare Workers AI; si falla, Groq, y si también falla, Google Gemini.',
  aiProviders: ['Cloudflare: la IA principal.', 'Groq y Google Gemini: la IA de reserva, solo si la principal falla.'],
  extras: [],
  extraProviders: [],
  warnings: [
    'Finax da información general y educativa. No es asesoramiento financiero ni de inversión personalizado, y no somos una empresa de servicios de inversión registrada en la CNMV.',
    'Finax no mueve tu dinero ni da órdenes a ningún banco o bróker: cualquier decisión la tomas y la haces tú.',
    'Invertir tiene riesgo: puedes perder parte o todo lo invertido, y lo que pasó en el pasado no asegura lo que pasará.',
  ],
}
