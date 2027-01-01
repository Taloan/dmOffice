// [feature:pdfarchive]
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pdfaLabel } from '../src/pdf/archive.ts'

const ns = 'xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"'
const xmp = (inner: string, attrs = '') => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${attrs}>${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`

test('Stufe als Element, als Attribut und mit anderem Kürzel', () => {
  assert.equal(pdfaLabel(xmp('<pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>', ns)), 'PDF/A-3b')
  assert.equal(pdfaLabel(xmp('', `${ns} pdfaid:part="1" pdfaid:conformance="A"`)), 'PDF/A-1a')
  assert.equal(pdfaLabel(xmp("<a:part> 2 </a:part>\n<a:conformance>U</a:conformance>", "xmlns:a='http://www.aiim.org/pdfa/ns/id/'")), 'PDF/A-2u')
})
test('PDF/A-4 kommt ohne oder mit Stufe', () => {
  assert.equal(pdfaLabel(xmp('<pdfaid:part>4</pdfaid:part><pdfaid:rev>2020</pdfaid:rev>', ns)), 'PDF/A-4')
  assert.equal(pdfaLabel(xmp('<pdfaid:part>4</pdfaid:part><pdfaid:conformance>F</pdfaid:conformance>', ns)), 'PDF/A-4f')
})
test('Ohne Kennzeichnung bleibt die PDF bearbeitbar', () => {
  assert.equal(pdfaLabel(null), '')
  assert.equal(pdfaLabel(xmp('<dc:title>PDF/A-3b</dc:title>')), '')
  assert.equal(pdfaLabel(xmp('<pdfaid:part></pdfaid:part>', ns)), '')
  // PDF/UA und PDF/X haben eigene Namensräume
  assert.equal(pdfaLabel(xmp('<pdfuaid:part>1</pdfuaid:part>', 'xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/"')), '')
})
// [/feature:pdfarchive]
