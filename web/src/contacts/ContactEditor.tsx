import { Dialog, DialogSurface, Spinner } from '@fluentui/react-components'
import { useEffect, useRef, useState } from 'react'
import { Collection, Contact, api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { askConfirm } from '../shell/context'
import { ContactForm, empty } from './ContactsView'

/** Neuer Kontakt aus Adresse und Name einer Mail: „Nachname, Vorname“ oder das letzte Wort als Nachname, wie beim Übernehmen am Server */
function fromMail(book: number, address: string, name: string): Contact {
  const n = name.trim().replace(/^["']+|["']+$/g, '').trim()
  let given = '', family = ''
  if (n && !n.includes('@')) {
    const comma = n.indexOf(','), space = n.lastIndexOf(' ')
    if (comma > 0) { family = n.slice(0, comma).trim(); given = n.slice(comma + 1).trim() }
    else if (space > 0) { given = n.slice(0, space).trim(); family = n.slice(space + 1) }
    else given = n
  }
  return { ...empty(book), given, family, emails: [{ type: 'work', value: address }] }
}

/** Kontakt im Dialog anlegen oder bearbeiten, ohne den Bereich zu wechseln (Kennung pimmenus). */
export default function ContactEditor({ contact, address, name, onClose }: {
  contact?: Contact; address?: string; name?: string; onClose: (saved?: Contact) => void
}) {
  const { fail, notify } = useApp()
  const [data, setData] = useState<{ initial: Contact; books: Collection[] } | null>(null)
  const dirty = useRef(false)
  const asking = useRef(false)
  const closed = useRef(onClose)
  closed.current = onClose
  useEffect(() => {
    let alive = true
    Promise.all([
      api.get<Collection[]>('/api/pim/collections/addressbooks'),
      // Frisch laden: mit Foto und aktuellem Stand
      contact ? api.get<Contact>(`/api/pim/contacts/${contact.book}/${encodeURIComponent(contact.uri)}`) : null,
    ]).then(([books, full]) => {
      if (!alive) return
      const own = books.filter(b => b.canWrite !== false)
      if (!full && !own.length) { notify(t('Kein Adressbuch vorhanden'), undefined, 'warning'); closed.current(); return }
      setData({ books, initial: full ?? fromMail(own[0].id, address ?? '', name ?? '') })
    }).catch(e => { if (alive) { fail(e); closed.current() } })
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = async () => {
    if (asking.current) return
    asking.current = true
    try { if (!dirty.current || await askConfirm('', t('Änderungen verwerfen?'), t('Verwerfen'))) onClose() } finally { asking.current = false }
  }
  const save = async (c: Contact) => {
    try {
      const r = await api.post<{ id: string }>('/api/pim/contacts', {
        ...c, emails: c.emails.filter(e => e.value.trim()), phones: c.phones.filter(p => p.value.trim()), moveTo: c.moveTo,
      })
      const [b, ...u] = r.id.split('/')
      window.dispatchEvent(new Event('dmoffice:pim-remote'))
      notify(t('Gespeichert'))
      onClose({ ...c, id: r.id, book: Number(b), uri: u.join('/') })
    } catch (e) { fail(e) }
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) void cancel() }}>
      <DialogSurface aria-label={contact ? t('Kontakt bearbeiten') : t('Neuer Kontakt')} style={{ maxWidth: 720, width: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }}>
        {data ? <ContactForm initial={data.initial} books={data.books} keys onSave={save} onCancel={() => void cancel()} dirtyRef={dirty} /> : <Spinner style={{ padding: 40 }} />}
      </DialogSurface>
    </Dialog>
  )
}
