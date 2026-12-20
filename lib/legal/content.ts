/**
 * Textos legales: Privacidad, Términos y Reembolsos.
 *
 * Mismo archivo en AXIS, AXTHLETICS, Mentax y Finax. Lo propio de cada app (qué guarda, qué manda a la
 * IA, sus avisos) va en `lib/legal/app.ts`. Si cambia un dato común (titular, email, política de
 * reembolsos), se cambia aquí y se copia a las cuatro.
 */

export const LEGAL_OWNER = 'Alex Gisbert Salminen'
export const LEGAL_EMAIL = 'alexgisbertsalminen@gmail.com'
export const LEGAL_UPDATED = '20 de diciembre de 2026'
/** Días para pedir el reembolso completo desde el primer pago de una suscripción. */
export const REFUND_DAYS = 14

export const LEGAL_PATHS = ['/privacidad', '/terminos', '/reembolsos'] as const
export type LegalPath = (typeof LEGAL_PATHS)[number]

export function isLegalPath(pathname: string | null | undefined): boolean {
  const clean = (pathname ?? '').replace(/\/+$/, '')
  return (LEGAL_PATHS as readonly string[]).includes(clean)
}

/** Lo que cambia entre las cuatro apps. */
export interface LegalApp {
  /** «AXIS», «AXTHLETICS», «Mentax», «Finax». */
  name: string
  /** La dirección pública, sin barra final. */
  url: string
  /** Qué es, en una frase que sigue a «{name} es…». */
  what: string
  /** Qué suscripción abre la app, en una frase. */
  access: string
  /** Qué se guarda en el dispositivo. */
  local: string
  /** Qué se guarda en la nube con tu cuenta (además de tu cuenta y la vinculación con Whop). */
  cloud: string[]
  /** Qué recibe la IA y de quién. */
  ai: string
  /** Proveedores de IA, para la lista de proveedores. */
  aiProviders: string[]
  /** Otros tratamientos propios de la app (recordatorios, analítica…). */
  extras: string[]
  /** Otros proveedores propios de la app. */
  extraProviders: string[]
  /** Avisos importantes de uso (salud, dinero…). */
  warnings: string[]
}

export interface LegalSection {
  heading: string
  paragraphs?: string[]
  list?: string[]
}

export interface LegalDoc {
  path: LegalPath
  title: string
  intro: string
  sections: LegalSection[]
}

const contact = `Para cualquier duda o petición, escribe a ${LEGAL_EMAIL}.`

export function privacyDoc(app: LegalApp): LegalDoc {
  return {
    path: '/privacidad',
    title: 'Privacidad',
    intro: `Qué datos usa ${app.name}, para qué y qué puedes hacer con ellos.`,
    sections: [
      {
        heading: 'Quién es el responsable',
        paragraphs: [`${LEGAL_OWNER} es el responsable de tus datos en ${app.name} (${app.url}). ${contact}`],
      },
      {
        heading: 'Lo que se queda en tu dispositivo',
        paragraphs: [app.local, 'Esos datos están en tu navegador: si borras los datos del sitio o desinstalas la app, se borran de ese dispositivo.'],
      },
      {
        heading: 'Tu cuenta y tu suscripción',
        list: [
          'Para entrar usas tu cuenta de Google. Se guardan tu email y un identificador de usuario, para saber que eres tú en cualquier dispositivo.',
          'El pago lo gestiona Whop, que es donde compras la suscripción. Nunca vemos los datos de tu tarjeta. Al vincular tu compra se guarda tu identificador de usuario de Whop junto a tu cuenta, y cada cierto tiempo se pregunta a Whop si tu suscripción sigue activa.',
          'Se usa una cookie técnica firmada para recordar durante unas horas que tu acceso está comprobado. No hay cookies de publicidad.',
        ],
      },
      {
        heading: 'Lo que se guarda en la nube',
        paragraphs: ['Con tu cuenta, en servidores de la Unión Europea, y protegido para que solo tu cuenta pueda leerlo:'],
        list: app.cloud,
      },
      {
        heading: 'La inteligencia artificial',
        paragraphs: [
          app.ai,
          'La app no guarda lo que se envía a la IA: lo usa para responderte y lo descarta. El proveedor de IA lo procesa para generar la respuesta, según sus propias condiciones.',
        ],
      },
      ...(app.extras.length > 0 ? [{ heading: 'Otros datos', list: app.extras }] : []),
      {
        heading: 'Datos técnicos',
        paragraphs: [
          'Como cualquier web, el servidor registra datos técnicos de cada petición (dirección IP, fecha, página pedida) para que funcione y para protegerla de abusos. Se conservan poco tiempo y no se usan para nada más.',
        ],
      },
      {
        heading: 'Por qué podemos usarlos',
        list: [
          'Para darte el servicio que contratas (tu cuenta, tu suscripción, la copia en la nube y la IA): es necesario para cumplir el contrato.',
          'Lo que activas tú (por ejemplo, compartir con AXIS): porque das tu consentimiento, y puedes retirarlo cuando quieras desde la app.',
          'Los datos técnicos y de seguridad: por el interés legítimo en que el servicio funcione y no se abuse de él.',
        ],
      },
      {
        heading: 'Con quién se comparten',
        paragraphs: [
          'Solo con los proveedores que hacen funcionar el servicio, que tratan los datos por nuestra cuenta. No se venden ni se usan para publicidad.',
        ],
        list: [
          'Vercel: aloja la web y el servidor.',
          'Supabase: cuentas y datos en la nube (Unión Europea).',
          'Google: inicio de sesión.',
          'Whop: venta y gestión de la suscripción.',
          ...app.aiProviders,
          ...app.extraProviders,
        ],
      },
      {
        heading: 'Fuera de la Unión Europea',
        paragraphs: [
          'Algunos de esos proveedores son de Estados Unidos y pueden tratar datos allí. Lo hacen con las garantías que exige el RGPD, como el Marco de Privacidad de Datos UE-EE. UU. o las cláusulas contractuales tipo de la Comisión Europea.',
        ],
      },
      {
        heading: 'Cuánto tiempo',
        paragraphs: [
          'Tu cuenta y lo que hay en la nube se conservan mientras uses el servicio. Si pides borrar tu cuenta, se borra en un máximo de 30 días, salvo lo que la ley obligue a guardar (por ejemplo, los datos de las compras, que gestiona Whop).',
        ],
      },
      {
        heading: 'Tus derechos',
        paragraphs: [
          `Puedes pedir ver tus datos, corregirlos, borrarlos, llevártelos, limitar su uso u oponerte a él escribiendo a ${LEGAL_EMAIL} desde el email de tu cuenta. Te responderemos en un máximo de un mes.`,
          'Si crees que no se respetan tus derechos, puedes reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).',
        ],
      },
      {
        heading: 'Menores de edad',
        paragraphs: [
          `Si tienes menos de 14 años, necesitas que tu madre, padre o tutor dé el consentimiento por ti antes de usar ${app.name}.`,
        ],
      },
      {
        heading: 'Cambios',
        paragraphs: ['Si esta política cambia de forma importante, lo verás en la app antes de que se aplique.'],
      },
    ],
  }
}

export function termsDoc(app: LegalApp): LegalDoc {
  return {
    path: '/terminos',
    title: 'Términos de uso',
    intro: `Las condiciones para usar ${app.name}. Al suscribirte y usar la app, las aceptas.`,
    sections: [
      {
        heading: 'Quién ofrece el servicio',
        paragraphs: [`${app.name} (${app.url}) es un servicio de ${LEGAL_OWNER}. ${contact}`],
      },
      { heading: `Qué es ${app.name}`, paragraphs: [`${app.name} es ${app.what}`] },
      {
        heading: 'Cuenta y acceso',
        paragraphs: [
          `Para usar ${app.name} entras con tu cuenta de Google y necesitas una suscripción activa en Whop. ${app.access}`,
          'La cuenta es personal: no la compartas ni intentes saltarte la comprobación del acceso.',
        ],
      },
      {
        heading: 'Suscripción y pago',
        list: [
          'La suscripción se compra y se paga en Whop, al precio que ves allí al comprar, impuestos incluidos.',
          'Se renueva sola cada mes hasta que la canceles.',
          'Puedes cancelarla cuando quieras desde tu cuenta de Whop. Sigues teniendo acceso hasta el final del periodo que ya has pagado, y no se te vuelve a cobrar.',
          `Si cambia el precio, te avisaremos antes de la siguiente renovación, y podrás cancelar si no estás de acuerdo.`,
          `Los reembolsos se explican en la página de Reembolsos (${app.url}/reembolsos).`,
        ],
      },
      { heading: 'Avisos importantes', list: [...app.warnings, 'La IA puede equivocarse. Revisa lo importante antes de actuar.'] },
      {
        heading: 'Uso correcto',
        list: [
          'Usa la app para ti y de forma razonable.',
          'No intentes dañar el servicio, sobrecargarlo, copiarlo ni acceder a datos de otras personas.',
          'No uses la IA para fines ilegales ni para generar contenido dañino.',
        ],
        paragraphs: ['Si alguien incumple estas condiciones de forma grave, podemos cerrar su acceso.'],
      },
      {
        heading: 'Disponibilidad y cambios',
        paragraphs: [
          'Intentamos que la app funcione siempre, pero puede haber fallos o paradas por mantenimiento. La app puede mejorar y cambiar con el tiempo. Si un cambio te quita algo importante de lo que pagas, podrás cancelar y pedir el reembolso del periodo que no hayas podido usar.',
        ],
      },
      {
        heading: 'Responsabilidad',
        paragraphs: [
          'Las decisiones que tomes con la ayuda de la app son tuyas. No respondemos de los daños indirectos ni de los que vengan de un mal uso de la app, salvo en los casos en que la ley no permita limitar esa responsabilidad. Nada de esto limita tus derechos como consumidor.',
        ],
      },
      {
        heading: 'Cambios en estos términos',
        paragraphs: ['Si estos términos cambian de forma importante, te avisaremos en la app antes de que se apliquen.'],
      },
      {
        heading: 'Ley aplicable',
        paragraphs: [
          'Se aplica la ley española. Si hay un conflicto, puedes acudir a los tribunales de tu domicilio. Antes, escríbenos: casi todo se arregla hablando.',
        ],
      },
    ],
  }
}

export function refundsDoc(app: LegalApp): LegalDoc {
  return {
    path: '/reembolsos',
    title: 'Reembolsos',
    intro: `Cómo cancelar y cómo pedir que te devuelvan el dinero de ${app.name}.`,
    sections: [
      {
        heading: `${REFUND_DAYS} días para probar`,
        paragraphs: [
          `Si no te convence, pide el reembolso en los ${REFUND_DAYS} días siguientes a tu primer pago de una suscripción y te devolvemos el importe completo, sin tener que dar explicaciones.`,
        ],
      },
      {
        heading: 'Cómo pedirlo',
        paragraphs: [
          `Escribe a ${LEGAL_EMAIL} desde el email de tu cuenta, o pídelo desde tu compra en Whop. Indica qué suscripción quieres reembolsar.`,
          `Te devolvemos el dinero en un máximo de ${REFUND_DAYS} días, por el mismo medio con el que pagaste. Al reembolsar, la suscripción se cancela y el acceso se cierra.`,
        ],
      },
      {
        heading: 'Las renovaciones',
        paragraphs: [
          'Las renovaciones de los meses siguientes no se reembolsan, pero puedes cancelar cuando quieras y no se te volverá a cobrar. Mantienes el acceso hasta el final del mes que ya has pagado.',
          'Si un fallo nuestro te impide usar la app durante un tiempo importante, escríbenos y te devolvemos la parte que no hayas podido usar.',
        ],
      },
      {
        heading: 'Cómo cancelar',
        paragraphs: ['Entra en whop.com con tu cuenta, abre tu suscripción y cancélala. Si tienes cualquier problema, escríbenos y lo hacemos por ti.'],
      },
      {
        heading: 'Tus derechos',
        paragraphs: [
          `Esta política no limita los derechos que te da la ley como consumidor. Los ${REFUND_DAYS} días de reembolso cubren, como mínimo, el derecho de desistimiento de la Unión Europea.`,
        ],
      },
    ],
  }
}

/** Divide un texto en trozos de texto y enlaces (emails y direcciones web), para pintarlos. */
export function linkify(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = []
  const pattern = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(https?:\/\/[^\s),]+[^\s),.]|www\.[\w-]+(?:\.[\w-]+)+)/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > last) parts.push({ text: text.slice(last, start) })
    const value = match[0]
    const href = match[1] ? `mailto:${value}` : value.startsWith('www.') ? `https://${value}` : value
    parts.push({ text: value, href })
    last = start + value.length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}
