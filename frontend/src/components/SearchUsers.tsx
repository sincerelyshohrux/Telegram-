import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, searchApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { Message, PublicChat, User } from '../types'
import { formatChatListTime, formatLastSeen, messagePreview } from '../utils/format'
import { useUiStore } from '../store/ui'
import Avatar from './Avatar'
import Spinner from './Spinner'
import { tr } from '../i18n'

interface Props {
  query: string
  onDone: () => void
}

/** Search results shown in the sidebar while the search box has text. */
export default function SearchUsers({ query, onDone }: Props) {
  const [results, setResults] = useState<User[]>([])
  const [channels, setChannels] = useState<PublicChat[]>([])
  const [found, setFound] = useState<Message[]>([])
  const [moreLoading, setMoreLoading] = useState(false)
  const [hasMore, setHasMore] = useState(false)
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
      setFound([])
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
      searchApi
        .messages(q)
        .then((r) => { if (!cancelled) { setFound(r); setHasMore(r.length === 30) } })
        .catch(() => !cancelled && setFound([]))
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
          <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">{tr("Your chats")}</p>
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
          <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">{tr("Channels")}</p>
          {publicOnly.map((c) => (
            <button key={c.id} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
              onClick={() => { onDone(); navigate(c.joined ? `/c/${c.id}` : `/join/${c.username}`) }}>
              <Avatar id={c.id} name={c.title} url={c.avatar_url} size={44} />
              <div className="min-w-0">
                <p className="truncate font-medium">{c.title}</p>
                <p className="truncate text-sm text-slate-500 dark:text-slate-400">@{c.username} · {c.members_count} {tr("subscribers")}</p>
              </div>
            </button>
          ))}
        </>
      )}
      <p className="px-3 pb-1 pt-2 text-sm font-medium text-slate-500 dark:text-slate-400">{tr("People")}</p>
      {loading && (
        <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>
      )}
      {error && <p className="px-3 py-2 text-sm text-red-500">{error}</p>}
      {!loading && !error && results.length === 0 && found.length === 0 && (
        <p className="px-3 py-4 text-sm text-slate-500 dark:text-slate-400">{tr("No users found")}</p>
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
      {found.length > 0 && (
        <>
          <p className="px-3 pb-1 pt-3 text-sm font-medium text-slate-500 dark:text-slate-400" data-testid="message-results">{tr("Messages")}</p>
          {found.map((m) => {
            const chat = chats.find((c) => c.id === m.chat_id)
            return (
              <button key={m.id} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
                onClick={() => {
                  onDone()
                  useUiStore.getState().setJumpTarget({ chatId: m.chat_id, messageId: m.id })
                  navigate(`/c/${m.chat_id}`)
                }}>
                <Avatar id={m.chat_id} name={chat?.title ?? '?'} url={chat?.avatar_url ?? null} size={44} group={chat?.type === 'group'} saved={chat?.is_saved} />
                <div className="min-w-0 flex-1">
                  <p className="flex justify-between gap-2">
                    <span className="truncate font-medium">{chat?.title ?? tr("Chat")}</span>
                    <span className="shrink-0 text-xs text-slate-400">{formatChatListTime(m.created_at)}</span>
                  </p>
                  <p className="truncate text-sm text-slate-500 dark:text-slate-400">
                    {chat?.type === 'group' && m.sender ? `${m.sender.display_name}: ` : ''}
                    <Highlight text={messagePreview(m)} term={query.trim()} />
                  </p>
                </div>
              </button>
            )
          })}
          {hasMore && (
            <button className="w-full py-2 text-sm font-medium text-brand-500" disabled={moreLoading}
              onClick={async () => {
                setMoreLoading(true)
                const more = await searchApi.messages(query.trim(), found[found.length - 1].id).catch(() => [])
                setFound([...found, ...more])
                setHasMore(more.length === 30)
                setMoreLoading(false)
              }}>
              {moreLoading ? tr("Loading…") : tr("Show more")}
            </button>
          )}
        </>
      )}
    </div>
  )
}

function Highlight({ text, term }: { text: string; term: string }) {
  const i = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1
  if (i < 0) return <>{text}</>
  const start = Math.max(0, i - 20)
  return (
    <>
      {start > 0 && '…'}{text.slice(start, i)}
      <mark className="rounded bg-brand-500/20 px-0.5 text-inherit">{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  )
}
