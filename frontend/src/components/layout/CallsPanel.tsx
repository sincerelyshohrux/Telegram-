import { useEffect, useState } from 'react'
import { callsApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useCallStore } from '../../store/call'
import type { CallHistoryItem } from '../../types'
import { formatChatListTime, formatDuration } from '../../utils/format'
import Avatar from '../Avatar'
import { CallInIcon, CallOutIcon, PhoneIcon, VideoIcon } from '../Icons'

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
  const list = (items ?? []).filter((c) => !missedOnly || missed(c))

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-center px-3">
        <h2 className="text-[17px] font-semibold">Calls</h2>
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
        {error && <p className="px-4 py-2 text-sm text-red-500">{error}</p>}
        {items && list.length === 0 && (
          <div className="flex flex-col items-center px-8 pt-16 text-center text-slate-500">
            <PhoneIcon width={44} height={44} className="mb-3 text-slate-300 dark:text-night-500" />
            <p className="font-medium">{missedOnly ? 'No missed calls' : 'No recent calls'}</p>
            <p className="mt-1 text-sm">Open a private chat and tap the phone or camera button to call.</p>
          </div>
        )}
        {list.map((c) => {
          const bad = missed(c) || (c.direction === 'outgoing' && c.status !== 'ended')
          return (
            <div key={c.id} data-testid="call-item"
              className="mx-2 flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-slate-100 dark:hover:bg-night-700">
              <Avatar id={c.peer?.id ?? 0} name={c.peer?.display_name ?? 'Deleted'} url={c.peer?.avatar_url ?? null} size={48} />
              <div className="min-w-0 flex-1">
                <p className={`truncate font-semibold ${missed(c) ? 'text-red-500' : ''}`}>{c.peer?.display_name ?? 'Deleted account'}</p>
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
                <button className="icon-btn h-10 w-10 text-brand-500" aria-label={c.is_video ? 'Video call back' : 'Call back'}
                  onClick={() => void start(c.chat_id!, c.peer!, c.is_video)}>
                  {c.is_video ? <VideoIcon width={22} height={22} /> : <PhoneIcon width={21} height={21} />}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
