/**
 * Lo que sabe un experto del dinero de cada día (2026-12-31): estafas, compras, deudas, trabajo, casa. La guía para
 * invertir (guide/chat.ts) ya sabe de productos; esto es lo demás. Si el mensaje toca un tema, el chat recibe su
 * ficha, dos como mucho; sin IA, la primera se contesta tal cual.
 *
 * Reglas de una ficha: se puede leer sola, sin productos ni empresas recomendadas, sin planificación fiscal personal
 * y sin marcar género. Cada cifra está comprobada y tiene su fuente en `docs/AXIS.md` («Fichas del día a día»): si
 * cambia la ley, se cambia aquí. Un test pasa cada ficha por la misma validación que las respuestas de la IA.
 */
import { extractFigures, type AllowedFigure } from '../core/figures'
import type { ChatInput } from '../chat/types'
import { CANDIDATE_MIN, createTopicMatcher } from '../../topic-match'
import { MONEY_ASKS } from './money-asks'

export interface MoneyCard {
  id: string
  /** Sobre el texto en minúsculas y sin tildes. Sin esto, se encuentra solo por sus ejemplos (`money-asks.ts`). */
  about?: RegExp
  /** Si aparece, el mensaje habla de otra cosa. */
  not?: RegExp
  /** Va antes que la guía para invertir: es un aviso («me ofrecen ganar dinero seguro con cripto»). */
  warning?: boolean
  /** El dato que se busca al preguntar esto: si la respuesta no lo dice, se añade la frase de la ficha que lo lleva. */
  key?: RegExp
  text: string
}

export const MAX_MONEY_CARDS = 2
/** Para la IA: candidatas entre las que elige ella. */
export const MAX_MONEY_CANDIDATES = 4

const PEOPLE = String.raw`(amig\w*|colega|herman\w*|prim[oa]s?|famili\w*|companer\w*|pareja|novi[oa]|padres?|madre|ti[oa])`

/** El orden importa: primero los avisos, luego lo concreto y al final lo general. */
export const MONEY_CARDS: readonly MoneyCard[] = [
  /* --------------------------------- avisos --------------------------------- */
  {
    id: 'bizum', warning: true,
    about: /\bbizum\b.{0,70}\b(solicitud|estaf\w*|raro|timo|acept\w*|engan\w*|inverso)\b|\b(solicitud|estaf\w*|timo|engan\w*|acept\w*)\b.{0,70}\bbizum\b/,
    text: 'Para recibir un Bizum no hay que aceptar nada: si te piden aceptar una solicitud, el dinero sale de tu cuenta. Si ya ha pasado, avisa a tu banco enseguida, guarda capturas, denuncia y pide ayuda en el 017, el teléfono gratuito de INCIBE.',
  },
  {
    id: 'banco-falso', warning: true,
    about: /\bphishing\b|\b(sms|correo|mensaje|llamada|llamado|llaman|enlace|link|whatsapp)\b.{0,60}\b(banco|hacienda|correos|paquete|claves?|contrasenas?|codigos?|multa)\b|\b(me piden?|he dado|les di|he puesto)\b.{0,40}\b(claves?|contrasenas?|codigos?|pin|datos de (la|mi) tarjeta)\b/,
    text: 'Ningún banco te pide claves ni códigos por mensaje o por teléfono, ni que lleves tu dinero a una «cuenta segura». No abras el enlace: entra tú en la app del banco o llama al número de siempre. Si ya diste datos, bloquea la tarjeta, cambia las claves y avisa al banco hoy mismo; en el 017 te ayudan gratis.',
  },
  {
    id: 'cargo-raro', warning: true,
    about: /\b(cargos?|cobros?|pagos?|compras?)\b.{0,40}\b(no reconozco|no he hecho|no es mi[oa]|rar[oa]s?|extran[oa]s?|desconocid\w*|no autorizad\w*|duplicad\w*)\b|\b(robado|robaron|perdido|clonad\w*)\b.{0,30}\btarjeta\b|\btarjeta\b.{0,30}\b(robad\w*|perdid\w*|clonad\w*)\b/,
    text: 'Bloquea la tarjeta desde la app y avisa al banco cuanto antes. Si tú no autorizaste el pago, tiene que devolvértelo, salvo descuido grave o engaño por tu parte; si te robaron o perdiste la tarjeta, lo que se gastó antes de avisar puede costarte como mucho 50 €. Hay 13 meses para reclamar, pero no esperes.',
  },
  {
    id: 'dinero-facil', warning: true,
    about: /\b(dinero (facil|rapido)|ganar dinero (facil|rapido|sin hacer nada)|hacer(se|me) ric[oa]|(rentabilidad|ganancias?) (garantizadas?|seguras?)|cuentas? fondeadas?|senales de (trading|inversion|cripto)|(cursos?|academia|grupo|mentor\w*)\b.{0,40}\b(trading|invertir|inversion|cripto\w*|forex)|me (ofrecen|prometen|garantizan)|recuperar lo (que )?(perdi\w*|me estafaron|estafado)|chiringuitos?|esquema piramidal|piramidal)\b/,
    text: 'Mucho beneficio, seguro y con prisa es la forma de una estafa. Antes de poner un euro, mira en la web de la CNMV si la entidad está registrada o tiene advertencias. Los cursos con «cuentas fondeadas» que se pagan por adelantado suelen serlo, y quien ofrece recuperar lo perdido si pagas antes, también.',
  },
  {
    id: 'apuestas', warning: true,
    about: /\b(apuestas|aposte|apostar|apostado|casinos?|tragaperras|ruleta|poker|quiniela|loteria)\b/,
    text: 'Las apuestas están calculadas para que, a la larga, gane la casa: son un gasto, no una forma de ganar dinero. Querer recuperar lo perdido apostando más es la señal de parar. Si cuesta dejarlo, hay ayuda gratis y anónima en FEJAR, 900 200 225, y puedes pedir que te bloqueen el juego online en toda España.',
  },
  {
    id: 'trading',
    about: /\b(trading|traders?|daytrading|scalping|apalanc\w*|forex|cfds?|opciones binarias)\b/,
    text: 'Hacer trading no es invertir: compras y vendes en poco tiempo, pagas comisiones cada vez y compites con profesionales. La CNMV no ve adecuados para la mayoría ni los CFD, ni el forex, ni las opciones binarias. Si te da curiosidad, practica con dinero ficticio y apunta cada operación.',
  },
  /* --------------------------------- compras -------------------------------- */
  {
    id: 'vender-usado',
    about: /\bvend(er|o|iendo|ido|i)\b.{0,60}\b(ropa|cosas|wallapop|vinted|segunda mano|movil|consola|zapatillas|juegos?|bici\w*|no uso)\b|\b(wallapop|vinted)\b.{0,40}\b(vend\w*|hacienda|impuestos|declarar)\b/,
    text: 'Vender lo que ya no usas es de lo más fácil para sacar algo de dinero: fotos claras, un precio algo por debajo de anuncios parecidos y cobrar siempre dentro de la plataforma o en mano. Si lo vendes por menos de lo que te costó, no pagas impuestos por ello; si ganas con la venta o compras para revender, sí hay que declararlo.',
  },
  {
    id: 'segunda-mano',
    about: /\b(segunda mano|wallapop|vinted|reacondicionad\w*|milanuncios)\b/,
    text: 'De segunda mano se paga bastante menos por casi lo mismo. Míralo en persona o paga dentro de la plataforma, nunca por fuera aunque te ofrezcan un descuento, y desconfía de un precio demasiado bueno con prisa. De una tienda tiene al menos 1 año de garantía; de un particular, no.',
  },
  {
    id: 'devolver', key: /(?:14|catorce) días/i,
    about: /\b(devolver(lo|la|los|las)?|devolucion(es)?|devuelvo|desistimiento)\b/,
    not: new RegExp(String.raw`\b(hacienda|renta|prestamo|deuda|me (tiene|debe)\w*)\b|\b${PEOPLE}\b`),
    text: 'Si compraste por internet, tienes 14 días naturales desde que lo recibes para devolverlo sin dar motivos, salvo excepciones como lo personalizado, lo perecedero o lo precintado por higiene que ya abriste. En una tienda física no están obligados a aceptarlo si no tiene ningún fallo: depende de su política, así que pregúntalo antes de pagar.',
  },
  {
    id: 'garantia', key: /(?:3|tres) años/i,
    about: /\b(garantia|se (me )?ha (roto|estropeado)|defectuos\w*|averi(a|as|ado|ada))\b/,
    not: /\bgarantia de depositos\b|\bfondo de garantia\b|\bhipotec\w*/,
    text: 'Lo nuevo tiene 3 años de garantía legal, y lo de segunda mano comprado a una tienda, al menos 1. Reclama a quien te lo vendió, no solo a la marca, y guarda la factura: si el fallo sale en los 2 primeros años, se da por hecho que ya venía así. Entre particulares no existe esa garantía.',
  },
  {
    id: 'rebajas',
    about: /\b(rebajas?|black friday|ofertas?|descuentos?|chollos?)\b/,
    not: /\boferta (de trabajo|de empleo|laboral)\b/,
    text: 'Una rebaja solo ahorra si ya ibas a comprarlo. Haz la lista antes de mirar ofertas y pon un tope total. En un descuento, el precio de antes tiene que ser el más bajo de los 30 días anteriores: si lo subieron justo antes, la rebaja no es de verdad.',
  },
  {
    id: 'suscripciones',
    about: /\b(suscripcion(es)?|suscrit[oa]|pruebas? gratis|plataformas de (series|streaming))\b/,
    text: 'Las suscripciones pesan porque se pagan solas. Haz una lista con lo que cuesta cada una al año, no al mes, y quédate con las que hayas usado este mes. Las que dudes, cancélalas: volver a darse de alta lleva un minuto. Y en una prueba gratis, pon un aviso para el día antes de que empiece a cobrar.',
  },
  {
    id: 'impulso',
    about: /\b(impuls\w*|caprichos?|no (puedo|se|consigo) (parar|dejar) de (comprar|gastar)|gasto (mucho|demasiado)|se me va el dinero|tentacion(es)?)\b/,
    text: 'Contra la compra por impulso funciona el tiempo: apúntalo, espera un par de días y, si es caro, un mes. Muchos caprichos se caen solos. Ayuda quitar la tarjeta guardada de las tiendas y mirar el precio en tiempo de ahorro: si son tres semanas de ahorro, ¿las cambiarías por eso?',
  },
  {
    id: 'barato-o-caro',
    about: /\b(el|la|uno|una) (mas )?(barat[oa]|car[oa])\b.{0,20}\bo\b.{0,20}\b(barat[oa]|car[oa])\b|\b(el|la|un|una)\b.{0,20}\b\d+ ?(€|euros?|pavos)? o (el|la|un|una|uno)\b.{0,20}\b\d+\b|\bbarato sale caro\b/,
    text: 'Entre uno barato y uno caro, piensa en cuántos años te va a durar y divide el precio entre ellos: así ves lo que cuesta de verdad cada año. Apunta para qué lo usas y paga solo lo que vayas a notar; si el barato cumple, la diferencia es ahorro. El caro compensa si dura bastante más y no te vacía el colchón. Mira también el modelo del año pasado o uno reacondicionado.',
  },
  /* ------------------------------ deudas y crédito ------------------------------ */
  {
    id: 'revolving',
    about: /\b(revolving|pago aplazado|pagar (solo )?el minimo|cuota minima|aplazar (la|el pago de la) tarjeta)\b/,
    text: 'Una tarjeta revolving, o pagar solo el mínimo, deja una cuota cómoda a cambio de una deuda que casi no baja: el Banco de España avisa de que con cuotas pequeñas se tarda mucho y se pagan muchos intereses. Cambia a pago total a fin de mes y, si ya debes, sube la cuota lo que puedas. En su web tiene un simulador.',
  },
  {
    id: 'tarjeta-credito',
    about: /\b(tarjetas? de credito|credito o (de )?debito|debito o (de )?credito)\b/,
    text: 'Con débito el dinero sale en el momento; con crédito se junta y lo pagas después. El crédito solo sale gratis si pagas todo a fin de mes: aplazarlo es de los préstamos más caros. Para el día a día, débito; crédito, para reservas o compras que ya tienes cubiertas.',
  },
  {
    id: 'a-plazos',
    about: /\b(a plazos|financi(ar|arlo|arme|acion)|en (\d+|tres|cuatro|doce) (plazos|cuotas|pagos)|sin intereses|klarna|prestamo (personal|rapido|al consumo)|minicredit\w*|microcredit\w*)\b/,
    text: '«Sin intereses» no siempre es gratis: mira la TAE, que suma las comisiones, y el total que acabas pagando. Pagar a plazos tiene sentido para algo que necesitas y que dura más que los pagos, no para un capricho. Una prueba sencilla: si hoy no podrías pagarlo entero sin tocar tu colchón, todavía no toca.',
  },
  {
    id: 'tae',
    about: /\b(tae|tin)\b/,
    text: 'El TIN es el interés a secas; la TAE suma además las comisiones y cada cuánto se paga, así que es la cifra para comparar. En un préstamo buscas la TAE más baja, y en una cuenta o un depósito, la más alta, mirando cuánto dura: muchas son de bienvenida y bajan a los pocos meses.',
  },
  {
    id: 'prestar',
    about: new RegExp(String.raw`\b${PEOPLE}\b.{0,60}\b(me debe\w*|me pide\w*|prest\w*|no me (paga|devuelve))\b|\b(prest(ar|arle|e|o|ado)|me debe\w*|le debo)\b.{0,60}\b${PEOPLE}\b`),
    text: 'Presta solo lo que puedas no volver a ver sin que te duela: así no se rompe la relación. Deja escrito en un mensaje cuánto es y para cuándo, y si ya se ha pasado la fecha, pídelo pronto y claro, mejor con una propuesta («¿me lo das en dos veces?»). Decir que no también es cuidar la amistad.',
  },
  {
    id: 'deudas',
    about: /\b(deudas?|debo dinero|no puedo pagar)\b/,
    text: 'Con varias deudas, paga el mínimo de todas y pon lo que te sobre en la de interés más alto: es lo que menos cuesta. Si necesitas ver avances para no dejarlo, empezar por la más pequeña también vale. Y si no llegas a las cuotas, habla con el banco antes de que venza el recibo.',
  },
  /* --------------------------------- trabajo -------------------------------- */
  {
    id: 'trabajar-menor', key: /16|dieciséis/i,
    about: /\b(trabaj\w*|curro|empleo|ganar dinero)\b.{0,60}\b(menor(es)?|1[2-7]( anos)?|que edad|mis padres)\b|\b(menor de edad|con 1[2-7]|tengo 1[2-7])\b.{0,60}\b(trabaj\w*|curro|empleo|ganar)\b/,
    text: 'En España se puede trabajar desde los 16 años; hasta los 18 hace falta el permiso de tus padres o tutores, y no se pueden hacer horas extra ni turnos de noche. Antes de esa edad puedes sacar algo vendiendo lo que ya no usas, siempre con tus padres al tanto.',
  },
  {
    id: 'primer-sueldo',
    about: /\bprimer(a|os)? (sueldos?|trabajo|nomina|empleo|paga)\b/,
    text: 'Con el primer sueldo, decide el reparto antes de gastarlo: una parte fija a ahorro el mismo día, lo que cuesta vivir y lo demás para disfrutar sin culpa. Y no dejes que tus gastos fijos suban a la vez que el sueldo: es lo que hace que mucha gente gane más y ahorre lo mismo.',
  },
  {
    id: 'nomina',
    about: /\b((entend\w*|entiendo|explica\w*|leer|significa).{0,25}(nomina|sueldo)|bruto|por que me (quitan|descuentan))\b/,
    text: 'Del sueldo bruto se descuentan dos cosas: tu parte de la Seguridad Social, que da derecho a paro, bajas y pensión, y el IRPF, que es un adelanto de tu impuesto de la renta. Lo que queda es el neto, y con eso se hacen las cuentas. Mira también si las pagas extra van aparte o repartidas en todos los meses.',
  },
  {
    id: 'paro', key: /(?:15|quince) días/i,
    about: /\b(me han (despedido|echado)|despidos?|despedid[oa]|cobrar el paro|pedir el paro|sin (trabajo|empleo)|finiquito)\b/,
    text: 'Pide el paro en los 15 días hábiles siguientes a tu último día: después se pierden días. Hacen falta 360 días cotizados en los últimos 6 años; si no llegas, pregunta en el SEPE por el subsidio. Lee el finiquito antes de firmarlo (puedes añadir «no conforme») y baja ya los gastos a lo necesario: para esto está el colchón.',
  },
  {
    id: 'ganar-mas',
    about: /\b(ganar (mas|dinero)|ingresos extra|dinero extra|mas ingresos|subida de sueldo|subir (el|mi) sueldo|(un|pedir) aumento|negociar (el|mi) sueldo)\b/,
    text: 'Recortar gastos tiene un límite; ganar más, bastante menos. Lo que más sube los ingresos a la larga es saber hacer algo que otros necesitan, así que estudiar o aprender un oficio pesa mucho. Para pedir un aumento, lleva por escrito lo que has conseguido y lo que se paga por ese puesto en otros sitios.',
  },
  {
    id: 'renta',
    about: /\b(declaracion de la renta|hacer la renta|la renta de|borrador de la renta|declarar a hacienda|tengo que declarar)\b/,
    text: 'La renta se presenta de abril a junio por lo ganado el año anterior. Aunque no tengas obligación, mira el borrador: si te retuvieron de más, te lo devuelven. En la de 2025 no obligaba con un solo pagador hasta 22.000 € de sueldo; los límites cambian, así que compruébalos en la web de la Agencia Tributaria.',
  },
  /* ----------------------------- casa, coche, recibos ---------------------------- */
  {
    id: 'alquilar-o-comprar',
    about: /\balquil\w+ o compr\w+|compr\w+ o (alquil\w+|seguir de alquiler)|tirar el dinero\b.{0,20}\balquil\w+|alquil\w+ es tirar\b/,
    text: 'Ni alquilar es tirar el dinero ni comprar es siempre mejor. Comprar suele salir a cuenta si te vas a quedar muchos años, tienes ahorrada la entrada y los gastos, y la cuota te deja vivir con calma cada mes. Para comparar, pon el alquiler al lado de la cuota más la comunidad, los impuestos y los arreglos, no al lado de la cuota sola.',
  },
  {
    id: 'alquiler',
    about: /\b(alquil\w*|fianza|caser[oa]|inquilin[oa]s?)\b/,
    text: 'La fianza legal de una vivienda es de un mes de alquiler; aparte pueden pedirte otras garantías, que en los contratos normales no pasan de dos meses. Antes de firmar, haz fotos de todo y que el contrato diga qué gastos pagas tú. Nunca mandes una señal sin haber visto el piso: es una estafa muy común.',
  },
  {
    id: 'hipoteca',
    about: /\b(hipotec\w*|comprar(me)? (una |un )?(casa|piso|vivienda))\b/,
    text: 'Los bancos no suelen prestar más del 80 % de lo que vale la casa, y los gastos de la compra van aparte: por eso hace falta tener ahorrada una buena parte. Compara varias ofertas por la TAE y por el total que pagas, no solo por la cuota, y calcula si la aguantarías en un mes malo. Con tipo fijo sabes siempre qué pagas; con variable, cambia con el euríbor.',
  },
  {
    id: 'coche',
    about: /\b(coche|moto|patinete)\b/,
    text: 'Un vehículo no cuesta lo que pone en el anuncio: suma seguro, combustible, revisiones, impuesto, aparcar y lo que pierde de valor, sobre todo los primeros años. Pásalo a lo que sale al mes y compáralo con moverte de otra forma. De segunda mano, que lo revise antes un mecánico elegido por ti.',
  },
  {
    id: 'seguros',
    about: /\b(contratar|hacerme|cambiar|pagar|necesito|merece la pena)\b.{0,20}\b(un|el|de) seguro\b|\bseguros? (de|del|para el) (vida|coche|hogar|casa|movil|viaje|salud|moto)\b|\baseguradoras?\b/,
    text: 'Un seguro es para lo que no podrías pagar, como un incendio o hacer daño a otros, no para lo que solo sería un fastidio, como un móvil roto. Compara cada año antes de que se renueve: para irte hay que avisar por escrito al menos un mes antes. Y mira lo que no cubre y la franquicia, no solo el precio.',
  },
  {
    id: 'recibos',
    about: /\b(factura|recibo|tarifa)s? (de|del|de la) (la )?(luz|gas|agua|movil|internet|telefono)\b|\b(la luz|tarifa (de|del) movil|compania (de|del) (luz|gas|movil|telefono))\b/,
    text: 'Con la luz, el gas, el móvil o internet, llevar años en la misma compañía rara vez tiene premio. Compara una vez al año: para luz y gas, la CNMC tiene un comparador oficial y gratuito. Llama a la tuya con la mejor oferta delante y pregunta si la igualan. Antes, mira si tienes permanencia.',
  },
  /* --------------------------------- hábitos --------------------------------- */
  {
    id: 'pagar-fuera',
    about: /\b(cambiar (dinero|moneda|euros)|moneda extranjera|otra moneda|pagar en el extranjero|cambio de divisas?)\b/,
    text: 'Si al pagar fuera te preguntan en qué moneda, elige la del país: si eliges euros, te aplican su propio cambio, que suele ser peor. Antes de viajar, mira qué comisión cobra tu tarjeta por cambio de moneda y por sacar en cajeros, y evita las casas de cambio del aeropuerto.',
  },
  {
    id: 'gastos-anuales',
    about: /\b(regalos?|navidad(es)?|reyes|cumpleanos|vacaciones|viajes?|vuelta al cole|imprevistos?)\b/,
    text: 'Los regalos, las vacaciones o los seguros no son imprevistos: llegan cada año. Suma lo que cuestan y repártelo entre los meses que faltan; cuando lleguen, ya estarán cubiertos y no tocarás tu ahorro. Para regalos, pon antes un tope por persona.',
  },
  {
    id: 'gastos-a-medias',
    about: /\b((compartir|dividir|repartir) (los )?gastos|dividir la cuenta|gastos (a medias|compartidos)|piso compartido)\b/,
    text: 'Para compartir gastos sin líos, acordad antes qué es común, apuntadlo en un solo sitio y saldad cuentas una vez al mes. Si ganáis muy distinto, repartir según lo que gana cada persona suele sentirse más justo que a medias.',
  },
  {
    id: 'agobio',
    about: /\b(agobi\w*|ansiedad|estres\w*|preocup\w*|miedo|culpa\w*)\b.{0,60}\b(dinero|gast\w*|pagar|cuentas|ahorr\w*|fin de mes)\b|\b(dinero|gast\w*|pagar|cuentas|ahorr\w*|fin de mes)\b.{0,60}\b(agobi\w*|ansiedad|estres\w*|preocup\w*|miedo|culpa\w*)\b/,
    text: 'Cuando el dinero agobia, ayuda mirarlo poco y a hora fija: un rato a la semana, qué ha entrado, qué ha salido y una sola decisión. Primero, lo que no puede fallar, como casa, comida y luz; lo demás se ordena después. Y cuéntaselo a alguien de confianza: a solas pesa más.',
  },
  {
    id: 'colchon',
    about: /\b(que es|que significa|para que (sirve|vale|quiero)|en que consiste|no (entiendo|se que es)|explica\w*)\b.{0,30}\b(colchon|fondo de emergencia)\b/,
    text: 'El colchón, o fondo de emergencia, es dinero guardado solo para imprevistos: que se rompa algo, un gasto que no esperabas o quedarte sin ingresos. Lo prudente son al menos 3 meses de tus gastos, en una cuenta de la que puedas sacarlo enseguida y nunca invertido. Así un susto no te obliga a pedir prestado ni a vender en mal momento.',
  },
  {
    id: 'presupuesto',
    about: /\b(presupuestos?|organiz\w* (mi|el|mejor el|mejor mi) dinero|50\/30\/20|controlar (mis|los) gastos)\b/,
    text: 'Un presupuesto que dura tiene pocas casillas: lo fijo, lo que ahorras y lo que queda para gastar. Las reglas de internet orientan, pero mandan tus meses de verdad. Mira los últimos, pon un límite en la categoría en la que más se te va y repásalo una vez al mes.',
  },
  {
    id: 'ahorrar-mas',
    about: /\b(como (puedo |podria )?ahorr\w*|ahorrar (mas|mejor)|(trucos?|consejos?|ideas) para ahorrar|no (consigo|logro|soy capaz de) ahorrar|llegar a fin de mes|empezar a ahorrar)\b/,
    text: 'Lo que más funciona es apartar el ahorro el día que entra el dinero, no esperar a que sobre. Después, mira lo grande y lo que se repite: bajar un recibo o una suscripción una vez ahorra todos los meses, y pesa más que ir quitando gastos pequeños de uno en uno.',
  },
  {
    id: 'inflacion',
    about: /\b(inflacion|poder (de compra|adquisitivo)|(todo|la vida) (esta |es )?(cada vez )?mas car[oa]|el dinero pierde valor)\b/,
    text: 'La inflación es que con el mismo dinero compras menos cada año: por eso el dinero parado pierde aunque la cifra no cambie. Lo que vas a necesitar pronto compensa tenerlo a mano igualmente, mejor si da algo de interés; donde más daño hace es en lo que no vas a tocar en muchos años.',
  },
  {
    id: 'interes-compuesto',
    about: /\b(interes compuesto|empezar (joven|pronto)|bola de nieve)\b/,
    text: 'El interés compuesto es ganar también sobre lo ya ganado. Por eso el tiempo pesa tanto: poco dinero durante muchos años puede acabar siendo más que mucho durante pocos. Va en los dos sentidos: en una deuda que no pagas, crece en tu contra.',
  },
  {
    id: 'cuenta-menor',
    about: /\b(cuenta|tarjeta)\b.{0,30}\b(menor(es)?( de edad)?|(quince|dieciseis|1[0-7]) anos)\b/,
    text: 'Con menos de 18 años, la cuenta la abren tus padres o tutores en tu nombre; otros familiares no pueden. Muchos bancos tienen cuentas para jóvenes sin comisiones y, desde cierta edad, con tarjeta de débito o prepago: compara qué cobran y desde qué edad la dan. Al cumplir los 18 pasa a depender solo de ti.',
  },
  {
    id: 'autonomo',
    about: /\b(autonom[oa]s?|freelance|tarifa plana|facturar por mi cuenta)\b/,
    text: 'Si cobras por tu cuenta de forma habitual, lo normal es darse de alta en Hacienda y como autónomo. Quien empieza paga una cuota reducida, de unos 80 € al mes más un pequeño recargo durante el primer año, si no lo ha sido en los dos años anteriores. Antes calcula qué te queda después de la cuota y los impuestos, y confírmalo en la web de la Seguridad Social.',
  },
  {
    id: 'becas',
    about: /\bbecas?\b/,
    text: 'Las becas generales del Ministerio se piden en primavera para el curso siguiente, aunque todavía no sepas qué vas a estudiar: las de 2026-2027 se abrieron en abril y se cerraron en mayo. Sirven para Bachillerato, FP y universidad, y miran la renta de casa y las notas. Se piden en la web del Ministerio; mira también las de tu comunidad y las de tu centro.',
  },
  {
    id: 'multa', key: /50 ?%|mitad/i,
    about: /\b(multas?|multad[oa]|radar)\b/,
    text: 'Si la multa es de la DGT, en los primeros 20 días naturales puedes pagarla con un 50 % de descuento; si reclamas, lo pierdes. Elige una de las dos: pagarla ya, o reclamar si crees que está mal y tienes pruebas. No la dejes pasar, porque sube con recargos. Si es de tu ayuntamiento, el plazo y la forma de reclamar vienen en la carta.',
  },
  {
    id: 'web-fiable',
    about: /\b(tienda|web|pagina)\b.{0,30}\b(fiar|fiable|segura|falsa|me fio)\b/,
    text: 'Antes de comprar en una web que no conoces, busca el aviso legal: tiene que decir qué empresa es, su NIF y su dirección. Desconfía si todo está muy por debajo del precio normal, si todo lleva el mismo descuento o si solo dejan pagar por transferencia. Paga con tarjeta o con un medio que puedas reclamar, y busca opiniones fuera de la propia web.',
  },
  {
    id: 'comisiones-banco',
    about: /\bcomision(es)?\b.{0,40}\b(cuenta|banco|mantenimiento)\b|\b(cuenta|banco)\b.{0,40}\bcomision(es)?\b/,
    text: 'Hay cuentas sin comisiones, así que no hace falta pagarlas. Pregunta a tu banco qué condición has dejado de cumplir y pide que te la quite; si no quiere, cámbiate: el banco nuevo puede encargarse de pasar tus recibos y tu nómina. Antes de cerrar la vieja, comprueba que ya no llega ningún cobro.',
  },
]

/** Cuando ningún patrón encaja, la ficha cuyos ejemplos más se parecen al mensaje. */
const byAsks = createTopicMatcher(MONEY_CARDS.map((c) => ({ id: c.id, asks: MONEY_ASKS[c.id] ?? [] })))

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Las fichas de un mensaje. Si los ejemplos señalan con claridad otra, va delante (un patrón salta con una palabra), salvo de un aviso. */
export function moneyCardsFor(message: string): MoneyCard[] {
  const text = fold(message)
  const found = MONEY_CARDS.filter((c) => c.about?.test(text) && !c.not?.test(text)).slice(0, MAX_MONEY_CARDS)
  const [like] = byAsks(message).flatMap((m) => MONEY_CARDS.find((c) => c.id === m.id) ?? [])
  if (!like || found.includes(like)) return found
  return (found[0]?.warning ? [found[0], like] : [like, ...found]).slice(0, MAX_MONEY_CARDS)
}

/** Las que recibe la IA: las claras y, detrás, las que se parecen. */
export function moneyCandidates(message: string): MoneyCard[] {
  const out = moneyCardsFor(message)
  for (const m of byAsks(message, MAX_MONEY_CANDIDATES, CANDIDATE_MIN)) {
    const card = MONEY_CARDS.find((c) => c.id === m.id)
    if (card && !out.includes(card)) out.push(card)
  }
  return out.slice(0, MAX_MONEY_CANDIDATES)
}

/** Un mensaje así de corto («¿y si ya lo he aceptado?») suele seguir con lo anterior. */
const FOLLOW_UP_CHARS = 80

/** De invertir ya saben la guía y el plan: ahí solo entra una ficha si es seguro que es de eso. */
const INVESTING = /\b(invert\w*|invierto|inversion\w*|bolsa|etfs?|acciones|fondos? (indexados?|de inversion)|bonos|cripto\w*|bitcoin)\b/

/** Las del chat: las del mensaje; si es corto y no deja claro el tema, antes van las de lo último que dijo el usuario. */
export function chatMoneyCards({ message, conversation }: Pick<ChatInput, 'message' | 'conversation'>): MoneyCard[] {
  const sure = moneyCardsFor(message)
  if (INVESTING.test(fold(message))) return sure
  const own = moneyCandidates(message)
  if (sure.length > 0 || message.length > FOLLOW_UP_CHARS) return own
  const before = [...conversation.recent].reverse().find((m) => m.role === 'user' && m.text !== message)
  return before ? [...new Set([...moneyCandidates(before.text).slice(0, MAX_MONEY_CARDS), ...own])].slice(0, MAX_MONEY_CANDIDATES) : own
}

/** Bloque `lo_que_sabe_un_experto` del prompt del chat. */
export function moneyCardsForPrompt(cards: readonly MoneyCard[]) {
  return {
    fichas: cards.map((c) => c.text),
    como_usarlo:
      'Información general comprobada por Finax: no es un dato suyo. Puede que alguna ficha no venga a cuento: usa solo la que responda a lo que pregunta, con tus palabras: primero lo que tiene que hacer y luego el porqué, y sin callarte el plazo o el importe que traiga. Añade cifras suyas solo si cambian la respuesta: en una estafa, una garantía o una multa, sobran. No añadas leyes, plazos, teléfonos ni cifras que no estén aquí ni en sus datos; si le falta algo, di dónde se comprueba.',
  }
}

const SPAN = /\b(\d+) (?:primer[oa]s |ultim[oa]s )?(dia|mes|ano)(?:s|es)?\b/g
const spansOf = (text: string) => [...fold(text).matchAll(SPAN)].map((m) => ({ key: `${m[1]} ${m[2]}`, raw: m[0] }))
/** Una frase sobre un derecho o un trámite, donde un plazo equivocado hace daño. */
const LEGAL = /\b(?:plazos?|garantia|devol\w*|reclam\w*|denunci\w*|desist\w*|fianza|cotiz\w*|cobrar el paro|pedir el paro|pide el paro|presentar\w*|avisar)\b/

/**
 * Plazos legales que no son los de la ficha («tienes 45 días para devolverlo»): el chat deja pasar los plazos corrientes
 * («en 2 meses lo tienes»), pero estos no. Vale lo que haya escrito el usuario.
 */
export function wrongDeadlines(text: string, cards: readonly MoneyCard[], userText: string): string[] {
  if (cards.length === 0) return []
  const known = new Set([...cards.map((c) => c.text), userText].flatMap(spansOf).map((s) => s.key))
  return text.split(/(?<=[.!?\n])\s+/).filter((s) => LEGAL.test(fold(s))).flatMap(spansOf).filter((s) => !known.has(s.key)).map((s) => s.raw)
}

/** Las cifras de las fichas (plazos, topes legales, teléfonos): el chat puede citarlas. */
export function moneyCardFigures(cards: readonly MoneyCard[]): AllowedFigure[] {
  return cards.flatMap((c) =>
    extractFigures(c.text).flatMap((f): AllowedFigure[] => {
      const n = Number(f.key.slice(2))
      const common = { key: f.key, text: f.raw.trim(), label: 'Lo que sabe Finax', source: 'decision-text' as const }
      if (f.kind === 'money') return [{ ...common, kind: 'money', cents: Math.round(n * 100) }]
      if (f.kind === 'percent' || f.kind === 'count') return [{ ...common, kind: f.kind, value: n }]
      return []
    }),
  )
}
