import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { PublicChat, User } from '../types'
import { formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import Spinner from './Spinner'

interface Props {
  query: string
  onDone: () => void
}

/** Search results shown in the sidebar while the search box has text. */
export default function SearchUsers({ query, onDone }: Props) {
  const [results, setResults] = useState<User[]>([])
  const [channels, setChannels] = useState<PublicChat[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const upsert = useChatsStore((s) => s.upsert)
  const chats = useChatsStore((s) => s.chats)

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      setChannels([])
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    const t = setTimeout(() => {
      usersApi
        .search(q)
        .then((r) => !cancelled && setResults(r))
        .catch((e) => !cancelled && setError(errorMessage(e, 'Search failed')))
        .finally(() => !cancelled && setLoading(false))
      chatsApi
        .searchPublic(q)
        .then((r) => !cancelled && setChannels(r))
        .catch(() => !cancelled && setChannels([]))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query])

  const open = async (user: User) => {
    try {
      const chat = await chatsApi.openPrivate(user.id)
      upsert(chat)
      onDone()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not open chat'))
    }
  }

  const q = query.trim().toLowerCase()
  const matchingGroups = chats.filter((c) => (c.type === 'group' || c.type === 'channel') && c.title.toLowerCase().includes(q))
  const publicOnly = channels.filter((c) => !matchingGroups.some((g) => g.id === c.id))

  return (
    <div className="px-2 pb-2">
      {matchingGroups.length > 0 && (
        <>
          <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">Your chats</p>
          {matchingGroups.map((c) => (
            <button key={c.id} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
              onClick={() => { onDone(); navigate(`/c/${c.id}`) }}>
              <Avatar id={c.id} name={c.title} url={c.avatar_url} size={44} group={c.type === 'group'} />
              <div className="min-w-0">
                <p className="truncate font-medium">{c.title}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {c.members_count} {c.type === 'channel' ? 'subscribers' : 'members'}
                </p>
              </div>
            </button>
          ))}
        </>
      )}
      {publicOnly.length > 0 && (
        <>
          <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">Channels</p>
          {publicOnly.map((c) => (
            <button key={c.id} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
              onClick={() => { onDone(); navigate(c.joined ? `/c/${c.id}` : `/join/${c.username}`) }}>
              <Avatar id={c.id} name={c.title} url={c.avatar_url} size={44} />
              <div className="min-w-0">
                <p className="truncate font-medium">{c.title}</p>
                <p className="truncate text-sm text-slate-500 dark:text-slate-400">@{c.username} · {c.members_count} subscribers</p>
              </div>
            </button>
          ))}
        </>
      )}
      <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">People</p>
      {loading && (
        <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>
      )}
      {error && <p className="px-3 py-2 text-sm text-red-500">{error}</p>}
      {!loading && !error && results.length === 0 && (
        <p className="px-3 py-4 text-sm text-slate-500 dark:text-slate-400">No users found</p>
      )}
      {!loading &&
        results.map((u) => (
          <button key={u.id} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
            onClick={() => open(u)}>
            <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={44} online={u.is_online} />
            <div className="min-w-0">
              <p className="truncate font-medium">{u.display_name}</p>
              <p className={`truncate text-sm ${u.username ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
                {u.username ? `@${u.username}` : u.is_online ? 'online' : formatLastSeen(u.last_seen_at)}
              </p>
            </div>
          </button>
        ))}
    </div>
  )
}
