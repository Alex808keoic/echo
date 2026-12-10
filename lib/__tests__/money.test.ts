/**
 * Parseo de importes: la coma es el decimal es-ES, pero muchos teclados
 * móviles solo ofrecen el punto. "12.50" nunca puede convertirse en 1.250 €.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { amountError, centsToInputValue, CONFIRM_MOVEMENT_CENTS, formatCents, MAX_MOVEMENT_CENTS, parseAmountToCents, parseBalanceToCents } from '../money'

describe('parseAmountToCents', () => {
  it('coma decimal (es-ES)', () => {
    assert.equal(parseAmountToCents('12,50'), 1250)
    assert.equal(parseAmountToCents('12,5'), 1250)
    assert.equal(parseAmountToCents('0,99'), 99)
    assert.equal(parseAmountToCents('1.234,56'), 123456)
    assert.equal(parseAmountToCents('1.234.567,8'), 123456780)
  })

  it('punto decimal con 1 o 2 cifras (teclado móvil)', () => {
    assert.equal(parseAmountToCents('12.50'), 1250)
    assert.equal(parseAmountToCents('12.5'), 1250)
    assert.equal(parseAmountToCents('0.5'), 50)
    assert.equal(parseAmountToCents('1234.56'), 123456)
  })

  it('punto de miles cuando agrupa de 3 en 3', () => {
    assert.equal(parseAmountToCents('1.234'), 123400)
    assert.equal(parseAmountToCents('12.500'), 1250000)
    assert.equal(parseAmountToCents('1.234.567'), 123456700)
  })

  it('enteros, espacios y símbolo de euro', () => {
    assert.equal(parseAmountToCents('12'), 1200)
    assert.equal(parseAmountToCents(' 12,50 € '), 1250)
    assert.equal(parseAmountToCents('1 234,50'), 123450)
  })

  it('rechaza formatos ambiguos o inválidos', () => {
    for (const raw of ['', 'abc', '12,5,0', '12.5.0', '12.5000', '1.23,45', '12,505', '1,234.56', '12.', '.5', ',5']) {
      assert.equal(parseAmountToCents(raw), null, raw)
    }
  })

  it('rechaza cero y negativos', () => {
    assert.equal(parseAmountToCents('0'), null)
    assert.equal(parseAmountToCents('-12,50'), null)
  })
})

describe('parseBalanceToCents', () => {
  it('admite cero y negativos con ambos separadores', () => {
    assert.equal(parseBalanceToCents('0'), 0)
    assert.equal(parseBalanceToCents('-12,50'), -1250)
    assert.equal(parseBalanceToCents('-12.50'), -1250)
    assert.equal(parseBalanceToCents('-1.234'), -123400)
  })

  it('lo que rellena el formulario se vuelve a leer igual', () => {
    for (const cents of [0, 5, 1250, 123456, -987654]) {
      assert.equal(parseBalanceToCents(centsToInputValue(cents)), cents)
    }
  })
})

describe('formatCents · signo', () => {
  it('un importe negativo siempre lleva «-», también sin withSign (líquido, patrimonio, disponible)', () => {
    assert.equal(formatCents(-174_079), '-1.740,79 €')
    assert.equal(formatCents(-174_079, true), '-1.740,79 €')
    assert.equal(formatCents(-1), '-0,01 €')
  })

  it('withSign solo añade «+» a los positivos; el cero nunca lleva signo', () => {
    assert.equal(formatCents(174_079), '1.740,79 €')
    assert.equal(formatCents(174_079, true), '+1.740,79 €')
    assert.equal(formatCents(0), '0,00 €')
    assert.equal(formatCents(0, true), '0,00 €')
    assert.equal(formatCents(-0), '0,00 €')
  })
})

describe('amountError (auditoría B2)', () => {
  it('explica por qué no vale cada importe', () => {
    assert.match(amountError('1,234.56') ?? '', /coma para los decimales y el punto para los miles/)
    assert.match(amountError('') ?? '', /Escribe un importe/)
    assert.match(amountError('0') ?? '', /mayor que cero/)
    assert.match(amountError('-5') ?? '', /mayor que cero/)
    assert.match(amountError('0,001') ?? '', /dos decimales/)
    assert.match(amountError('abc') ?? '', /solo el número/)
  })
  it('los importes válidos no dan error', () => {
    for (const ok of ['12,50', '12.50', '1.234,56', '1.234', ' 7 ', '12,5€']) assert.equal(amountError(ok), null, ok)
  })
  it('topes: 10.000.000 € como mucho, confirmar desde 100.000 €', () => {
    assert.equal(MAX_MOVEMENT_CENTS, 1_000_000_000)
    assert.equal(CONFIRM_MOVEMENT_CENTS, 10_000_000)
  })
})
