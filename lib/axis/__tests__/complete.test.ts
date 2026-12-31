import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isBareVerdict, isUnfinished, withoutPromise } from '../../unfinished'
import { completeReply, neutralGender } from '../chat/complete'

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
