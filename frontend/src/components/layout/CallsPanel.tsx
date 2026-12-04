import { useEffect, useState } from 'react'
import { callsApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useCallStore } from '../../store/call'
import type { CallHistoryItem, User } from '../../types'
import { formatChatListTime, formatDuration } from '../../utils/format'
import Avatar from '../Avatar'
import { CallInIcon, CallOutIcon, PhoneIcon, PhonePlusIcon, VideoIcon } from '../Icons'
import Modal from '../Modal'
import { useChatsStore } from '../../store/chats'
import { tr } from '../../i18n'

function describe(c: CallHistoryItem): string {
  const kind = c.is_video ? 'video call' : 'call'
  if (c.status === 'missed') return c.direction === 'incoming' ? `Missed ${kind}` : `Cancelled ${kind}`
  if (c.status === 'declined') return c.direction === 'incoming' ? `Declined ${kind}` : `Declined ${kind}`
  if (c.status === 'busy') return c.direction === 'incoming' ? `Missed ${kind}` : 'Line busy'
  const dir = c.direction === 'incoming' ? 'Incoming' : 'Outgoing'
  return c.duration ? `${dir} ${kind} (${formatDuration(c.duration)})` : `${dir} ${kind}`
}

/** Telegram's Calls tab: recent calls with quick call-back. */
export default function CallsPanel() {
  const version = useCallStore((s) => s.historyVersion)
  const start = useCallStore((s) => s.start)
  const [items, setItems] = useState<CallHistoryItem[] | null>(null)
  const [missedOnly, setMissedOnly] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    // small delay after a call so the server has stored its final status
    const t = setTimeout(() => {
      callsApi
        .history()
        .then(setItems)
        .catch((e) => setError(errorMessage(e, 'Could not load calls')))
    }, version ? 400 : 0)
    return () => clearTimeout(t)
  }, [version])

  const missed = (c: CallHistoryItem) => c.direction === 'incoming' && c.status !== 'ended'
  const filtered = (items ?? []).filter((c) => !missedOnly || missed(c))
  // Consecutive calls with the same person and outcome collapse into one row: "Azizam (3)"
  const list: (CallHistoryItem & { count: number })[] = []
  for (const c of filtered) {
    const prev = list[list.length - 1]
    if (
      prev && prev.peer?.id === c.peer?.id && prev.direction === c.direction && missed(prev) === missed(c) &&
      prev.is_video === c.is_video && new Date(prev.started_at).toDateString() === new Date(c.started_at).toDateString()
    ) {
      prev.count += 1
    } else {
      list.push({ ...c, count: 1 })
    }
  }
  const [picker, setPicker] = useState(false)

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-center px-3">
        <h2 className="text-[17px] font-semibold">{tr("Calls")}</h2>
      </header>
      <div className="mx-3 mb-2 flex rounded-full bg-slate-100 p-1 text-sm font-medium dark:bg-night-900">
        {(['All', 'Missed'] as const).map((label) => {
          const active = (label === 'Missed') === missedOnly
          return (
            <button key={label} onClick={() => setMissedOnly(label === 'Missed')}
              className={`flex-1 rounded-full py-1.5 transition ${active ? 'bg-white text-brand-500 shadow-sm dark:bg-night-700' : 'text-slate-500'}`}>
              {label}
            </button>
          )
        })}
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto pb-24">
        <button className="mx-2 flex w-[calc(100%-1rem)] items-center gap-3 rounded-xl px-3 py-2.5 text-brand-500 hover:bg-slate-100 dark:hover:bg-night-700"
          onClick={() => setPicker(true)}>
          <PhonePlusIcon width={24} height={24} /> <span className="font-medium">{tr("Create New Call")}</span>
        </button>
        {list.length > 0 && <p className="section-title !pt-1">{tr("Recent Calls")}</p>}
        {error && <p className="px-4 py-2 text-sm text-red-500">{error}</p>}
        {items && list.length === 0 && (
          <div className="flex flex-col items-center px-8 pt-16 text-center text-slate-500">
            <PhoneIcon width={44} height={44} className="mb-3 text-slate-300 dark:text-night-500" />
            <p className="font-medium">{missedOnly ? tr("No missed calls") : tr("No recent calls")}</p>
            <p className="mt-1 text-sm">{tr("Open a private chat and tap the phone or camera button to call.")}</p>
          </div>
        )}
        {list.map((c) => {
          const bad = missed(c) || (c.direction === 'outgoing' && c.status !== 'ended')
          return (
            <div key={c.id} data-testid="call-item"
              className="mx-2 flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-slate-100 dark:hover:bg-night-700">
              <Avatar id={c.peer?.id ?? 0} name={c.peer?.display_name ?? 'Deleted'} url={c.peer?.avatar_url ?? null} size={48} />
              <div className="min-w-0 flex-1">
                <p className={`truncate font-semibold ${missed(c) ? 'text-red-500' : ''}`}>{c.peer?.display_name ?? tr("Deleted account")}{c.count > 1 && ` (${c.count})`}</p>
                <p className="flex items-center gap-1 truncate text-sm text-slate-500 dark:text-slate-400">
                  {c.direction === 'incoming' ? (
                    <CallInIcon width={14} height={14} className={bad ? 'text-red-500' : 'text-green-500'} />
                  ) : (
                    <CallOutIcon width={14} height={14} className={bad ? 'text-red-500' : 'text-green-500'} />
                  )}
                  {describe(c)} · {formatChatListTime(c.started_at)}
                </p>
              </div>
              {c.peer && c.chat_id && (
                <button className="icon-btn h-10 w-10 text-brand-500" aria-label={c.is_video ? tr("Video call back") : tr("Call back")}
                  onClick={() => void start(c.chat_id!, c.peer!, c.is_video)}>
                  {c.is_video ? <VideoIcon width={22} height={22} /> : <PhoneIcon width={21} height={21} />}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {picker && <NewCallPicker onClose={() => setPicker(false)} />}
    </>
  )
}

/** Pick someone you chat with and call them (voice or video). */
function NewCallPicker({ onClose }: { onClose: () => void }) {
  const chats = useChatsStore((s) => s.chats)
  const start = useCallStore((s) => s.start)
  const [q, setQ] = useState('')
  const people = chats
    .filter((c) => c.type === 'private' && !c.is_saved && c.peer)
    .filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.title.localeCompare(b.title))
  const call = (chatId: number, peer: User, video: boolean) => {
    onClose()
    void start(chatId, peer, video)
  }
  return (
    <Modal title={tr("New Call")} onClose={onClose}>
      <div className="p-3">
        <input autoFocus className="input" placeholder={tr("Search")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="max-h-[60vh] overflow-y-auto px-2 pb-3">
        {people.length === 0 && <p className="px-3 py-6 text-center text-sm text-slate-500">{tr("No one to call yet. Start a private chat first.")}</p>}
        {people.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-night-700">
            <Avatar id={c.peer!.id} name={c.title} url={c.avatar_url} size={42} />
            <p className="min-w-0 flex-1 truncate font-medium">{c.title}</p>
            <button className="icon-btn h-9 w-9 text-brand-500" aria-label={`Call ${c.title}`} onClick={() => call(c.id, { ...c.peer!, display_name: c.title }, false)}>
              <PhoneIcon width={20} height={20} />
            </button>
            <button className="icon-btn h-9 w-9 text-brand-500" aria-label={`Video call ${c.title}`} onClick={() => call(c.id, { ...c.peer!, display_name: c.title }, true)}>
              <VideoIcon width={21} height={21} />
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
