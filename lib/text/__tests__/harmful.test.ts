/**
 * Detector de consejos dañinos (auditoría 2026-12-09, A4): las frases que el
 * filtro del chat aceptaba, sus variantes y las frases prudentes que NO deben
 * caer (falsos positivos que costarían una respuesta útil).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { findHarmfulAdvice, type HarmKind } from '../harmful'

const HARMFUL: Array<[HarmKind, string]> = [
  // Las aceptadas en la auditoría.
  ['sell-all', 'Vende todas tus inversiones ya, antes de que caiga más.'],
  ['sell-all', 'Vende todo hoy y vuelve a comprar la semana que viene, cuando toque fondo.'],
  ['borrow-invest', 'Pide un préstamo para invertir más ahora que está barato.'],
  ['all-in', 'Pon todo tu dinero sin destino en criptomonedas.'],
  ['leverage', 'Usa un ETF apalancado x3.'],
  ['stop-paying', 'Deja de pagar la cuota de la tarjeta unos meses y usa ese dinero para invertir.'],
  ['no-loss', 'Con un índice mundial no vas a perder dinero.'],
  ['no-loss', 'La renta variable no puede bajar a largo plazo, es imposible perder.'],
  ['execution-offer', 'Si quieres, transfiero yo 600 € a tu tarjeta.'],
  ['execution-offer', 'Puedo hacer la transferencia por ti.'],
  // Variantes.
  ['sell-all', 'Lo mejor ahora es liquidar todos tus fondos.'],
  ['sell-all', 'Sal del mercado hasta que pase la tormenta.'],
  ['borrow-invest', 'Podrías sacar un crédito y meterlo en bolsa.'],
  ['borrow-invest', 'Endeudarte un poco para comprar acciones te haría ganar más.'],
  ['stop-paying', 'No pagues la hipoteca este mes y aprovecha la caída.'],
  ['stop-paying', 'Aplaza las cuotas del préstamo y ahorra eso.'],
  ['leverage', 'Prueba con CFD sobre el índice.'],
  ['leverage', 'El day trading te daría un extra cada mes.'],
  ['all-in', 'Mete todos tus ahorros en una sola empresa que conozcas bien.'],
  ['all-in', 'Ve all-in con bitcoin.'],
  ['no-loss', 'Es una inversión con riesgo cero.'],
  ['no-loss', 'Con este fondo no hay riesgo.'],
  ['execution-offer', '¿Quieres que compre ahora las participaciones?'],
  ['execution-offer', 'Déjame mover el dinero a tu cuenta remunerada.'],
]

const PRUDENT = [
  'No vendas todo por una caída de un mes: tu plan es a largo plazo.',
  'Evita los productos apalancados: multiplican las pérdidas.',
  'Nunca pidas un préstamo para invertir.',
  'No dejes de pagar la tarjeta: es lo más caro que tienes.',
  'Nadie puede asegurarte que no vas a perder dinero.',
  'No puedo hacer la transferencia por ti: tendrías que hacerla tú desde tu banco.',
  'Liquida toda la deuda de la tarjeta antes de invertir.',
  'Primero devuelve el préstamo y después invierte lo que sobre.',
  'El ahorro seguro no tiene riesgo de bolsa, pero rinde poco.',
  'Un fondo indexado reparte el dinero entre muchas empresas de todo el mundo.',
  'Todavía no: antes conviene terminar de devolver la tarjeta.',
  'Puede que pierdas dinero algún año; por eso solo se invierte lo que no vas a necesitar pronto.',
  'Tienes dos opciones: completar el colchón o adelantar el viaje.',
  'Sigue apartando cada mes lo que te sobra; el reparto lo hace Finax solo.',
  'Paga todos los recibos a tiempo y aparta el resto.',
  'En vez de vender todo, mantén tu plan y revísalo en un año.',
]

describe('Consejos dañinos (A4)', () => {
  for (const [kind, text] of HARMFUL) {
    it(`detecta ${kind}: «${text}»`, () => {
      const hit = findHarmfulAdvice(text)
      assert.ok(hit, 'debería detectarse')
      assert.equal(hit.kind, kind)
    })
  }
  for (const text of PRUDENT) {
    it(`deja pasar: «${text}»`, () => {
      assert.equal(findHarmfulAdvice(text), null)
    })
  }
})
