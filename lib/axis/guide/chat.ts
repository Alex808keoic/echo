/**
 * La guía para invertir en el chat. Si el mensaje nombra tipos de producto
 * («¿qué es un ETF?», «estoy mirando un fondo indexado»), el chat recibe su
 * ficha de la guía y si encajan con el plan del usuario (guide/fit.ts), igual
 * con IA que sin ella, más el producto exacto que elegiría AXIS (guide/picks.ts, 2026-12-15).
 */
import { extractFigures, type AllowedFigure } from '../core/figures'
import { buildAllocationPlan, type AllocationPlan } from '../plan/allocation'
import { marketPlanOptions } from '../plan/options'
import type { MarketContext } from '../../market/types'
import type { AxisDecision } from '../types'
import { productFit, type ProductFit } from './fit'
import { COMPANY_NOTICE, fullWhy, pickContext, pickProducts, productLine, checkedOn, picksForType, productFacts, stepPicks, type Option, type Product, type TypePicks } from './picks'
import { groupById, matchProductTypes, PRODUCT_TYPES, RISK_LABEL, type ProductType } from './products'
import { isRecommended } from './recommend'

/** Como mucho tantos tipos por mensaje (el resto, en la pantalla de la guía). */
export const MAX_GUIDE_TYPES = 2

export interface ChatGuide {
  types: ProductType[]
  fits: ProductFit[]
  /** Qué elegiría AXIS dentro de cada tipo (si preguntas por un país o un sector, solo ese). */
  picks: TypePicks[]
  /** Sin productos exactos (`picks` vacío): solo información del tipo. */
  generic: boolean
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z0-9ñ])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9ñ])`).test(text)
/** Tipos con una elección por país, sector, tema… y la palabra que hace falta para hablar de ellos. */
const VARIANT_TYPES = ['etf-region', 'etf-sector', 'etf-tematico', 'etf-factor'] as const
const ETF_WORD = /\betfs?\b/
const WHICH = /\b(?:que|cual|cuales|mejor|mejores|dime|recomiend\w*|recomendar\w*)\b/
/** «¿qué empresa compro?», «las mejores empresas», «grandes empresas consolidadas»; no «¿qué empresa me cobró esto?» ni las de trabajar. */
const COMPANIES = /\b(?:empresas?|companias?)\b[^.?!]{0,30}\b(?:compr|inver|inviert|consolidad|en bolsa)|\b(?:mejor|mejores|recomiend\w*|recomendar\w*)\b[^.?!]{0,30}\b(?:empresas?|companias?)\b(?![^.?!]*\btrabaj)/

/** «¿qué cuenta me recomiendas?», «¿dónde guardo mis ahorros, qué cuenta?». */
const ACCOUNT = /^(?=.*\bcuentas?\b)(?=.*\b(?:ahorr\w*|guard\w*|met[eo]|abr\w*|remunerad\w*|interes\w*|mejor|mejores|recomiend\w*)\b)/
/** Quiere comprar uno, no saber qué es. */
const WANTS_ONE = /\b(?:compr\w*|inver\w*|inviert\w*|recomiend\w*|recomendar\w*|mejor|mejores|elij\w*|elegir\w*|coj\w*|coger\w*|exacto)\b/

/** Los tipos del mensaje; «¿qué ETF de Japón?» es el ETF de un país, no uno mundial, y «¿qué empresa compro?», acciones. */
function typesOf(message: string): ProductType[] {
  const text = fold(message)
  const named = matchProductTypes(message)
  const byId = (id: string) => PRODUCT_TYPES.filter((t) => t.id === id)
  if (ETF_WORD.test(text) && named.every((t) => t.id === 'etf')) {
    const context = { longHorizon: true, equityPct: null }
    const variant = VARIANT_TYPES.filter((id) => {
      const p = picksForType(id, context)
      return p.kind === 'picks' && p.picks.some((x) => x.keywords.some((k) => hasWord(text, k)))
    })
    if (variant.length > 0) return variant.flatMap(byId)
  }
  if (named.length > 0 || !WHICH.test(text)) return named
  if (COMPANIES.test(text)) return byId('acciones')
  if (/\bfondos?\b(?! de emergencia)/.test(text)) return byId('fondo-indexado')
  if (ACCOUNT.test(text)) return byId('cuenta-deposito')
  return named
}

/** Si el mensaje nombra un país, un sector o un tema, solo esa elección. */
function narrowed(picks: TypePicks, message: string): TypePicks {
  if (picks.kind === 'none') return picks
  const text = fold(message)
  const hits = picks.picks.filter((p) => p.keywords.some((k) => hasWord(text, k)))
  if (hits.length > 0) return { kind: 'picks', picks: hits }
  // Sin palabras propias, la primera es la general (todo el mundo, tu plazo): una sola respuesta, no una lista.
  return picks.picks[0].keywords.length === 0 ? { kind: 'picks', picks: picks.picks.slice(0, 1) } : picks
}

/** Lo que el chat puede recomendar comprar: solo de los tipos que encajan con el plan. */
export function guideProducts(guide: ChatGuide | null): Product[] {
  if (!guide) return []
  return guide.picks.flatMap((p, i) => (isRecommended(guide.fits[i].verdict) && p.kind === 'picks' ? p.picks.flatMap(pickProducts) : []))
}

/**
 * «¿Qué fondo compro?» o «¿qué ETF compro?», sin decir de qué, cuando tu plan va a un solo fondo mixto: ese, para
 * que el chat no diga un producto y «Tu plan» otro.
 */
function sameAsPlan(types: ProductType[], message: string, plan: AllocationPlan): ProductType[] {
  const text = fold(message)
  const generic = types.length === 1 && (types[0].id === 'etf' || (types[0].id === 'fondo-indexado' && !matchProductTypes(message).some((t) => t.id === 'fondo-indexado')))
  if (!generic || !WANTS_ONE.test(text) || /\b(?:mundial|mundiales|mundo|global|indexados?)\b/.test(text)) return types
  return plan.steps.some((s) => stepPicks(s, plan).some((p) => p.sleeves.length > 1)) ? PRODUCT_TYPES.filter((t) => t.id === 'fondo-mixto') : types
}

export function chatGuideOf(message: string, decision: AxisDecision, market?: MarketContext | null, generic = false): ChatGuide | null {
  const asked = typesOf(message).slice(0, MAX_GUIDE_TYPES)
  if (asked.length === 0 || decision.level === 'none') return null
  const plan = buildAllocationPlan(decision, { ...marketPlanOptions(market), generic })
  const types = sameAsPlan(asked, message, plan)
  const context = pickContext(plan, decision.profile.fields)
  return { types, fits: types.map((t) => productFit(t, plan, decision.profile.fields)), picks: generic ? [] : types.map((t) => narrowed(picksForType(t.id, context), message)), generic }
}

/** Con motivo y ficha si se habla de una sola cosa; con muchas (todos los sectores), solo el nombre, para no alargar el prompt. */
const optionForPrompt = ({ product, why }: Option) => ({ nombre: product.name, ficha: productFacts(product), por_que: why })

/** Bloque `guia_para_invertir` del prompt del chat. */
export function guideForPrompt({ types, fits, picks, generic }: ChatGuide) {
  return {
    // Sin `examples`: los ejemplos de la guía solo se ven en la pantalla, nunca llegan al modelo.
    tipos: types.map((t) => ({ nombre: t.name, familia: groupById(t.group).name, que_es: t.what, para_que: t.goodFor, riesgo: RISK_LABEL[t.risk], plazo: t.horizon, como_compararlo: t.compare, ...(t.choose ? { como_reconocer_uno_bueno: t.choose } : {}), tener_en_cuenta: t.warnings, impuestos_en_espana: t.taxes, cuando_recuperas_el_dinero: t.liquidity, que_te_protege: t.protection, historia: { que_lo_mueve: t.history.drivers, momentos_clave: t.history.timeline, leccion: t.history.lesson } })),
    encaje_con_su_plan: fits.map((f) => ({ producto: f.product, veredicto: f.headline, motivos: f.reasons, comprobar: f.checks })),
    ...(generic ? {} : { producto_elegido: picks.map((p, i) => ({
      tipo: types[i].name,
      ...(p.kind === 'none'
        ? { ninguno: p.reason, en_su_lugar: p.instead.map(optionForPrompt) }
        : { opciones: p.picks.map((x) => ({ ...(x.label ? { para: x.label } : {}), nombre: x.main.name, ficha: productFacts(x.main), ...(x.companion ? { junto_con: productLine(x) } : {}), por_que: fullWhy(x), ...(x.alternatives.length > 0 ? { otras_opciones: p.picks.length === 1 ? x.alternatives.map(optionForPrompt) : x.alternatives.map((a) => a.product.name) } : {}) })) }),
    })),
    datos_comprobados_el: checkedOn(picks.flatMap((p) => (p.kind === 'picks' ? p.picks.flatMap(pickProducts) : []))) }),
    como_usarlo: generic
      ? 'Es la guía de Finax: información general sobre el TIPO de producto, su historia y si encaja con su plan. Explícalo con tus palabras usando solo esto; la historia sirve para entender el riesgo, nunca para predecir lo que hará. No nombres ningún fondo, ETF, acción, banco ni plataforma concretos: si pregunta cuál, di que Finax no recomienda productos concretos y explica cómo comparar varios («como_compararlo»). Si el veredicto de «encaje_con_su_plan» no es que encaja, dilo primero.'
      : 'Es la guía de Finax: información sobre el TIPO de producto, su historia, si encaja con su plan y, en «producto_elegido», cuál elegiría Finax. Explícalo con tus palabras usando solo esto; la historia sirve para entender el riesgo, nunca para predecir lo que hará. Si pregunta cuál, di el nombre exacto del elegido, su ISIN y su comisión, y por qué ese; después, en una línea cada una, las «otras_opciones» y en qué se diferencian. Nombra SOLO productos de «producto_elegido» o de los «productos» del plan, escritos igual: si pregunta por otro, di que no lo tienes comprobado. Si el veredicto de «encaje_con_su_plan» no es que encaja, dilo primero y no le propongas comprarlo ahora: nómbralo solo como el que elegirías dentro de ese tipo.',
  }
}

const optionTexts = ({ product, why }: Option) => [why, productFacts(product)]

/** Cifras de la guía (escritas por Finax): el chat puede citarlas. */
export function guideFigures(guide: ChatGuide | null): AllowedFigure[] {
  if (!guide) return []
  const texts = [...guide.types.flatMap((t) => [t.what, t.goodFor, t.horizon, ...t.compare, ...(t.choose ?? []), ...t.warnings, t.taxes, t.liquidity, t.protection, t.history.drivers, ...t.history.timeline, t.history.lesson]), ...guide.fits.flatMap((f) => [...f.reasons, ...f.checks]), ...guide.picks.flatMap((p) => (p.kind === 'none' ? [p.reason, ...p.instead.flatMap(optionTexts)] : p.picks.flatMap((x) => [fullWhy(x), productLine(x), ...x.alternatives.flatMap(optionTexts)])))]
  return texts.flatMap((text) =>
    extractFigures(text).flatMap((f): AllowedFigure[] => {
      const n = Number(f.key.slice(2))
      if (f.kind === 'money') return [{ key: f.key, kind: 'money', cents: Math.round(n * 100), text: f.raw.trim(), label: 'Guía para invertir', source: 'decision-text' }]
      if (f.kind === 'percent' || f.kind === 'count') return [{ key: f.key, kind: f.kind, value: n, text: f.raw.trim(), label: 'Guía para invertir', source: 'decision-text' }]
      return []
    }),
  )
}

const optionLine = ({ product, why }: Option) => `- ${product.name} (${productFacts(product)}). ${why}`

/** La guía en texto, para la respuesta sin IA. */
const pickSentence = (p: TypePicks): string =>
  p.kind === 'none'
    ? `${p.reason} En su lugar miraría:\n${p.instead.map(optionLine).join('\n')}`
    : p.picks.map((x) => `${x.label ? `${x.label}: ` : ''}${productLine(x)}. ${fullWhy(x)}${p.picks.length === 1 ? `\n\nOtras opciones:\n${x.alternatives.map(optionLine).join('\n')}` : ''}`).join('\n')

export function guideLocalReply({ types, fits, picks, generic }: ChatGuide): string {
  const parts = types.map((t, i) => {
    const fit = fits[i]
    const about = `Sobre ${t.name.toLowerCase()}: ${t.what} Riesgo ${RISK_LABEL[t.risk].toLowerCase()}; plazo: ${t.horizon.toLowerCase()}.\n\nCon tu plan: ${fit.headline.toLowerCase()}. ${fit.reasons.join(' ')}`
    if (generic) return `${about}\n\nFinax no recomienda productos concretos. Para comparar varios:\n${t.compare.map((c) => `- ${c}`).join('\n')}`
    return `${about}\n\n${isRecommended(fit.verdict) ? 'Cuál elegiría' : 'Si algún día quieres uno de este tipo, cuál elegiría'}:\n${pickSentence(picks[i])}`
  })
  if (generic) return `${parts.join('\n\n')}\n\nPuede perder valor: en «Guía para invertir» tienes qué comprobar antes de decidir.`
  const company = picks.some((p) => p.kind === 'picks' && p.picks[0].main.kind === 'Acción')
  return `${parts.join('\n\n')}\n\n${company ? COMPANY_NOTICE : 'Lo elijo con reglas fijas (coste, diversificación y tu plazo), no por lo que vaya a subir.'} Puede perder valor: en «Guía para invertir» tienes qué comprobar antes de decidir.`
}
