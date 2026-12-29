import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, FluentProvider, Input,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { Color20Regular, Copy20Regular, FolderArrowRight20Regular } from '@fluentui/react-icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { activeTheme, storedTheme } from '../theme'
import { t } from '../i18n'

// Rechtsklick-Menues wie in Windows/Outlook - fuer alle Bereiche dieselben Bausteine und dieselbe Reihenfolge:
//   Oeffnen · Neu … · Bearbeiten … · Umbenennen · Farbe · (Bereichseigenes) · Verschieben nach · Kopieren nach ·
//   Importieren/Exportieren · Loeschen (immer zuletzt, durch Strich getrennt)

export interface At { x: number; y: number }

/** Merkt sich, wo und fuer was das Kontextmenue offen ist. */
export function useContextMenu<T>() {
  const [ctx, setCtx] = useState<{ at: At; data: T } | null>(null)
  const open = useCallback((e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }, data: T) => {
    e.preventDefault()
    e.stopPropagation()
    setCtx({ at: { x: e.clientX, y: e.clientY }, data })
  }, [])
  const close = useCallback(() => setCtx(null), [])
  return { ctx, open, close }
}

const pointAt = (at: At) => ({ getBoundingClientRect: () => ({ x: at.x, y: at.y, top: at.y, left: at.x, bottom: at.y, right: at.x, width: 0, height: 0 }) })

/** Menue an der Mausposition. Ein Klick auf einen Eintrag schliesst es. */
export function ContextMenu({ at, onClose, children }: { at: At | null | undefined; onClose: () => void; children: React.ReactNode }) {
  if (!at) return null
  return (
    <Menu key={`${at.x},${at.y}`} open onOpenChange={(_, d) => !d.open && onClose()} positioning={{ autoSize: 'height', target: pointAt(at) as any, position: 'below', align: 'start', offset: 2 }}>
      <MenuPopover><MenuList>{children}</MenuList></MenuPopover>
    </Menu>
  )
}

const useStyles = makeStyles({
  swatches: { display: 'grid', gridTemplateColumns: 'repeat(5, 24px)', gap: '6px', padding: '8px' },
  swatch: { width: '24px', height: '24px', borderRadius: '50%', border: `1px solid ${tokens.colorNeutralStroke1}`, cursor: 'pointer', padding: 0 },
  on: { outline: `2px solid ${tokens.colorNeutralForeground1}`, outlineOffset: '1px' },
})

/** Farben fuer Kalender, Listen und Adressbuecher (wie im Dialog). */
export const collectionColors = ['#0F6CBD', '#13A10E', '#CA5010', '#C239B3', '#E3008C', '#986F0B', '#038387', '#8764B8', '#D13438', '#69797E']

/** Untermenue "Farbe" mit Farbfeldern. */
export function ColorMenu({ colors = collectionColors, current, onPick, label, square, none, noneLabel }: {
  colors?: string[]; current?: string | null; onPick: (c: string | null) => void; label?: string; square?: boolean; none?: boolean; noneLabel?: string
}) {
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><MenuItem icon={<Color20Regular />}>{label ?? t('Farbe')}</MenuItem></MenuTrigger>
      <MenuPopover><ColorSwatches colors={colors} current={current} onPick={onPick} square={square} none={none} noneLabel={noneLabel} /></MenuPopover>
    </Menu>
  )
}

/** Inhalt eines Farbmenüs (Farbfelder, auf Wunsch „Keine Farbe“) - für ColorMenu und Menüband-Knöpfe mit Farbwahl. */
export function ColorSwatches({ colors = collectionColors, current, onPick, square, none, noneLabel }: {
  colors?: string[]; current?: string | null; onPick: (c: string | null) => void; square?: boolean; none?: boolean
  /** Beschriftung des Eintrags ohne Farbe (sonst „Keine Farbe“) */
  noneLabel?: string
}) {
  const s = useStyles()
  return <>
    <div className={s.swatches}>
      {colors.map(c => (
        <button key={c} className={`${s.swatch} ${current?.toUpperCase() === c.toUpperCase() ? s.on : ''}`} style={{ background: c, borderRadius: square ? 6 : undefined }}
          title={c} aria-label={c} onClick={() => onPick(c)} />
      ))}
    </div>
    {none && <MenuList><MenuItem onClick={() => onPick(null)}>{noneLabel ?? t('Keine Farbe')}</MenuItem></MenuList>}
  </>
}

export interface Target { id: string | number; label: string; disabled?: boolean; depth?: number }

/** Untermenue "Verschieben nach" bzw. "Kopieren nach" mit den moeglichen Zielen. */
export function TargetMenu({ kind, targets, onPick, disabled }: {
  kind: 'move' | 'copy'; targets: Target[]; onPick: (id: string | number) => void; disabled?: boolean
}) {
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={kind === 'move' ? <FolderArrowRight20Regular /> : <Copy20Regular />} disabled={disabled || targets.length === 0}>
          {kind === 'move' ? t('Verschieben nach') : t('Kopieren nach')}
        </MenuItem>
      </MenuTrigger>
      <MenuPopover style={{ maxHeight: 420, overflowY: 'auto' }}>
        <MenuList>
          {targets.map(x => (
            <MenuItem key={x.id} disabled={x.disabled} onClick={() => onPick(x.id)}>{' '.repeat(4 * (x.depth ?? 0))}{x.label}</MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}

/** Kleiner Dialog fuer einen Namen (Umbenennen, Neuer Ordner) - statt prompt(). null: abgebrochen. */
export function askText(title: string, initial = '', label = t('Name'), ok = t('OK')): Promise<string | null> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (r: string | null) => { root.unmount(); host.remove(); resolve(r) }
    const dark = storedTheme() === 'dark' || (storedTheme() === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    function Ask() {
      const [value, setValue] = useState(initial)
      return (
        <Dialog open onOpenChange={(_, x) => !x.open && done(null)}>
          <DialogSurface style={{ maxWidth: 400 }}>
            <form onSubmit={e => { e.preventDefault(); if (value.trim()) done(value.trim()) }}>
              <DialogBody>
                <DialogTitle>{title}</DialogTitle>
                <DialogContent>
                  <Field label={label}>
                    <Input value={value} onChange={(_, d) => setValue(d.value)} autoFocus onFocus={e => e.currentTarget.select()} />
                  </Field>
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => done(null)}>{t('Abbrechen')}</Button>
                  <Button appearance="primary" type="submit" disabled={!value.trim()}>{ok}</Button>
                </DialogActions>
              </DialogBody>
            </form>
          </DialogSurface>
        </Dialog>
      )
    }
    root.render(<FluentProvider theme={activeTheme(dark)}><Ask /></FluentProvider>)
  })
}

/** Bestätigung mit dem Anmelde-Passwort (und bei Zwei-Faktor dem Code) für Heikles - null: abgebrochen. */
export function askPassword(title: string, withCode: boolean, ok = t('Bestätigen'), text?: string, passwordLabel = t('Passwort')): Promise<{ password: string; code?: string } | null> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (r: { password: string; code?: string } | null) => { root.unmount(); host.remove(); resolve(r) }
    const dark = storedTheme() === 'dark' || (storedTheme() === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    function Ask() {
      const [password, setPassword] = useState('')
      const [code, setCode] = useState('')
      // Konto ohne eigenes Passwort (über OIDC angelegt): nur Code, oder ohne Zwei-Faktor eine neue Anmeldung beim Anbieter
      const [mode, setMode] = useState<string>('password')
      const [provider, setProvider] = useState<{ name: string; confirmed: boolean } | null>(null)
      useEffect(() => {
        fetch('/api/auth/oidc/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(m => {
          if (!m?.confirm) return
          setMode(m.confirm)
          setProvider({ name: m.name ?? 'OIDC', confirmed: !!m.confirmed })
        }).catch(() => { })
      }, [])
      const codeOnly = mode === 'code'
      const byProvider = mode === 'provider'
      const needCode = codeOnly || (withCode && mode !== 'provider')
      const ready = byProvider ? !!provider?.confirmed : (codeOnly || !!password) && (!needCode || code.trim().length >= 6)
      return (
        <Dialog open onOpenChange={(_, x) => !x.open && done(null)}>
          <DialogSurface style={{ maxWidth: 400 }}>
            <form onSubmit={e => {
              e.preventDefault()
              if (!ready) return
              done({ password: byProvider || codeOnly ? '' : password, code: needCode ? code.trim() : undefined })
            }}>
              <DialogBody>
                <DialogTitle>{title}</DialogTitle>
                <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {text && <Text>{text}</Text>}
                  {byProvider ? (provider?.confirmed
                    ? <Text>{t('Bei {name} bestätigt.', { name: provider.name })}</Text>
                    : <>
                      <Text>{t('Dein Konto hat kein eigenes Passwort. Bestätige mit einer neuen Anmeldung bei {name} und starte den Vorgang danach noch einmal.', { name: provider?.name ?? 'OIDC' })}</Text>
                      <div><Button onClick={() => { window.location.href = '/api/auth/oidc/start?reauth=1&back=' + encodeURIComponent(location.hash || '#/') }}>{t('Bei {name} bestätigen', { name: provider?.name ?? 'OIDC' })}</Button></div>
                    </>)
                    : !codeOnly &&
                    <Field label={passwordLabel}>
                      <Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} autoFocus autoComplete="current-password" />
                    </Field>}
                  {needCode && <Field label={t('Code aus der Authenticator-App oder Wiederherstellungscode')}>
                    <Input value={code} onChange={(_, d) => setCode(d.value)} autoFocus={codeOnly} autoComplete="one-time-code" inputMode="text" />
                  </Field>}
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => done(null)}>{t('Abbrechen')}</Button>
                  <Button appearance="primary" type="submit" disabled={!ready}>{ok}</Button>
                </DialogActions>
              </DialogBody>
            </form>
          </DialogSurface>
        </Dialog>
      )
    }
    root.render(<FluentProvider theme={activeTheme(dark)}><Ask /></FluentProvider>)
  })
}

/** Rueckfrage als eigener Dialog - statt confirm(), das der Browser stumm mit "Nein" beantwortet,
 * sobald man dort "keine weiteren Dialoge" gewaehlt hat. Leerer Titel: nur der Fragetext. */
export function askConfirm(title: string, text: string, ok = t('OK')): Promise<boolean> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (r: boolean) => { root.unmount(); host.remove(); resolve(r) }
    const dark = storedTheme() === 'dark' || (storedTheme() === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    root.render(
      <FluentProvider theme={activeTheme(dark)}>
        <Dialog open onOpenChange={(_, x) => !x.open && done(false)}>
          <DialogSurface style={{ maxWidth: 440 }}>
            <DialogBody>
              {title && <DialogTitle>{title}</DialogTitle>}
              <DialogContent>{text}</DialogContent>
              <DialogActions>
                <Button onClick={() => done(false)}>{t('Abbrechen')}</Button>
                <Button appearance="primary" onClick={() => done(true)} autoFocus>{ok}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      </FluentProvider>)
  })
}

/** Zwei Wege zur Wahl (dazu Abbrechen): liefert first oder second, null bei Abbrechen. */
export function askChoice<T extends string>(title: string, text: string, first: { value: T; label: string }, second: { value: T; label: string }): Promise<T | null> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (r: T | null) => { root.unmount(); host.remove(); resolve(r) }
    const dark = storedTheme() === 'dark' || (storedTheme() === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    root.render(
      <FluentProvider theme={activeTheme(dark)}>
        <Dialog open onOpenChange={(_, x) => !x.open && done(null)}>
          <DialogSurface style={{ maxWidth: 480 }}>
            <DialogBody>
              {title && <DialogTitle>{title}</DialogTitle>}
              <DialogContent>{text}</DialogContent>
              <DialogActions>
                <Button onClick={() => done(null)}>{t('Abbrechen')}</Button>
                <Button onClick={() => done(second.value)}>{second.label}</Button>
                <Button appearance="primary" onClick={() => done(first.value)} autoFocus>{first.label}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      </FluentProvider>)
  })
}

/** Tippt der Benutzer gerade (Feld, Editor)? Dann gelten die Tastenkuerzel der Liste nicht. */
export function isTyping(e: { target: EventTarget | null; ctrlKey?: boolean; metaKey?: boolean }): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  // Ein Kästchen ist kein Textfeld: Kürzel mit Strg gelten auch dort. Leertaste, Enter, Entf und Pfeile bleiben beim Kästchen
  if ((e.ctrlKey || e.metaKey) && (el as HTMLInputElement).type === 'checkbox') return !!el.closest('[role=dialog],[role=menu],[role=listbox]')
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || !!el.closest?.('[role=dialog],[role=menu],[role=listbox]')
}

/**
 * Mehrfachauswahl wie im Explorer: Klick waehlt einen, Strg+Klick schaltet um, Umschalt+Klick waehlt den Bereich.
 * order: die Eintraege in der angezeigten Reihenfolge.
 */
export function useMultiSelect<K extends string | number>(order: K[]) {
  const [selected, setSelected] = useState<K[]>([])
  const anchor = useRef<K | null>(null)
  const orderRef = useRef(order)
  orderRef.current = order
  const click = useCallback((e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, id: K) => {
    const list = orderRef.current
    if (e.ctrlKey || e.metaKey) {
      setSelected(sel => sel.includes(id) ? sel.filter(x => x !== id) : [...sel, id])
      anchor.current = id
    } else if (e.shiftKey && anchor.current != null && list.includes(anchor.current)) {
      const a = list.indexOf(anchor.current), b = list.indexOf(id)
      setSelected(list.slice(Math.min(a, b), Math.max(a, b) + 1))
    } else {
      setSelected([id])
      anchor.current = id
    }
  }, [])
  /** Rechtsklick: ausserhalb der Auswahl waehlt er genau diesen Eintrag (wie Outlook). */
  const pick = useCallback((id: K) => setSelected(sel => (sel.includes(id) ? sel : (anchor.current = id, [id]))), [])
  const all = useCallback(() => setSelected(orderRef.current), [])
  const clear = useCallback(() => setSelected([]), [])
  /** Pfeiltasten: naechster/voriger Eintrag, mit Umschalt die Auswahl erweitern. */
  const step = useCallback((dir: 1 | -1, extend: boolean) => {
    const list = orderRef.current
    if (!list.length) return null
    setSelected(sel => {
      const last = sel.length ? sel[sel.length - 1] : null
      const i = last == null ? (dir > 0 ? -1 : list.length) : list.indexOf(last)
      const next = list[Math.max(0, Math.min(list.length - 1, i + dir))]
      if (!extend) { anchor.current = next; return [next] }
      const a = anchor.current != null && list.includes(anchor.current) ? list.indexOf(anchor.current) : i
      const b = list.indexOf(next)
      // Der zuletzt erreichte Eintrag steht hinten - von dort geht es weiter
      return [...list.slice(Math.min(a, b), Math.max(a, b) + 1).filter(x => x !== next), next]
    })
  }, [])
  return { selected, setSelected, click, pick, all, clear, step }
}
