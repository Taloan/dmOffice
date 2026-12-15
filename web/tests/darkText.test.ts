import assert from 'node:assert/strict'
import { test } from 'node:test'
import { darkTextOnly, isDarkText, withoutImportantColor } from '../src/mail/darkText.ts'

test('Schwarz und dunkles Grau', () => {
  for (const v of ['black', '#000', '#242424', '#595959', 'rgb(0, 0, 0)', 'rgba(0,0,0,1)', '#201F1E', 'windowtext', 'rgb(0 0 0 / 80%)', 'black !important'])
    assert.ok(isDarkText(v), v)
  for (const v of ['white', '#fff', '#888888', '#1F497D', 'red', 'rgb(200,0,0)', 'var(--x, black)'])
    assert.ok(!isDarkText(v), v)
})

test('Outlook-Mail mit Absatz-Stilblock und schwarzer Schrift', () => {
  assert.ok(darkTextOnly('<style type="text/css" style="display:none"> P {margin-top:0;margin-bottom:0;} </style>'
    + '<div style="font-family: Aptos, &quot;Segoe UI&quot;; font-size: 12pt; color: rgba(0, 0, 0, 1)">Hallo</div>'))
  assert.ok(darkTextOnly('<style><!-- @font-face {font-family:Calibri} p.MsoNormal {margin:0cm} a:link, span.MsoHyperlink {color:#0563C1} --></style>'
    + '<p class="MsoNormal"><span style="color:black">Text</span> <a href="x" style="color:blue">Link</a></p>'))
  assert.ok(darkTextOnly('<div style="background-color: transparent; border-color: red"><font color="#000000">a</font></div>'))
  assert.ok(darkTextOnly('<p title="bgcolor=red">Die Option color: red steht nur im Text.</p>'))
})

test('Gestaltete Mails bleiben wie bisher', () => {
  for (const html of [
    '<table bgcolor="#ffffff"><tr><td>a</td></tr></table>',
    '<table background="x.png"></table>',
    '<div style="background:#fff">a</div>',
    '<div style="color:#1F497D">a</div>',
    '<font color="red">a</font>',
    '<style>.x{color:#fff}</style><p class="x">a</p>',
    '<style>@media (max-width:600px){ body { background-color: #eee } }</style>',
    '<style>a, p { color: red }</style>',
    '<style>@import url(x.css);</style>',
  ]) assert.ok(!darkTextOnly(html), html)
})

test('!important nur an der Schriftfarbe in Elementen entfernen', () => {
  assert.equal(withoutImportantColor('<p style="color: black !important; margin:0 !important">color: x !important</p>'),
    '<p style="color: black; margin:0 !important">color: x !important</p>')
})
