import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useAuthStore } from '../../store/auth'
import { useChatsStore } from '../../store/chats'
import { useUiStore } from '../../store/ui'
import type { User } from '../../types'
import { formatLastSeen } from '../../utils/format'
import Avatar from '../Avatar'
import { CloseIcon, SearchIcon } from '../Icons'
import SearchUsers from '../SearchUsers'

/** People you share a chat with, online first (Telegram's Contacts tab). */
export default function ContactsPanel() {
  const myId = useAuthStore((s) => s.user?.id)
  const chats = useChatsStore((s) => s.chats)
  const presence = useChatsStore((s) => s.presence)
  const setLeftTab = useUiStore((s) => s.setLeftTab)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')

  const contacts = useMemo(() => {
    const map = new Map<number, User>()
    for (const c of chats) for (const m of c.members) if (m.user.id !== myId) map.set(m.user.id, m.user)
    const online = (u: User) => presence[u.id]?.is_online ?? u.is_online
    return [...map.values()].sort(
      (a, b) => Number(online(b)) - Number(online(a)) || a.display_name.localeCompare(b.display_name),
    )
  }, [chats, myId, presence])

  const open = async (u: User) => {
    try {
      const chat = await chatsApi.openPrivate(u.id)
      useChatsStore.getState().upsert(chat)
      setLeftTab('chats')
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not open chat'))
    }
  }

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-center px-3">
        <h2 className="text-[17px] font-semibold">Contacts</h2>
      </header>
      <div className="relative px-3 pb-2">
        <SearchIcon width={18} height={18} className="pointer-events-none absolute left-6 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, username or phone"
          className="w-full rounded-full bg-slate-100 py-2.5 pl-10 pr-9 text-[15px] outline-none ring-brand-500 focus:ring-2 dark:bg-night-900" />
        {query && (
          <button className="absolute right-5 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400" onClick={() => setQuery('')} aria-label="Clear">
            <CloseIcon width={18} height={18} />
          </button>
        )}
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto pb-24">
        {query.trim() ? (
          <SearchUsers query={query} onDone={() => { setQuery(''); setLeftTab('chats') }} />
        ) : contacts.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            People you chat with appear here. Search above to find someone.
          </p>
        ) : (
          <div className="px-2">
            <p className="section-title !pt-2">{contacts.length} contacts</p>
            {error && <p className="px-3 text-sm text-red-500">{error}</p>}
            {contacts.map((u) => {
              const p = presence[u.id]
              const online = p?.is_online ?? u.is_online
              return (
                <button key={u.id} onClick={() => open(u)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
                  <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={46} online={online} />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{u.display_name}</p>
                    <p className={`truncate text-sm ${online ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
                      {online ? 'online' : formatLastSeen(p?.last_seen_at ?? u.last_seen_at)}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}
