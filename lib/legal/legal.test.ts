import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLegalPath, LEGAL_EMAIL, LEGAL_OWNER, linkify, privacyDoc, refundsDoc, REFUND_DAYS, termsDoc, type LegalDoc } from './content'
import { LEGAL_APP } from './app'

const allText = (doc: LegalDoc) =>
  [doc.title, doc.intro, ...doc.sections.flatMap((s) => [s.heading, ...(s.paragraphs ?? []), ...(s.list ?? [])])].join('\n')

test('los tres textos dicen quién es el responsable y cómo contactar', () => {
  for (const doc of [privacyDoc(LEGAL_APP), termsDoc(LEGAL_APP)]) {
    const text = allText(doc)
    assert.ok(text.includes(LEGAL_OWNER), `${doc.path} sin titular`)
    assert.ok(text.includes(LEGAL_EMAIL), `${doc.path} sin email`)
    assert.ok(text.includes(LEGAL_APP.name), `${doc.path} sin el nombre de la app`)
  }
  assert.ok(allText(refundsDoc(LEGAL_APP)).includes(LEGAL_EMAIL))
})

test('reembolsos: los días de la política aparecen y la política no recorta derechos', () => {
  const text = allText(refundsDoc(LEGAL_APP))
  assert.ok(text.includes(`${REFUND_DAYS} días`))
  assert.match(text, /no limita los derechos/)
})

test('privacidad: nombra a todos los proveedores de esta app y los avisos van a los términos', () => {
  const text = allText(privacyDoc(LEGAL_APP))
  for (const provider of [...LEGAL_APP.aiProviders, ...LEGAL_APP.extraProviders]) assert.ok(text.includes(provider))
  const terms = allText(termsDoc(LEGAL_APP))
  for (const warning of LEGAL_APP.warnings) assert.ok(terms.includes(warning))
})

test('las páginas legales se reconocen con o sin barra final', () => {
  assert.ok(isLegalPath('/privacidad'))
  assert.ok(isLegalPath('/terminos/'))
  assert.ok(isLegalPath('/reembolsos'))
  assert.ok(!isLegalPath('/'))
  assert.ok(!isLegalPath(null))
})

test('linkify convierte emails y webs en enlaces sin perder texto', () => {
  const parts = linkify(`Escribe a ${LEGAL_EMAIL} o mira www.aepd.es.`)
  assert.equal(parts.map((p) => p.text).join(''), `Escribe a ${LEGAL_EMAIL} o mira www.aepd.es.`)
  assert.deepEqual(parts.filter((p) => p.href).map((p) => p.href), [`mailto:${LEGAL_EMAIL}`, 'https://www.aepd.es'])
})
