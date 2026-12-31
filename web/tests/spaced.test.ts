import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spaced } from '../src/mail/spaced.ts'

const text = (html: string) => spaced(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

test('Zeilenwechsel in HTML werden zu Leerzeichen', () => {
  assert.equal(text('Viele Grüße<div>Max</div>'), 'Viele Grüße Max')
  assert.equal(text('<div>Viele Grüße</div><div>Max</div>'), 'Viele Grüße Max')
  assert.equal(text('Viele Grüße<br>Max'), 'Viele Grüße Max')
  assert.equal(text('<p style="margin:0">Viele <b>Grüße</b></p><p>Max</p>'), 'Viele Grüße Max')
})

test('Auszeichnungen im Wort trennen nicht', () => {
  assert.equal(text('Do<b>nau</b>dampf<picture></picture>schiff'), 'Donaudampfschiff')
})
