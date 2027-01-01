// Einstellungen des Texteditors: Schrift, Anzeige, Bearbeiten, Einrückung und Abweichungen je Sprache. Änderungen gelten erst nach „OK“.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, makeStyles, Option, OptionGroup, Radio, RadioGroup, Tab, TabList, Text, tokens } from '@fluentui/react-components'
import { useState } from 'react'
import { featureOn } from '../api'
import { t } from '../i18n'
import { FieldGroup } from '../shell/FieldGroup'
import { GROUPS, type Lang, langById, LANGS } from './kinds.ts'
import { pairChar } from './hints.ts'
import { DEFAULTS, FONTS, type LangSettings, setLang, SHORT_LIST, SIZES, type TextSettings, WIDTHS } from './settings.ts'

const useStyles = makeStyles({
  surface: { maxWidth: '560px', width: 'calc(100vw - 24px)' },
  pane: { display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '12px', minHeight: '330px' },
  two: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', '@media (max-width: 480px)': { gridTemplateColumns: '1fr' } },
  checks: { display: 'flex', flexDirection: 'column' },
  sample: { padding: '8px 12px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground1, whiteSpace: 'pre', overflow: 'hidden', lineHeight: 1.45 },
  hint: { color: tokens.colorNeutralForeground3 },
  list: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
  row: { display: 'flex', flexWrap: 'wrap', columnGap: '8px', alignItems: 'center' },
  pair: { display: 'flex', gap: '4px', alignItems: 'center' },
  char: { width: '44px', minWidth: '44px' },
})

/** Name einer Sprache in der Oberfläche: Eigennamen bleiben, beschreibende Namen werden übersetzt */
export const langName = (l: Lang) => l.id === 'text' ? t('Text') : l.id === 'jsonc' ? t('JSON mit Kommentaren') : l.name

/** Darstellung des Texteditors, in der Reihenfolge von TextSettings.look */
const LOOKS = [() => t('Wie dmOffice'), () => t('Hell'), () => t('Dunkel')]

/** Woher Vorschläge kommen, in der Reihenfolge von TextSettings.completeMode */
const MODES = [() => t('Wörter der Datei und Sprache'), () => t('Nur Sprache'), () => t('Nur Wörter der Datei')]
const CLOSERS: ['closeRound' | 'closeSquare' | 'closeCurly' | 'closeDouble' | 'closeSingle', string][] = [['closeRound', '( )'], ['closeSquare', '[ ]'], ['closeCurly', '{ }'], ['closeDouble', '" "'], ['closeSingle', "' '"]]
const PAIRS: ['pair1l' | 'pair2l' | 'pair3l', 'pair1r' | 'pair2r' | 'pair3r'][] = [['pair1l', 'pair1r'], ['pair2l', 'pair2r'], ['pair3l', 'pair3r']]
/** Das zuletzt eingegebene zulässige Zeichen als Nummer. Leeres Feld: 0; nur Unzulässiges getippt: Es bleibt beim bisherigen (old) */
const charOf = (typed: string, old: number) => typed ? [...typed].map(x => x.codePointAt(0)!).filter(c => c !== old && pairChar(c)).pop() ?? old : 0

type Pane = 'look' | 'edit' | 'more' | 'lang'
type Tri = 'same' | 'on' | 'off'
const tri = (v: boolean | undefined): Tri => v === undefined ? 'same' : v ? 'on' : 'off'
const untri = (v: Tri) => v === 'same' ? undefined : v === 'on'

export function TextSettingsDialog({ settings, lang, onOk, onClose }: { settings: TextSettings; /** Sprache der offenen Datei: steht bei „Je Sprache“ zuerst da */ lang: string; onOk: (s: TextSettings) => void; onClose: () => void }) {
  const s = useStyles()
  const [pane, setPane] = useState<Pane>('look')
  const [cur, setCur] = useState(settings)
  const [id, setId] = useState(lang)
  const set = (patch: Partial<TextSettings>) => setCur(old => ({ ...old, ...patch }))
  const plus = featureOn('textcomplete')
  const check = (key: 'lineNumbers' | 'wrap' | 'whitespace' | 'activeLine' | 'guides' | 'fold' | 'changes' | 'brackets' | 'complete' | 'check' | 'detectIndent' | 'printNumbers'
    | 'completeTab' | 'completeEnter' | 'completeShort' | 'params' | 'noNumbers' | 'closeRound' | 'closeSquare' | 'closeCurly' | 'closeDouble' | 'closeSingle' | 'closeTags', label: string) =>
    <Checkbox checked={cur[key]} label={label} onChange={(_, d) => set({ [key]: !!d.checked })} />
  const own: LangSettings = cur.byLang[id] ?? {}
  const setOwn = (patch: LangSettings) => setCur(old => setLang(old, id, { ...old.byLang[id], ...patch }))
  const name = (x: string) => langName(langById(x))
  const pick = (label: string, value: Tri, on: string, off: string, change: (v: boolean | undefined) => void) =>
    <Field label={label}><Dropdown value={value === 'same' ? t('Wie allgemein') : value === 'on' ? on : off} selectedOptions={[value]} onOptionSelect={(_, d) => change(untri(d.optionValue as Tri))}>
      <Option value="same">{t('Wie allgemein')}</Option><Option value="on">{on}</Option><Option value="off">{off}</Option>
    </Dropdown></Field>
  const others = Object.keys(cur.byLang).sort((a, b) => name(a).localeCompare(name(b)))
  return <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose() }}><DialogSurface className={s.surface}><DialogBody>
    <DialogTitle>{t('Einstellungen des Texteditors')}</DialogTitle>
    <DialogContent>
      <TabList selectedValue={pane} onTabSelect={(_, d) => setPane(d.value as Pane)} size="small">
        <Tab value="look">{t('Anzeige')}</Tab>
        <Tab value="edit">{t('Bearbeiten')}</Tab>
        {plus && <Tab value="more">{t('Ergänzen')}</Tab>}
        <Tab value="lang">{t('Je Sprache')}</Tab>
      </TabList>
      {pane === 'look' && <div className={s.pane}>
        <div className={s.two}>
          <Field label={t('Schrift')}><Dropdown value={cur.font === 0 ? t('Standard') : FONTS[cur.font].name} selectedOptions={[String(cur.font)]} onOptionSelect={(_, d) => set({ font: Number(d.optionValue) })}>
            {FONTS.map((f, i) => <Option key={f.name} value={String(i)} text={i === 0 ? t('Standard') : f.name}><span style={{ fontFamily: f.css }}>{i === 0 ? t('Standard') : f.name}</span></Option>)}
          </Dropdown></Field>
          <Field label={t('Schriftgröße')}><Dropdown value={`${cur.size} px`} selectedOptions={[String(cur.size)]} onOptionSelect={(_, d) => set({ size: Number(d.optionValue) })}>
            {SIZES.map(n => <Option key={n} value={String(n)}>{`${n} px`}</Option>)}
          </Dropdown></Field>
        </div>
        <div className={s.sample} style={{ fontFamily: FONTS[cur.font].css, fontSize: cur.size }} aria-hidden>{'function gruss(name) {\n  return `Hallo ${name}!` // 0O 1lI\n}'}</div>
        <Field label={t('Anzeigen')}><FieldGroup className={s.checks}>
          {check('lineNumbers', t('Zeilennummern'))}
          {check('wrap', t('Lange Zeilen umbrechen'))}
          {check('whitespace', t('Leerzeichen und Tabs anzeigen'))}
          {check('activeLine', t('Aktuelle Zeile hervorheben'))}
          {check('guides', t('Einrückungslinien'))}
          {check('fold', t('Blöcke zum Ein- und Ausklappen'))}
          {check('changes', t('Geänderte Zeilen am Rand markieren'))}
        </FieldGroup></Field>
        {featureOn('textlook')
          ? <Field label={t('Darstellung')}><Dropdown value={LOOKS[cur.look]()} selectedOptions={[String(cur.look)]} onOptionSelect={(_, d) => set({ look: Number(d.optionValue) })}>
            {LOOKS.map((name, i) => <Option key={i} value={String(i)}>{name()}</Option>)}
          </Dropdown></Field>
          : <Text size={200} className={s.hint}>{t('Die Farben der Hervorhebung folgen dem hellen oder dunklen Design von dmOffice.')}</Text>}
      </div>}
      {pane === 'edit' && <div className={s.pane}>
        <Field label={t('Beim Schreiben')}><FieldGroup className={s.checks}>
          {plus ? check('brackets', t('Zusammengehörige Klammern hervorheben')) : check('brackets', t('Klammern und Anführungszeichen ergänzen und Paare hervorheben'))}
          {!plus && check('complete', t('Wörter aus der Datei und der Sprache vorschlagen'))}
          {check('check', t('Format prüfen (JSON, XML, YAML, CSV)'))}
        </FieldGroup></Field>
        <div className={s.two}>
          <Field label={t('Einrücken mit')}><RadioGroup value={cur.tabs ? 'tabs' : 'spaces'} onChange={(_, d) => set({ tabs: d.value === 'tabs' })}>
            <Radio value="spaces" label={t('text|Leerzeichen')} /><Radio value="tabs" label={t('Tabs')} />
          </RadioGroup></Field>
          <Field label={t('Breite der Einrückung')}><Dropdown value={String(cur.width)} selectedOptions={[String(cur.width)]} onOptionSelect={(_, d) => set({ width: Number(d.optionValue) })}>
            {WIDTHS.map(n => <Option key={n} value={String(n)}>{String(n)}</Option>)}
          </Dropdown></Field>
        </div>
        {check('detectIndent', t('Einrückung aus der Datei erraten, wenn sie eine hat'))}
        <Field label={t('Drucken')}><FieldGroup className={s.checks}>{check('printNumbers', t('Zeilennummern mitdrucken'))}</FieldGroup></Field>
      </div>}
      {pane === 'more' && <div className={s.pane}>
        {check('complete', t('Beim Tippen Vorschläge anzeigen'))}
        <div className={s.two}>
          <Field label={t('Vorschläge aus')}><Dropdown disabled={!cur.complete} value={MODES[cur.completeMode]()} selectedOptions={[String(cur.completeMode)]} onOptionSelect={(_, d) => set({ completeMode: Number(d.optionValue) })}>
            {MODES.map((name, i) => <Option key={i} value={String(i)}>{name()}</Option>)}
          </Dropdown></Field>
          <Field label={t('Ab getippten Zeichen')}><Dropdown disabled={!cur.complete} value={String(cur.completeFrom)} selectedOptions={[String(cur.completeFrom)]} onOptionSelect={(_, d) => set({ completeFrom: Number(d.optionValue) })}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <Option key={n} value={String(n)}>{String(n)}</Option>)}
          </Dropdown></Field>
        </div>
        <div className={s.two}>
          <Field label={t('Vorschlag übernehmen mit')}><FieldGroup className={s.row}>{check('completeTab', t('Tab'))}{check('completeEnter', t('Enter'))}</FieldGroup></Field>
          <FieldGroup className={s.checks}>
            {check('completeShort', t('Kurze Liste (höchstens {n} Vorschläge)', { n: SHORT_LIST }))}
            {check('noNumbers', t('Für Zahlen nichts vorschlagen'))}
          </FieldGroup>
        </div>
        {check('params', t('Parameter von Funktionen der Datei anzeigen'))}
        <Field label={t('Von selbst schließen')}><FieldGroup className={s.row}>
          {CLOSERS.map(([key, label]) => <span key={key}>{check(key, label)}</span>)}
          {check('closeTags', t('HTML- und XML-Tags'))}
        </FieldGroup></Field>
        <Field label={t('Eigene Zeichenpaare (links, rechts)')}><FieldGroup className={s.row}>
          {PAIRS.map(([l, r], i) => <span key={l} className={s.pair}>
            <Input className={s.char} aria-label={t('Zeichenpaar {n}, links', { n: i + 1 })} value={cur[l] ? String.fromCodePoint(cur[l]) : ''} onChange={(_, d) => set({ [l]: charOf(d.value, cur[l]) })} />
            <Input className={s.char} aria-label={t('Zeichenpaar {n}, rechts', { n: i + 1 })} value={cur[r] ? String.fromCodePoint(cur[r]) : ''} onChange={(_, d) => set({ [r]: charOf(d.value, cur[r]) })} />
          </span>)}
        </FieldGroup></Field>
      </div>}
      {pane === 'lang' && <div className={s.pane}>
        <Text size={200} className={s.hint}>{t('Für einzelne Sprachen lässt sich festlegen, was von den allgemeinen Einstellungen abweicht, zum Beispiel Tabs in Makefiles oder Zeilenumbruch in Markdown.')}</Text>
        <Field label={t('Sprache')}><Dropdown value={name(id)} selectedOptions={[id]} onOptionSelect={(_, d) => setId(d.optionValue!)} listbox={{ style: { maxHeight: 320 } }}>
          {GROUPS.map(([g, label]) => <OptionGroup key={g} label={t(label)}>{LANGS.filter(l => l.group === g).map(l => <Option key={l.id} value={l.id}>{name(l.id)}</Option>)}</OptionGroup>)}
        </Dropdown></Field>
        <div className={s.two}>
          {pick(t('Lange Zeilen umbrechen'), tri(own.wrap), t('Ja'), t('Nein'), v => setOwn({ wrap: v }))}
          {pick(t('Zeilennummern'), tri(own.lineNumbers), t('Ja'), t('Nein'), v => setOwn({ lineNumbers: v }))}
          {pick(t('Einrücken mit'), tri(own.tabs), t('Tabs'), t('text|Leerzeichen'), v => setOwn({ tabs: v }))}
          <Field label={t('Breite der Einrückung')}><Dropdown value={own.width === undefined ? t('Wie allgemein') : String(own.width)} selectedOptions={[own.width === undefined ? 'same' : String(own.width)]} onOptionSelect={(_, d) => setOwn({ width: d.optionValue === 'same' ? undefined : Number(d.optionValue) })}>
            <Option value="same">{t('Wie allgemein')}</Option>{WIDTHS.map(n => <Option key={n} value={String(n)}>{String(n)}</Option>)}
          </Dropdown></Field>
        </div>
        {others.length > 0 && <Field label={t('Sprachen mit eigenen Angaben')}><div className={s.list}>
          {others.map(x => <Button key={x} size="small" appearance={x === id ? 'primary' : 'secondary'} onClick={() => setId(x)}>{name(x)}</Button>)}
          {cur.byLang[id] && <Button size="small" appearance="subtle" onClick={() => setCur(old => setLang(old, id, {}))}>{t('„{name}“ wie allgemein', { name: name(id) })}</Button>}
        </div></Field>}
      </div>}
    </DialogContent>
    <DialogActions>
      <Button appearance="subtle" style={{ marginRight: 'auto' }} onClick={() => setCur({ ...DEFAULTS, zoom: cur.zoom })}>{t('Auf Vorgaben zurücksetzen')}</Button>
      <Button onClick={onClose}>{t('Abbrechen')}</Button>
      <Button appearance="primary" onClick={() => onOk(cur)}>{t('OK')}</Button>
    </DialogActions>
  </DialogBody></DialogSurface></Dialog>
}
