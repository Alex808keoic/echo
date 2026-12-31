/**
 * De qué tema habla un mensaje, aunque se escriba de una manera que nadie previó (2026-12-31).
 *
 * Las fichas de experto se elegían solo con patrones de palabras: con preguntas nuevas, escritas como las escribe la
 * gente, una de cada dos no encontraba la suya. Aquí cada ficha lleva EJEMPLOS de cómo se pregunta y se busca el que
 * más se parece: las palabras raras («fianza») pesan más que las corrientes («dinero») y las que son lo mismo
 * («curro», «trabajo») cuentan igual. Sin IA, sin conexión y sin coste.
 *
 * Recoge lo que se les escapa a los patrones. Se usa de dos maneras:
 * - Para la IA, varias candidatas (`CANDIDATE_MIN`): ella coge la que responde. Con preguntas que no se habían usado
 *   para ajustarlo, la buena está entre ellas tres de cada cuatro veces; la primera a secas, solo en la mitad.
 * - Sin IA se dice una ficha tal cual, así que solo si está muy claro (`TOPIC_THRESHOLD`). Ante la duda, ninguna.
 *
 * Es el MISMO archivo en Mentax, AXIS, Finax y Axthletics: si se cambia en uno, se copia a los demás.
 */

export interface Topic {
  id: string
  /** Cómo lo preguntaría alguien, con palabras corrientes. Cuantos más giros distintos, mejor. */
  asks: readonly string[]
}

/** Palabras que no dicen de qué se habla. Sin tildes. */
const STOP = new Set(
  ('a al algo alguien algun alguna algunos ahi ahora ahorita aqui asi aun aunque bastante bien bueno buena cada casi como con cosa cosas cual cuando cuanto cuanta cuantos cuantas da dan dar de del desde donde dos ' +
    'e el ella ellos en entonces entre era eres es esa ese eso esos esas esta este esto estos estas estaba estan estar estas estoy fue ha haber hace hacer haces hago haga han has hasta hay he hoy ir ' +
    'jaja la las le les lo los luego mas me mejor menos mi mis mia mio mucho mucha muchos muchas muy nada ni no nos o os otra otro otros otras para pero poco poca por porque pues puede puedo pueden puedes ' +
    'que quien quiero quiere se sea ser si sin sobre solo son soy su sus tal tambien tan tanto te tengo tener tiene tienes ti toda todo todos todas tu tus tio tia un una uno unos unas va vale vas ver vez veces voy y ya yo ' +
    'deberia debo podria seria sirve algunas hola oye porfa favor gracias dime dices digo decir siempre nunca cualquier cualquiera mismo misma despues antes tipo tema mes meses semana semanas dia dias ano anos hora horas rato vida ayer').split(' '),
)

/** Lo que es lo mismo dicho de otra forma. Cada línea, un concepto; se comparan ya recortadas por `stem`. */
const SAME = [
  'dinero pasta pelas euros euro pavos guita plata billetes money',
  'trabajo trabajar curro currar curre empleo laburo chamba',
  'amigo amiga colega colegas compi panda',
  'padres padre madre papa mama viejos vieja viejo',
  'novio novia pareja churri',
  'crush ligue',
  'mensaje sms wasap whatsapp correo email chat',
  'romper roto rota petado petar estropeado estropear averiado averia cascado',
  'despedir despedido despiden echado renuevan',
  'lavadora nevera portatil ordenador television tele consola',
  'camiseta zapatillas zapas ropa pantalon chaqueta',
  'perro perra perrita gato gata mascota',
  'fallar fallo falle fallado fallos',
  'barato barata chollo oferta ofertas descuento descuentos',
  'finanza cofidis cetelem',
  'netflix hbo spotify disney suscripcion suscripciones',
  'extranjero marruecos londres paris eeuu',
  'grande enorme',
  'ahorrar guardar ahorro ahorros',
  'movil telefono iphone',
  'examen examenes parcial parciales finales selectividad ebau pau oral',
  'instituto insti clase clases colegio cole uni universidad',
  'profe profesor profesora maestro tutor',
  'comprar compre compra compras pillarme comprado',
  'triste tristeza depre bajon chof plof deprimido deprimida',
  'nervios nervioso nerviosa ansiedad ansioso histerico temblar tiembla tiemblo cagado cagada',
  'miedo asusta susto acojona panico temor',
  'verguenza corte tierra cortado cortada timido timida',
  'dormir duermo duerme dormido sueno insomnio duerma durmiendo dormi',
  'cansado cansada cansancio agotado agotada reventado reventada fundido muerto polvo',
  'pereza flojera vago vaga ganas apetece motivacion motivo motivar desmotivado sofa',
  'estafa timo timar estafado estafar fraude enganar engano',
  'prestamo prestar credito prestado',
  'piso casa vivienda',
  'jefe empresa jefa',
  'sueldo nomina salario paga',
  'tienda comercio',
  'coche moto vehiculo carro',
  'enfado enfadar cabreo cabreado cabreada rabia enfadado enfadada rayado furioso',
  'pelea bronca discutir discusion discuti pelear peleado movida portazo',
  'gym gimnasio entrenar entreno entrenamiento entrenando',
  'musculo muscular masa volumen',
  'repeticiones repes reps',
  'abdominales abdomen abs tableta barriga chocolatina',
  'pierna piernas cuadriceps muslo muslos',
  'culo gluteo gluteos',
  'peso pesas mancuerna mancuernas kilos',
  'batido batidos shake',
  'partido partidos competicion',
  'finde findes sabado domingo sabados domingos',
  'vacaciones viaje viajar vacas',
  'feo fea fisico cuerpo aspecto',
  'tonto tonta inutil idiota imbecil torpe estupido estupida',
  'suspender suspenso suspendi cateado catear cate',
  'instagram insta tiktok redes youtube reels',
  'raro rara extrano',
  'rapido veloz velocidad correr corro',
  'factura facturas recibo recibos',
  'crecer crece crezco crecen creciendo',
  'subir sube suben subo subido',
  'bajar baja bajan bajo bajado',
  'empezar empiezo empieza empece comenzar arrancar',
  'jugar juego juega jugando',
  'perder pierdo pierde perdi perdido',
  'poder puedo puede',
  'volver vuelvo vuelve volvi retomar retomo',
  'devolver devuelvo devuelve devuelven devolucion',
  'contar cuento cuenta',
]

const plain = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])\1{2,}/g, '$1')
    .replace(/\bk(?=(ier|e\b|ien|ise))/g, 'qu')
    .replace(/\b(xq|pq)\b/g, 'porque')
    .replace(/\bq\b/g, 'que')
    .replace(/\besq\b/g, 'es que')
    .replace(/\btb\b/g, 'tambien')
    .replace(/\bfin de semana\b/g, 'finde')

/** La raíz, a lo bruto: seis letras y sin la terminación. «compro», «compré» y «comprar» acaban igual. */
function stem(word: string): string {
  const cut = word.slice(0, 6)
  const root = cut.replace(/(?:[aeiou]+[srn]?|s)$/, '')
  return root.length >= 3 ? root : cut
}

const CONCEPT = new Map<string, string>()
for (const line of SAME) {
  const words = line.split(' ')
  for (const w of words) if (!CONCEPT.has(stem(w))) CONCEPT.set(stem(w), stem(words[0]))
}

/** Las palabras que dicen de qué se habla, ya igualadas. */
export function topicWords(text: string): string[] {
  const out = new Set<string>()
  for (const w of plain(text).split(/[^a-z0-9]+/)) {
    if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w)) continue
    const s = stem(w)
    out.add(CONCEPT.get(s) ?? s)
  }
  return [...out]
}

export interface TopicMatch {
  id: string
  /** De 0 a 1: cuánto se parece. */
  score: number
  /** Comparte más de una palabra con un ejemplo, o una que solo es de ese tema: no se parece de casualidad. */
  solid: boolean
}

/** Lo bastante claro para contestar con esa ficha sin que nadie lo revise. */
export const TOPIC_THRESHOLD = 0.7
/** Se parece algo: vale como candidata si la IA decide después. */
export const CANDIDATE_MIN = 0.3

export function createTopicMatcher(topics: readonly Topic[]): (text: string, max?: number, min?: number) => TopicMatch[] {
  const examples = topics.map((t) => ({ id: t.id, asks: t.asks.map(topicWords).filter((w) => w.length > 0) }))
  const vocab = examples.map((t) => new Set(t.asks.flat()))
  const df = new Map<string, number>()
  for (const words of vocab) for (const w of words) df.set(w, (df.get(w) ?? 0) + 1)
  const rare = Math.log(1 + topics.length)
  // Una palabra que no sale en ningún ejemplo también cuenta: dice que se habla de algo que no se conoce.
  const weight = (w: string) => (df.has(w) ? Math.log(1 + topics.length / df.get(w)!) : rare * 0.6)
  const sum = (words: Iterable<string>) => { let s = 0; for (const w of words) s += weight(w); return s }

  const rank = (text: string): TopicMatch[] => {
    const said = topicWords(text)
    if (said.length === 0) return []
    const total = sum(said)
    return examples
      .map((t, i) => {
        const known = sum(said.filter((w) => vocab[i].has(w))) / total
        let best = 0
        let most = 0
        for (const ask of t.asks) {
          const shared = ask.filter((w) => said.includes(w))
          if (shared.length === 0) continue
          const score = sum(shared) / Math.sqrt(total * sum(ask))
          if (score > best) { best = score; most = shared.length > 1 || (ask.length === 1 && df.get(shared[0]) === 1) ? 1 : 0 }
        }
        // Una sola palabra en común con un ejemplo largo («¿en qué invierto?») dice poco: sin IA, no basta.
        return { id: t.id, score: (known + best) / 2, solid: most >= 1 }
      })
  }

  return (text, max = 1, min = TOPIC_THRESHOLD) => {
    // En un texto largo el tema suele estar en una frase: se mira entero y frase a frase.
    const parts = text.split(/[.!?\n]+/).filter((p) => p.trim())
    const best = new Map<string, TopicMatch>()
    for (const part of parts.length > 1 ? [text, ...parts] : [text]) for (const m of rank(part)) if (m.score > (best.get(m.id)?.score ?? min)) best.set(m.id, m)
    return [...best.values()].filter((m) => m.solid || min < TOPIC_THRESHOLD).sort((a, b) => b.score - a.score).slice(0, max)
  }
}
