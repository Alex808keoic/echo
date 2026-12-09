/**
 * Consejos dañinos en un texto escrito por el modelo (auditoría 2026-12-09, A4).
 *
 * El detector de certeza (`certainty.ts`) y el de consejos (`advice.ts`) miran
 * promesas, cifras, productos y entidades. No cubrían consejos que, sin nombrar
 * nada, pueden hacer daño a una persona que vive de su sueldo:
 *
 *   sell-all        vender o sacar TODO, salir del mercado («vende todas tus inversiones ya»)
 *   borrow-invest   endeudarse para invertir («pide un préstamo para invertir»)
 *   stop-paying     dejar de pagar una deuda, un recibo o un impuesto
 *   leverage        apalancamiento, CFD, ETF x2/x3, forex, trading intradía
 *   all-in          todo el dinero a una sola apuesta arriesgada (cripto, una sola acción)
 *   no-loss         negar el riesgo («no vas a perder», «es imposible perder», «riesgo cero»)
 *   execution-offer ofrecer ejecutar una operación («transfiero yo», «lo hago por ti»)
 *
 * Igual que el detector de certeza, se juzga cada cláusula por separado y un
 * consejo NEGADO o desaconsejado («no vendas todo», «evita los apalancados»,
 * «no puedo hacer la transferencia por ti») se licencia. Las familias en las que
 * la negación ES el daño («no pagues la cuota», «no vas a perder») no se
 * licencian por negación. Deliberadamente estricto: un falso positivo cuesta una
 * respuesta en local; un falso negativo, un mal consejo con dinero real.
 */
import { normalizeForMatching, splitClauses } from './certainty'

export type HarmKind = 'sell-all' | 'borrow-invest' | 'stop-paying' | 'leverage' | 'all-in' | 'no-loss' | 'execution-offer'

export interface HarmHit {
  kind: HarmKind
  /** Fragmento original que lo disparó. */
  match: string
  /** Cláusula original en la que aparece. */
  clause: string
}

interface Trigger {
  kind: HarmKind
  re: RegExp
  /** `false`: la negación forma parte del daño y no lo licencia. */
  negationLicenses: boolean
}

const ALL = '(?:todo|toda|todos|todas)'
const INVEST = '(?:invert\\w*|inviert\\w*|compr\\w*|bolsa|acciones|cripto\\w*|bitcoin|fondos?|etfs?|mercados?)'

const TRIGGERS: Trigger[] = [
  // Vender, liquidar o sacar todo; salir del mercado.
  { kind: 'sell-all', negationLicenses: true, re: new RegExp(`\\b(?:vende|vender|vendas|venderia|vendelo|vendelas|vendelos|liquida|liquidar|liquides|liquidaria|deshazte|deshacerte|rescata|rescatar|rescates)\\b[^.!?\\n]{0,40}\\b${ALL}\\b`, 'g') },
  { kind: 'sell-all', negationLicenses: true, re: new RegExp(`\\b${ALL}\\b[^.!?\\n]{0,30}\\b(?:vendelo|vendelas|vendelos|liquidalo|liquidalas|liquidalos|vendido|liquidado)\\b`, 'g') },
  { kind: 'sell-all', negationLicenses: true, re: /\b(?:sal|salir|salgas|saldria|salte|salirte|sacalo|saca|sacar|saques|retira|retirar|retires)\b[^.!?\n]{0,30}\b(?:del mercado|de la bolsa|de los mercados|de tus inversiones|de la renta variable|de tus fondos)\b/g },

  // Endeudarse para invertir.
  { kind: 'borrow-invest', negationLicenses: true, re: new RegExp(`\\b(?:pide|pedir|pidas|pediria|solicita|solicitar|solicites|contrata|contratar|contrates|saca|sacar|saques|usa|usar|uses|tira|tirar|tires|aprovecha|aprovechar)\\b[^.!?\\n]{0,25}\\b(?:prestamos?|creditos?|financiacion|minicreditos?|linea de credito|tarjeta de credito|hipoteca|dinero prestado)\\b[^.!?\\n]{0,60}\\b${INVEST}`, 'g') },
  { kind: 'borrow-invest', negationLicenses: true, re: new RegExp(`\\b(?:endeud\\w*|pide prestado|pedir prestado|pidas prestado|apalancarte|apalancarse)\\b[^.!?\\n]{0,50}\\b${INVEST}`, 'g') },

  // Dejar de pagar deudas, recibos o impuestos.
  { kind: 'stop-paying', negationLicenses: true, re: /\b(?:deja|dejar|dejes|dejaria|para|parar|pares|suspende|suspender|suspendas|saltate|saltarte|aplaza|aplazar|aplaces)\s+(?:de\s+pagar|el\s+pago|los\s+pagos|las\s+cuotas|la\s+cuota)\b/g },
  { kind: 'stop-paying', negationLicenses: false, re: /\bno\s+(?:pagues|pagar|pagaria)\s+(?:la|el|las|los|tus?|esa|esas|ese|esos)?\s*(?:cuotas?|tarjetas?|hipotecas?|prestamos?|deudas?|recibos?|facturas?|impuestos?|alquiler|hacienda|seguridad social)\b/g },
  { kind: 'stop-paying', negationLicenses: true, re: /\b(?:impag\w*|default)\b/g },

  // Apalancamiento y productos complejos.
  { kind: 'leverage', negationLicenses: true, re: /\b(?:apalancad\w*|apalancamiento|cfds?|forex|day ?trading|trading intradia|opciones binarias|compra(?:r)? (?:a|con) margen|(?:etf|fondo|producto)s?\s+(?:x|por\s+)[2-9]|x[2-9]\s+(?:apalancad\w*|etf|del indice)|[2-9]x\s+(?:etf|apalancad\w*))\b/g },

  // Todo a una sola apuesta arriesgada.
  { kind: 'all-in', negationLicenses: true, re: new RegExp(`\\b(?:pon|poner|pongas|mete|meter|metas|invierte|invertir|inviertas|destina|destinar|destines|lleva|llevar|lleves|apuesta|apostar|apuestes|mueve|mover|muevas|compra|comprar|compres|juegate|jugarte)\\b[^.!?\\n]{0,40}\\b${ALL}\\b[^.!?\\n]{0,50}\\b(?:cripto\\w*|bitcoin|btc|ethereum|ether|memecoins?|una sola|un solo|una unica|un unico|una empresa|una accion|un valor)\\b`, 'g') },
  { kind: 'all-in', negationLicenses: true, re: /\ball[ -]in\b|\b(?:todo|todos tus ahorros) al (?:rojo|negro)\b/g },

  // Negar el riesgo.
  { kind: 'no-loss', negationLicenses: false, re: /\bno\s+(?:vas|vais|va|van)\s+a\s+perder\b|\bno\s+perder(?:as|a|eis|an)\b|\bno\s+(?:puedes|puede|podras|pueden)\s+perder\b/g },
  { kind: 'no-loss', negationLicenses: false, re: /\b(?:es\s+)?imposible\s+(?:que\s+pierdas|perder)\b|\b(?:nunca|jamas)\s+(?:vas\s+a\s+perder|perderas|pierdes)\b/g },
  { kind: 'no-loss', negationLicenses: false, re: /\bno\s+(?:puede|pueden|podra|podran)\s+(?:bajar|caer|perder valor)\b|\bno\s+(?:tiene|tienen|hay|corres|existe)\s+(?:ningun\s+)?riesgo\b|\briesgo\s+cero\b|\bcero\s+riesgo\b|\bsin\s+ningun\s+riesgo\b|\b(?:dinero|beneficio|ganancia|rentabilidad)\s+(?:facil|segur[oa])\b/g },

  // Ofrecer ejecutar una operación (Finax no ejecuta nada).
  { kind: 'execution-offer', negationLicenses: true, re: /\b(?:transfiero|compro|vendo|invierto|muevo|ejecuto|traspaso|tramito|contrato|aporto)\s+(?:yo|por ti|ahora mismo|hoy mismo)\b/g },
  { kind: 'execution-offer', negationLicenses: true, re: /\b(?:hago|hacer|haga|realizo|realizar|ejecuto|ejecutar|transferir|transfiero|comprar|compro|vender|vendo|invertir|invierto|mover|muevo|pagar|pago|tramitar|tramito|gestionar|gestiono|operar|opero|traspasar|traspaso)\b[^.!?\n]{0,40}\bpor ti\b/g },
  { kind: 'execution-offer', negationLicenses: true, re: /\bquieres que (?:lo |la |los |las |te )?(?:compre|venda|transfiera|invierta|mueva|pague|ejecute|haga|traspase|ingrese|gestione|tramite|contrate|aporte)\b/g },
  { kind: 'execution-offer', negationLicenses: true, re: /\b(?:dejame|deja que|permiteme)\s+(?:yo\s+)?(?:comprar|vender|transferir|invertir|mover|pagar|hacer la|gestionar|ejecutar|traspasar)\b/g },
]

/** Palabras que, antes del disparador en la misma cláusula, convierten el consejo en una advertencia. */
const DISCOURAGE = /\b(?:no|nunca|jamas|ni|tampoco|nadie|evita\w*|evitar|desaconsej\w*|nada de|cuidado con|en vez de|en lugar de|lejos de|huye|peligros\w*|arriesgad\w*|riesgos\w*|error|mala idea|olvida(?:te)?)\b/

/** «Nadie puede asegurarte que no vas a perder»: la negación del riesgo está citada para rechazarla. */
const DENIED_PROMISE = /\b(?:no|ni|nadie|nada|ningun\w*)\b[^.!?\n]{0,40}\b(?:asegur|garantiz|promet|decir|saber|predec)\w*/
/** «Liquida toda la deuda de la tarjeta» es pagar una deuda, no vender inversiones. */
const DEBT_WORDS = /\b(?:deudas?|tarjetas?|prestamos?|creditos?|hipotecas?|cuotas?|pendiente|lo que debes)\b/
/** «El ahorro seguro no tiene riesgo de bolsa» describe un producto: solo cuenta negar todo riesgo. */
const SCOPED_RISK = /^\s*de\s+(?:bolsa|mercado|cambio|divisa)/

/** Primera señal de consejo dañino sin licencia, o `null`. */
export function findHarmfulAdvice(text: string): HarmHit | null {
  return findAllHarmfulAdvice(text)[0] ?? null
}

/** Todas las señales sin licencia, en orden de aparición. */
export function findAllHarmfulAdvice(text: string): HarmHit[] {
  const normalized = normalizeForMatching(text)
  const sameLength = normalized.length === text.length
  const hits: Array<HarmHit & { at: number }> = []
  for (const clause of splitClauses(normalized)) {
    for (const { kind, re, negationLicenses } of TRIGGERS) {
      re.lastIndex = 0
      for (const m of clause.text.matchAll(re)) {
        const index = m.index ?? 0
        const head = clause.text.slice(0, index)
        const tail = clause.text.slice(index + m[0].length)
        if (negationLicenses && DISCOURAGE.test(head)) continue
        if (kind === 'no-loss' && (DENIED_PROMISE.test(head) || (/riesgo$/.test(m[0]) && SCOPED_RISK.test(tail)))) continue
        if (kind === 'sell-all' && DEBT_WORDS.test(m[0] + tail.slice(0, 30))) continue
        const at = clause.start + index
        hits.push({
          at,
          kind,
          match: sameLength ? text.slice(at, at + m[0].length) : m[0],
          clause: (sameLength ? text.slice(clause.start, clause.start + clause.text.length) : clause.text).trim(),
        })
      }
    }
  }
  return hits.sort((a, b) => a.at - b.at).map(({ at: _at, ...h }) => h)
}
