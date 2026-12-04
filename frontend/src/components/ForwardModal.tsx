import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, messagesApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import { useUiStore } from '../store/ui'
import type { Chat } from '../types'
import Avatar from './Avatar'
import { SearchIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'
import { tr } from '../i18n'

/** Pick a chat to forward messages to (Saved Messages first, like Telegram). */
export default function ForwardModal({ messageIds, onClose }: { messageIds: number[]; onClose: () => void }) {
  const chats = useChatsStore((s) => s.chats)
  const upsert = useChatsStore((s) => s.upsert)
  const pushToast = useUiStore((s) => s.pushToast)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<number | 'saved' | null>(null)
  const [error, setError] = useState('')

  const forwardTo = async (chat: Chat | 'saved') => {
    setBusy(chat === 'saved' ? 'saved' : chat.id)
    setError('')
    try {
      let target: Chat
      if (chat === 'saved') {
        target = await chatsApi.openSaved()
        upsert(target)
      } else {
        target = chat
      }
      await messagesApi.forward(messageIds, target.id)
      onClose()
      pushToast('Forwarded', `Message forwarded to ${target.title}`, 3000)
      if (chat !== 'saved') navigate(`/c/${target.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not forward'))
      setBusy(null)
    }
  }

  const q = query.trim().toLowerCase()
  const list = chats.filter((c) => !c.is_saved && c.type !== 'secret' && (!q || c.title.toLowerCase().includes(q)))
  const showSaved = !q || 'saved messages'.includes(q)

  return (
    <Modal title={tr("Forward to…")} onClose={onClose}>
      <div className="relative px-4 pt-3">
        <SearchIcon width={18} height={18} className="pointer-events-none absolute left-7 top-[1.45rem] text-slate-400" />
        <input className="input pl-10" placeholder={tr("Search")} value={query} autoFocus onChange={(e) => setQuery(e.target.value)} />
      </div>
      {error && <p className="px-4 pt-2 text-sm text-red-500">{error}</p>}
      <div className="max-h-[60vh] overflow-y-auto px-2 py-2">
        {showSaved && (
          <button onClick={() => forwardTo('saved')} disabled={busy !== null}
            className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
            <Avatar id={0} name="Saved" saved size={44} />
            <span className="flex-1 font-medium">{tr("Saved Messages")}</span>
            {busy === 'saved' && <Spinner className="h-4 w-4 text-brand-500" />}
          </button>
        )}
        {list.map((c) => (
          <button key={c.id} onClick={() => forwardTo(c)} disabled={busy !== null}
            className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
            <Avatar id={c.id} name={c.title} url={c.avatar_url} size={44} group={c.type === 'group'} />
            <span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>
            {busy === c.id && <Spinner className="h-4 w-4 text-brand-500" />}
          </button>
        ))}
        {!showSaved && list.length === 0 && <p className="px-3 py-4 text-sm text-slate-500">{tr("No chats found")}</p>}
      </div>
    </Modal>
  )
}
