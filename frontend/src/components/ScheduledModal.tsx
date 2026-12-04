import { useEffect, useState } from 'react'
import { scheduledApi } from '../api'
import { errorMessage } from '../api/client'
import type { ScheduledMessage } from '../types'
import { BellOffIcon, SendIcon, TrashIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'
import { tr } from '../i18n'

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** "Scheduled Messages" list for one chat: send now or delete. */
export default function ScheduledModal({ chatId, onClose }: { chatId: number; onClose: () => void }) {
  const [items, setItems] = useState<ScheduledMessage[] | null>(null)
  const [error, setError] = useState('')

  const load = () => scheduledApi.list(chatId).then(setItems).catch((e) => setError(errorMessage(e)))
  useEffect(() => {
    void load()
    const onChange = (e: Event) => (e as CustomEvent<number>).detail === chatId && void load()
    window.addEventListener('chatgram:scheduled', onChange)
    return () => window.removeEventListener('chatgram:scheduled', onChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      await load()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Modal title={tr("Scheduled Messages")} onClose={onClose}>
      <div className="max-h-[60vh] overflow-y-auto p-3">
        {items === null && <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>}
        {items?.length === 0 && <p className="py-6 text-center text-sm text-slate-500">{tr("No scheduled messages")}</p>}
        {items?.map((m) => (
          <div key={m.id} className="mb-2 rounded-xl bg-slate-100 p-3 dark:bg-night-900">
            <p className="flex items-center gap-1 text-xs font-medium text-brand-500">
              {tr("Will be sent")} {when(m.send_at)} {m.silent && <BellOffIcon width={12} height={12} />}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words">{m.text}</p>
            <div className="mt-2 flex justify-end gap-1">
              <button className="btn-ghost h-8 px-3 text-sm" onClick={() => void act(() => scheduledApi.sendNow(m.id))}>
                <SendIcon width={15} height={15} /> {tr("Send now")}
              </button>
              <button className="btn-ghost h-8 px-3 text-sm text-red-500" onClick={() => void act(() => scheduledApi.remove(m.id))}>
                <TrashIcon width={15} height={15} /> {tr("Delete")}
              </button>
            </div>
          </div>
        ))}
        {error && <p className="text-sm text-red-500">{error}</p>}
      </div>
    </Modal>
  )
}

/** Date/time picker for "Schedule message". */
export function ScheduleTimeModal({ onPick, onClose }: { onPick: (date: Date) => void; onClose: () => void }) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  const [value, setValue] = useState(() => toLocal(new Date(Date.now() + 3600_000)))
  const quick = [
    { label: 'In 1 hour', ms: 3600_000 },
    { label: 'In 3 hours', ms: 3 * 3600_000 },
    { label: 'Tomorrow 9:00', at: () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d } },
  ]
  const date = new Date(value)
  const valid = !isNaN(date.getTime()) && date.getTime() > Date.now() + 15_000
  return (
    <Modal title={tr("Schedule Message")} onClose={onClose}>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap gap-2">
          {quick.map((q) => (
            <button key={q.label} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm hover:bg-slate-200 dark:bg-night-900 dark:hover:bg-night-600"
              onClick={() => onPick(q.at ? q.at() : new Date(Date.now() + q.ms!))}>
              {tr(q.label)}
            </button>
          ))}
        </div>
        <input type="datetime-local" className="input" value={value} min={toLocal(new Date())} aria-label={tr("Send at")}
          onChange={(e) => setValue(e.target.value)} />
        <button className="btn-primary w-full justify-center" disabled={!valid} onClick={() => onPick(date)}>
          {valid ? `Send ${date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : tr("Pick a future time")}
        </button>
      </div>
    </Modal>
  )
}
