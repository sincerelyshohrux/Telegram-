import { useEffect, useState } from 'react'
import { usersApi } from '../api'
import { errorMessage } from '../api/client'
import type { User } from '../types'
import { formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import { CheckIcon, CloseIcon, SearchIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

interface Props {
  selected: User[]
  onChange: (users: User[]) => void
  excludeIds?: number[]
}

/** Search users by username, name or phone and pick several of them (used for groups). */
export default function UserPicker({ selected, onChange, excludeIds = [] }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<User[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const q = query.trim().replace(/^@/, '')
    if (!q) {
      setResults([])
      return
    }
    let cancelled = false
    setLoading(true)
    const t = setTimeout(() => {
      usersApi
        .search(q)
        .then((r) => !cancelled && (setResults(r), setError('')))
        .catch((e) => !cancelled && setError(errorMessage(e, 'Search failed')))
        .finally(() => !cancelled && setLoading(false))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query])

  const isSelected = (u: User) => selected.some((s) => s.id === u.id)
  const toggle = (u: User) => onChange(isSelected(u) ? selected.filter((s) => s.id !== u.id) : [...selected, u])
  const visible = results.filter((u) => !excludeIds.includes(u.id))

  return (
    <div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pt-3">
          {selected.map((u) => (
            <button key={u.id} onClick={() => toggle(u)}
              className="flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-1 pr-2 text-sm text-brand-700 hover:bg-brand-100 dark:bg-night-600 dark:text-slate-100">
              <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={22} />
              {u.display_name}
              <CloseIcon width={14} height={14} />
            </button>
          ))}
        </div>
      )}
      <div className="relative px-4 pt-3">
        <SearchIcon width={18} height={18} className="pointer-events-none absolute left-7 top-[1.45rem] text-slate-400" />
        <input className="input pl-10" placeholder={tr("Search by username, name or phone")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="min-h-[120px] px-2 py-2">
        {loading && <div className="flex justify-center py-4"><Spinner className="h-5 w-5 text-brand-500" /></div>}
        {error && <p className="px-3 text-sm text-red-500">{error}</p>}
        {!loading && query.trim() && visible.length === 0 && !error && (
          <p className="px-3 py-3 text-sm text-slate-500">{tr("No users found")}</p>
        )}
        {!query.trim() && <p className="px-3 py-3 text-sm text-slate-500 dark:text-slate-400">{tr("Type a username, name or phone number to find people")}</p>}
        {!loading &&
          visible.map((u) => (
            <button key={u.id} onClick={() => toggle(u)}
              className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
              <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={40} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{u.display_name}</p>
                <p className="truncate text-sm text-slate-500 dark:text-slate-400">{u.username ? `@${u.username}` : u.is_online ? 'online' : formatLastSeen(u.last_seen_at)}</p>
              </div>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${
                isSelected(u) ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-300 dark:border-night-600'}`}>
                {isSelected(u) && <CheckIcon width={14} height={14} />}
              </span>
            </button>
          ))}
      </div>
    </div>
  )
}
