import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isBareVerdict, isUnfinished, withoutPromise } from '../../unfinished'
import { completeReply, neutralGender } from '../chat/complete'
import { withCalcSupport } from '../chat/calc'
import { readable } from '../chat/readable'
import type { ChatToolResult } from '../chat/tools'
import type { FinancialContext } from '../types'

const HALF = [
  'No te preocupes, te lo explico de forma sencilla.',
  'Si es sin intereses no debería ser un problema, pero hay un par de cosas que yo miraría antes de decidir.',
  'Depende de varias cosas.',
  'Vamos a verlo paso a paso.',
  'Yo miraría lo siguiente:',
  'Lo mejor es empezar por el colchón y',
]
const WHOLE = [
  'No la aceptes.',
  'Hay dos cosas que mirar: el precio total y si te obliga a contratar algo más.',
  'Te lo explico: el interés se cobra también sobre los intereses anteriores.',
  'Te lo explico. El interés se cobra también sobre los intereses que ya tenías.',
  'Empieza por lo fijo. Si quieres, te lo explico con un ejemplo.',
  'Mañana te cuento más.',
  '¿Te explico cómo se hace?',
  'Haz primero lo que más pesa. Luego lo corto. Descansa bien. Como ves, hay varias formas de organizarse.',
]

describe('respuestas a medias', () => {
  it('una que anuncia y no dice está a medias; una entera, no', () => {
    for (const text of HALF) assert.equal(isUnfinished(text), true, text)
    for (const text of WHOLE) assert.equal(isUnfinished(text), false, text)
  })
  it('se quita la promesa y se queda lo dicho; un veredicto a secas se reconoce', () => {
    assert.equal(withoutPromise('Es normal. Te lo explico.'), 'Es normal.')
    assert.equal(isBareVerdict('No la aceptes.'), true)
    assert.equal(isBareVerdict('No la aceptes: es una estafa.'), false)
  })
})

describe('la respuesta de Finax, entera (31-12-2026, vistas en la IA real)', () => {
  it('con ficha clara, la ficha completa la promesa o el veredicto a secas', () => {
    const out = completeReply('No la aceptes.', 'me piden un bizum para pagarme, ¿lo acepto?')
    assert.match(out!, /^No la aceptes\.\n\n[^]{80,}/)
    const promised = completeReply('No te preocupes, te lo explico de forma sencilla.', 'qué es el interés compuesto')
    assert.doesNotMatch(promised!, /te lo explico/)
    assert.ok(promised!.length > 80)
  })
  it('sin ficha, la promesa no vale y el veredicto sí', () => {
    assert.equal(completeReply('Te lo explico de forma sencilla.', '¿cómo voy?'), null)
    assert.equal(completeReply('Vas bien.', '¿cómo voy?'), 'Vas bien.')
  })
  it('no supone si es chico o chica', () => {
    assert.equal(neutralGender('Mi recomendación es que sigas centrada en completar ese colchón.'), 'Mi recomendación es que sigas con el foco en completar ese colchón.')
    assert.equal(neutralGender('Puedes estar tranquilo.'), 'Puedes estar en calma.')
    assert.equal(neutralGender('Para dormir más tranquila, llénalo.'), 'Para dormir con más calma, llénalo.')
    assert.equal(neutralGender('Cuando estés preparado para invertir, lo vemos.'), 'Cuando estés en condiciones de invertir, lo vemos.')
    assert.equal(neutralGender('Un barrio tranquilo cuesta más.'), 'Un barrio tranquilo cuesta más.')
  })
})

describe('lo que falló al leer la batería con la IA real (31-12-2026)', () => {
  const context = { flows: { current: { incomeCents: 145_000, expenseCents: 107_500, savingsRatePct: 25.86, incomeByCategory: [{ label: 'Paga', cents: 145_000, pct: 100 }], expensesByCategory: [{ label: 'Vivienda', cents: 52_000, pct: 48 }, { label: 'Supermercado', cents: 28_500, pct: 26 }, { label: 'Restaurantes', cents: 21_000, pct: 20 }] } } } as unknown as FinancialContext

  it('el dato que se pregunta no se calla', () => {
    const warranty = completeReply('Si lo compraste en una tienda, tienes garantía legal. Reclama a quien te lo vendió y no solo a la marca, y asegúrate de tener la factura a mano.', 'se me a roto el movil al año y medio, tengo garantia?')!
    assert.match(warranty, /^Si lo compraste en una tienda[^]*\n\nLo nuevo tiene 3 años de garantía legal/)
    assert.match(completeReply('Lo más seguro es pagar la multa cuanto antes. Si la dejas pasar pueden aparecer recargos y el importe aumentará.', 'me a llegado una multa de trafico la pago ya o q')!, /20 días naturales puedes pagarla con un 50 % de descuento/)
  })
  it('si ya lo dice, o pregunta algo, no se añade nada', () => {
    for (const [t, m] of [
      ['Tienes tres años de garantía desde que lo compraste, así que reclama a la tienda.', '¿el móvil tiene garantía?'],
      ['Si la pagas en los primeros 20 días, tiene un 50 % de descuento.', 'me ha llegado una multa'],
      ['¿Lo compraste nuevo o de segunda mano?', '¿el móvil tiene garantía?'],
    ]) assert.equal(completeReply(t, m), t)
  })
  it('una cifra del mes no se dice «al año»', () => {
    assert.equal(completeReply('Tu ahorro mensual subiría de 485,00 € a 535,00 € al año, lo que supone 600,00 € extra cada doce meses.', 'si gasto 50 € menos'), 'Tu ahorro mensual subiría de 485,00 € a 535,00 € al mes, lo que supone 600,00 € extra cada doce meses.')
    for (const t of ['Con ese ahorro mensual, en total serían 6.420,00 € al año.', 'Tu ahorro mensual es de 535,00 €. Son 6.420,00 € al año.']) assert.equal(completeReply(t, 'si gasto 50 € menos'), t)
  })
  it('un porcentaje de los gastos no se llama «de tus ingresos»', () => {
    assert.equal(completeReply('Has gastado 210,00 € en restaurantes, que es un 20% de tus ingresos.', 'cómo voy', context), 'Has gastado 210,00 € en restaurantes, que es un 20% de tus gastos.')
    for (const t of ['Ahorras el 26 % de tus ingresos cada mes, y eso está muy bien.', 'La vivienda es el 36 % de tus ingresos, que es bastante.', 'El supermercado es un 20 % de tus ingresos este mes.']) assert.equal(completeReply(t, 'cómo voy', context), t)
    assert.match(JSON.stringify(readable(context)), /"label":"Restaurantes","amount":"210,00\s€","pctOfExpenses":"20/)
  })
  it('si no ha entendido algo y la IA solo promete explicarlo, se pregunta qué parte', () => {
    assert.match(completeReply('Te lo explico de forma sencilla.', 'lo de antes no me ha quedado claro')!, /^¿Qué parte .*\?|a esa\.$/)
  })
  it('al comparar dos compras, lo común se dice una vez', () => {
    const buy = (cuenta: string, own: string) => ({ consulta: { herramienta: 'simular', caso: 'comprar' }, resultado: { cuenta, te_lo_puedes_permitir: 'con cuidado', por_que: ['Ojo: tendrías que tirar de tu colchón, y es para imprevistos.', `Ojo: ${own}`] } }) as unknown as ChatToolResult
    const out = withCalcSupport('Yo elegiría el de 300,00 €.', [buy('Comprar algo de 300,00 €', 'los juntarías en 1 mes.'), buy('Comprar algo de 800,00 €', '«Viaje a Japón» dejaría de llegar a tiempo.')], 'el movil de 300 € o el de 800 €?')
    assert.equal(out.match(/tirar de tu colchón/g)?.length, 1)
    assert.match(out, /En los dos casos, tendrías que tirar de tu colchón[^]*Comprar algo de 300,00 €: Los juntarías en 1 mes\.[^]*Comprar algo de 800,00 €: «Viaje a Japón» dejaría/)
  })
})
