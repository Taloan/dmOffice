// Ausgeblendete Blätter: Liste zum Einblenden, einzeln oder alle auf einmal.
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Text, makeStyles, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Eye20Regular, Search20Regular } from '@fluentui/react-icons'
import { useRef, useState } from 'react'
import { t } from '../i18n'
import type { Sheet } from './table.ts'

const useStyles = makeStyles({
  row: { display: 'flex', alignItems: 'center', gap: '12px', padding: '6px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, ':last-child': { borderBottom: 'none' } },
  name: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', '& > *': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
  list: { maxHeight: '50vh', overflowY: 'auto' },
})
export function HiddenSheets({ sheets, onShow, onClose }: { sheets: Sheet[]; onShow: (l: Sheet[]) => void; onClose: () => void }) {
  const s = useStyles(), close = useRef<HTMLButtonElement>(null), [find, setFind] = useState(''), shown = sheets.filter(x => x.name.toLowerCase().includes(find.trim().toLowerCase()))
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={dialogWidth(440)}><DialogBody>
      <DialogTitle>{t('Ausgeblendete Blätter')}</DialogTitle>
      <DialogContent>
        {sheets.length > 8 && <Input style={{ width: '100%', marginBottom: 8 }} contentBefore={<Search20Regular />} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find} onChange={(_, d) => setFind(d.value)} />}
        <div className={s.list}>{shown.map(x => <div key={x.id} className={s.row}>
          <div className={s.name}><Text title={x.name}>{x.name}</Text>{x.state === 'veryHidden' && <Text size={200} style={{ color: tokens.colorNeutralForeground2, whiteSpace: 'normal' }}>{t('Dieses Blatt ist so ausgeblendet, dass Excel es nicht in seiner Liste zeigt.')}</Text>}</div>
          <Button size="small" icon={<Eye20Regular />} aria-label={t('„{name}“ einblenden', { name: x.name })} onClick={() => { onShow([x]); close.current?.focus() }}>{t('table|Einblenden')}</Button>
        </div>)}</div>
      </DialogContent>
      <DialogActions>{sheets.length > 1 && <Button onClick={() => onShow(sheets)}>{t('Alle einblenden')}</Button>}<Button ref={close} appearance="primary" onClick={onClose}>{t('Schließen')}</Button></DialogActions>
    </DialogBody></DialogSurface>
  </Dialog>
}
