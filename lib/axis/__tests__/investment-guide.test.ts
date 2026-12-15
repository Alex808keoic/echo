/**
 * Guía para invertir: información general sobre TIPOS de producto y si un tipo
 * encaja con el plan del usuario. Los textos por tipo no nombran marcas ni dicen «cómpralo»; el producto exacto
 * de cada tipo vive aparte, en guide/picks.ts (tests en `picks.test.ts`).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFinancialContext } from '../context'
import { decide } from '../core/decision'
import { productFit } from '../guide/fit'
import { chatGuideOf, guideForPrompt } from '../guide/chat'
import { AUTHORIZED_SERVICES, INVESTMENT_GROUPS, matchProductTypes, OFFICIAL_LINKS, PRODUCT_TYPES, type ProductType } from '../guide/products'
import { recommendGuide } from '../guide/recommend'
import { guessAssetType } from '../plan/mix'
import { buildAllocationPlan, CUSHION_OBJECTIVE_NAME } from '../plan/allocation'
import type { MemoryFact } from '../profile/types'
import type { Movement, Objective } from '../../types'
import { config, gasto, ingreso, objective, snapshot, TODAY } from './fixtures'

const history3 = (): Movement[] => [
  ...['06', '07', '08'].flatMap((m) => [ingreso(`2026-${m}-01`, 200_000), gasto(`2026-${m}-10`, 100_000)]),
  ingreso('2026-09-01', 200_000),
  gasto('2026-09-05', 50_000),
]
function setup(liquidCents: number, facts: MemoryFact[], objectives: Objective[] = [objective({ name: CUSHION_OBJECTIVE_NAME, targetCents: 300_000, priority: 1 })]) {
  const movements = history3()
  const net = movements.reduce((t, m) => t + (m.type === 'ingreso' ? m.amountCents : -m.amountCents), 0)
  const ctx = buildFinancialContext(snapshot({ config: config(liquidCents - net), movements, objectives }), TODAY)
  const decision = decide({ context: ctx, memory: { profileFacts: facts.map((fact, i) => ({ id: `m-${i}`, updatedAt: i + 1, fact })) } })
  return { plan: buildAllocationPlan(decision), profile: decision.profile.fields, decision }
}
const PROFILE: MemoryFact[] = [
  { kind: 'horizon', value: 'long' },
  { kind: 'riskAttitude', value: 'balanced' },
]
const byId = (id: string) => PRODUCT_TYPES.find((p) => p.id === id) as ProductType
const verdict = (id: string, s: ReturnType<typeof setup>, fee?: number) => productFit(byId(id), s.plan, s.profile, fee).verdict

describe('encaje con el plan', () => {
  const ready = setup(800_000, PROFILE)

  it('colchón completo y perfil: un indexado o un ETF encajan con el largo plazo', () => {
    assert.equal(verdict('fondo-indexado', ready), 'fits')
    assert.equal(verdict('etf', ready), 'fits')
  })

  it('cuentas, depósitos y letras encajan con el colchón y lo cercano', () => {
    for (const id of ['cuenta-deposito', 'letras', 'fondo-monetario']) assert.equal(verdict(id, ready), 'fits-short-term', id)
  })

  it('acciones sueltas y gestión activa: solo en parte; oro y cripto: fuera del plan', () => {
    assert.equal(verdict('acciones', ready), 'partial')
    assert.equal(verdict('fondo-activo', ready), 'partial')
    assert.equal(verdict('oro', ready), 'outside-plan')
    assert.equal(verdict('cripto', ready), 'outside-plan')
  })

  it('colchón a medias: invertir aún no; una cuenta, sí', () => {
    const incomplete = setup(100_000, PROFILE)
    assert.equal(verdict('fondo-indexado', incomplete), 'not-now')
    assert.equal(verdict('cuenta-deposito', incomplete), 'fits-short-term')
  })

  it('horizonte corto: no es para ese dinero', () => {
    assert.equal(verdict('etf', setup(800_000, [{ kind: 'horizon', value: 'short' }, { kind: 'riskAttitude', value: 'dynamic' }])), 'not-for-horizon')
  })

  it('sin perfil: primero responderlo', () => {
    assert.equal(verdict('fondo-indexado', setup(800_000, [])), 'not-now')
  })

  it('plan bloqueado (líquido negativo): no ahora, ni siquiera una cuenta', () => {
    assert.equal(verdict('cuenta-deposito', setup(-50_000, PROFILE)), 'not-now')
  })

  it('comisión alta para el tipo: se avisa; baja: no', () => {
    const high = productFit(byId('fondo-indexado'), ready.plan, ready.profile, 1.2)
    assert.ok(high.reasons.some((r) => /comisión anual del 1,2 % es alta/.test(r)))
    const low = productFit(byId('fondo-indexado'), ready.plan, ready.profile, 0.2)
    assert.ok(!low.reasons.some((r) => /es alta/.test(r)))
  })

  it('menor de edad: el aviso del adulto (salvo en lo de poco riesgo)', () => {
    const minor = setup(800_000, [...PROFILE, { kind: 'adult', value: false }])
    assert.ok(productFit(byId('etf'), minor.plan, minor.profile).reasons.some((r) => /menor de edad/.test(r)))
    assert.ok(!productFit(byId('cuenta-deposito'), minor.plan, minor.profile).reasons.some((r) => /menor de edad/.test(r)))
  })

  it('siempre comprobar que la entidad está registrada', () => {
    for (const p of PRODUCT_TYPES) assert.ok(productFit(p, ready.plan, ready.profile).checks.some((c) => /registrada en la CNMV/.test(c)), p.id)
  })
})

describe('sin cruzar la línea', () => {
  // Todo lo que escribe Finax salvo los ejemplos, que solo enseñan qué existe (ver abajo).
  const withoutExamples = PRODUCT_TYPES.map(({ examples: _examples, ...rest }) => rest)
  const allText = JSON.stringify({ withoutExamples, INVESTMENT_GROUPS, AUTHORIZED_SERVICES, OFFICIAL_LINKS }) + JSON.stringify(PRODUCT_TYPES.map((p) => productFit(p, setup(800_000, PROFILE).plan, setup(800_000, PROFILE).profile)))

  it('fuera de los ejemplos: ninguna marca, gestora, bróker ni producto concreto', () => {
    // Palabras completas: «indexa» (una gestora) no es «indexado».
    assert.doesNotMatch(allText, /\b(vanguard|ishares|amundi|blackrock|indexa|myinvestor|finizens|trade republic|degiro|revolut|binance|coinbase|nasdaq)\b|s&p 500/i)
  })

  it('ninguna orden de compra o venta dirigida al usuario', () => {
    // «se compra y vende en bolsa» o «un fondo que invierte» describen; lo que no puede haber son órdenes.
    assert.doesNotMatch(allText, /cómpralo|véndelo|te recomiendo (comprar|invertir|vender)|deberías (comprar|invertir|vender)|\baprovecha\b|\bcompra ya\b/i)
  })

  it('los ejemplos nunca nombran a quien vende: ni gestoras, ni brókers, ni bancos, ni exchanges, ni plataformas', () => {
    const examples = JSON.stringify(PRODUCT_TYPES.map((p) => p.examples ?? []))
    assert.doesNotMatch(examples, /\b(vanguard|ishares|amundi|blackrock|xtrackers|spdr|indexa|myinvestor|finizens|trade republic|degiro|interactive brokers|revolut|binance|coinbase|kraken|santander|bbva|caixabank|openbank|urbanitae|housers)\b/i)
    assert.doesNotMatch(examples, /cómpralo|te recomiendo|deberías/i)
  })

  it('los ejemplos nunca llegan al chat ni al modelo (sí los productos elegidos, que van aparte)', () => {
    const decision = decide({ context: buildFinancialContext(snapshot({ config: config(800_000), movements: history3() }), TODAY) })
    const guide = chatGuideOf('Estoy mirando acciones de dividendo y bitcoin', decision)
    assert.ok(guide)
    assert.deepEqual(guide.types.map((t) => t.id), ['acciones-dividendo', 'cripto'])
    const { producto_elegido: _picks, ...rest } = guideForPrompt(guide)
    const prompt = JSON.stringify(rest)
    // «Bitcoin» es el nombre del propio tipo («Bitcoin y Ethereum»); lo que no puede llegar son los ejemplos de dentro.
    const inside = guide.types.flatMap((t) => (t.examples ?? []).filter((e) => !t.name.includes(e)))
    assert.ok(inside.length > 0)
    for (const e of inside) assert.ok(!prompt.includes(e), e)
  })

  it('solo enlaces a organismos oficiales', () => {
    assert.ok(OFFICIAL_LINKS.every((l) => /^https:\/\/www\.(cnmv|bde|fgd)\.es$/.test(l.url)))
  })
})

describe('reconocer tipos de producto en un texto', () => {
  it('por sus palabras completas', () => {
    assert.deepEqual(matchProductTypes('¿Qué es un ETF?').map((p) => p.id), ['etf'])
    assert.deepEqual(matchProductTypes('Estoy mirando un fondo indexado o un depósito').map((p) => p.id), ['cuenta-deposito', 'fondo-indexado'])
    assert.deepEqual(matchProductTypes('¿Merece la pena el bitcoin?').map((p) => p.id), ['cripto'])
    assert.deepEqual(matchProductTypes('¿Cómo voy este mes?'), [])
    // «oro» no es «ahorro»: solo palabras completas.
    assert.deepEqual(matchProductTypes('Quiero ahorrar más'), [])
  })

  it('la palabra más concreta gana: «ETF de bonos» no es también un ETF mundial ni un bono suelto', () => {
    assert.deepEqual(matchProductTypes('¿Qué tal un ETF de bonos?').map((p) => p.id), ['etf-bonos'])
    assert.deepEqual(matchProductTypes('Bonos de empresas o bonos del Estado').map((p) => p.id), ['bonos-estado', 'bonos-empresa'])
    assert.deepEqual(matchProductTypes('¿Y las SOCIMI?').map((p) => p.id), ['socimi'])
    // Un gasto en café no es una pregunta de inversión.
    assert.deepEqual(matchProductTypes('Hoy me he gastado 3 € en café'), [])
  })
})

describe('familias de la guía', () => {
  it('cada tipo pertenece a una familia, cada familia tiene tipos y no hay ids repetidos', () => {
    const ids = new Set(INVESTMENT_GROUPS.map((g) => g.id))
    for (const p of PRODUCT_TYPES) assert.ok(ids.has(p.group), p.id)
    for (const g of INVESTMENT_GROUPS) assert.ok(PRODUCT_TYPES.some((p) => p.group === g.id), g.id)
    assert.equal(new Set(PRODUCT_TYPES.map((p) => p.id)).size, PRODUCT_TYPES.length)
  })
})

describe('qué familia y qué tipo recomienda AXIS', () => {
  const rec = (s: ReturnType<typeof setup>) => recommendGuide(s.plan, s.profile)

  it('colchón completo y perfil: fondos (indexado) y, para lo cercano, ahorro seguro', () => {
    const r = rec(setup(800_000, PROFILE))
    assert.equal(r.lead.group.id, 'fondos')
    assert.equal(r.lead.type.id, 'fondo-indexado')
    assert.equal(r.lead.fit.verdict, 'fits')
    assert.equal(r.shortTerm?.group.id, 'ahorro')
    assert.equal(r.groups.find((g) => g.group.id === 'etf')?.best.type.id, 'etf')
  })

  it('compañías, materias primas, inmobiliario y cripto nunca llegan a «encaja contigo»', () => {
    const r = rec(setup(800_000, PROFILE))
    for (const id of ['acciones', 'materias', 'inmobiliario', 'cripto']) assert.notEqual(r.groups.find((g) => g.group.id === id)?.best.fit.verdict, 'fits', id)
  })

  it('colchón a medias: primero ahorro seguro', () => {
    const r = rec(setup(100_000, PROFILE))
    assert.equal(r.lead.group.id, 'ahorro')
    assert.equal(r.lead.fit.verdict, 'fits-short-term')
    assert.equal(r.shortTerm, null)
  })

  it('plan bloqueado: ninguna recomendación', () => {
    assert.equal(rec(setup(-50_000, PROFILE)).lead.fit.verdict, 'not-now')
  })
})

describe('Finax como experto en cada tipo (2026-11-02)', () => {
  const ready = setup(800_000, PROFILE)

  it('10 familias; cada tipo sabe cómo tributa, cuándo recuperas el dinero, qué te protege y cómo reconocer uno bueno', () => {
    assert.deepEqual(INVESTMENT_GROUPS.map((g) => g.id), ['ahorro', 'renta-fija', 'fondos', 'etf', 'prevision', 'acciones', 'materias', 'inmobiliario', 'cripto', 'complejos'])
    assert.ok(PRODUCT_TYPES.length >= 50)
    for (const p of PRODUCT_TYPES) {
      for (const field of [p.taxes, p.liquidity, p.protection]) assert.ok(field.length > 40, p.id)
      assert.ok((p.choose ?? []).length >= 2, `${p.id}: cómo reconocer uno bueno`)
    }
  })

  it('reconoce las subfamilias nuevas por su nombre, sin confundirlas', () => {
    const ids = (text: string) => matchProductTypes(text).map((p) => p.id)
    assert.deepEqual(ids('¿Me conviene un plan de pensiones?'), ['plan-pensiones'])
    assert.deepEqual(ids('¿Qué es el high yield?'), ['high-yield'])
    assert.deepEqual(ids('Me ofrecen depósitos estructurados'), ['estructurados'])
    assert.deepEqual(ids('¿Y el crowdlending?'), ['crowdlending'])
    assert.deepEqual(ids('Estoy pensando en comprar un piso para alquilar'), ['vivienda-alquiler'])
    assert.deepEqual(ids('¿Operar con CFD?'), ['cfd'])
    assert.deepEqual(ids('¿Qué tal un robo-advisor?'), ['cartera-gestionada'])
    // Bloque «Más ETF y fondos» (2026-11-07): separados de sus vecinos.
    assert.deepEqual(ids('¿Un ETF de dividendos?'), ['etf-dividendo'])
    assert.deepEqual(ids('Me interesa un ETF temático de inteligencia artificial'), ['etf-tematico'])
    assert.deepEqual(ids('¿Qué tal un ETF de energía limpia?'), ['etf-tematico'])
    assert.deepEqual(ids('¿Qué tal un ETF de computación cuántica?'), ['etf-tematico'])
    assert.deepEqual(ids('¿Merece la pena invertir en computación cuántica?'), ['etf-tematico'])
    assert.deepEqual(ids('¿Qué tal un ETF de tecnología?'), ['etf-sector'])
    assert.deepEqual(ids('¿Y un ETF inverso para cuando caiga el mercado?'), ['etf-inverso'])
    assert.deepEqual(ids('¿Un ETF apalancado x3?'), ['etf-apalancado'])
    assert.deepEqual(ids('Quiero invertir en fondos ESG'), ['fondo-sostenible'])
    assert.deepEqual(ids('Me ofrecen un fondo de retorno absoluto'), ['fondo-retorno-absoluto'])
    assert.deepEqual(ids('¿Qué es un fondo perfilado?'), ['fondo-perfilado'])
    // Palabras corrientes no son productos.
    assert.deepEqual(ids('¿Qué opciones tengo para el futuro?'), [])
  })

  it('el encaje con el plan sabe lo que cada uno tiene de especial', () => {
    const fit = (id: string) => productFit(PRODUCT_TYPES.find((p) => p.id === id)!, ready.plan, ready.profile)
    assert.equal(fit('plan-pensiones').verdict, 'partial')
    assert.ok(fit('plan-pensiones').reasons.some((r) => /jubilarte/.test(r)))
    assert.equal(fit('vivienda-alquiler').verdict, 'partial')
    assert.equal(fit('high-yield').verdict, 'partial', 'renta fija de más riesgo que la del plan')
    assert.equal(fit('bonos-inflacion').verdict, fit('bonos-estado').verdict, 'renta fija de calidad, como un bono del Estado')
    for (const id of ['cfd', 'futuros-opciones', 'warrants-turbos', 'preferentes', 'cripto-staking', 'etf-inverso']) assert.equal(fit(id).verdict, 'outside-plan', id)
    assert.equal(fit('fondo-sostenible').verdict, fit('fondo-indexado').verdict, 'un indexado mundial sostenible encaja como uno normal')
    for (const id of ['fondo-perfilado', 'fondo-retorno-absoluto']) assert.equal(fit(id).verdict, 'partial', id)
  })

  it('un plan de pensiones o un piso apuntados como inversión no cuentan en tu mezcla de renta variable', () => {
    assert.equal(guessAssetType('Plan de pensiones'), 'other')
    assert.equal(guessAssetType('Piso para alquilar'), 'other')
  })

  it('el chat de AXIS recibe los impuestos, la liquidez y la protección', () => {
    const guide = chatGuideOf('¿Qué es un plan de pensiones?', ready.decision)!
    const tipo = guideForPrompt(guide).tipos[0]
    assert.match(tipo.impuestos_en_espana, /1\.500 €/)
    assert.match(tipo.cuando_recuperas_el_dinero, /10 años/)
    assert.match(tipo.que_te_protege, /Dirección General de Seguros/)
  })
})

describe('la historia de cada tipo (2026-11-02)', () => {
  it('cada tipo sabe qué lo mueve, sus momentos clave y la lección que deja', () => {
    for (const p of PRODUCT_TYPES) {
      assert.ok(p.history.drivers.length > 20, p.id)
      assert.ok(p.history.timeline.length >= 2, p.id)
      assert.ok(p.history.lesson.length > 20, p.id)
    }
  })

  it('si preguntas por el oro, AXIS recibe su historia', () => {
    const guide = chatGuideOf('Estoy pensando en invertir en oro', setup(800_000, PROFILE).decision)!
    const historia = guideForPrompt(guide).tipos[0].historia
    assert.match(historia.que_lo_mueve, /bancos centrales/)
    assert.ok(historia.momentos_clave.some((m: string) => /1971/.test(m)))
    assert.ok(historia.momentos_clave.some((m: string) => /28 años/.test(m)))
  })
})
