import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useAuthStore } from '../../store/auth'
import { useChatsStore } from '../../store/chats'
import { contactName, useContactsStore } from '../../store/contacts'
import { useUiStore } from '../../store/ui'
import type { Contact, User } from '../../types'
import { formatLastSeen } from '../../utils/format'
import Avatar from '../Avatar'
import ContactModal from '../ContactModal'
import { CloseIcon, EditIcon, PersonAddIcon, SearchIcon } from '../Icons'
import SearchUsers from '../SearchUsers'
import { tr } from '../../i18n'

/** Telegram's Contacts tab: your saved contacts, then other people you chat with. */
export default function ContactsPanel() {
  const myId = useAuthStore((s) => s.user?.id)
  const chats = useChatsStore((s) => s.chats)
  const presence = useChatsStore((s) => s.presence)
  const saved = useContactsStore((s) => s.contacts)
  const setLeftTab = useUiStore((s) => s.setLeftTab)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [modal, setModal] = useState<{ user?: User; contact?: Contact } | null>(null)

  const online = (u: User) => presence[u.id]?.is_online ?? u.is_online

  const sortedSaved = useMemo(
    () => [...saved].sort((a, b) => Number(online(b.user)) - Number(online(a.user)) || contactName(a).localeCompare(contactName(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [saved, presence],
  )

  const others = useMemo(() => {
    const savedIds = new Set(saved.map((c) => c.user.id))
    const map = new Map<number, User>()
    for (const c of chats)
      if (c.type !== 'channel')
        for (const m of c.members) if (m.user.id !== myId && !savedIds.has(m.user.id)) map.set(m.user.id, m.user)
    return [...map.values()].sort(
      (a, b) => Number(online(b)) - Number(online(a)) || a.display_name.localeCompare(b.display_name),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, myId, presence, saved])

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

  const row = (u: User, name: string, note: string | null, action: React.ReactNode) => {
    const isOnline = online(u)
    return (
      <div key={u.id} className="group flex items-center rounded-xl hover:bg-slate-100 dark:hover:bg-night-700">
        <button onClick={() => void open(u)} className="flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2 text-left">
          <Avatar id={u.id} name={name} url={u.avatar_url} size={46} online={isOnline} />
          <div className="min-w-0">
            <p className="truncate font-medium">{name}</p>
            <p className={`truncate text-sm ${isOnline ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
              {note || (isOnline ? 'online' : formatLastSeen(presence[u.id]?.last_seen_at ?? u.last_seen_at))}
            </p>
          </div>
        </button>
        {action}
      </div>
    )
  }

  return (
    <>
      <header className="relative flex h-14 shrink-0 items-center justify-center px-3">
        <h2 className="text-[17px] font-semibold">{tr("Contacts")}</h2>
        <button className="icon-btn absolute right-2 text-brand-500" aria-label={tr("Add contact")} onClick={() => setModal({})}>
          <PersonAddIcon width={22} height={22} />
        </button>
      </header>
      <div className="relative px-3 pb-2">
        <SearchIcon width={18} height={18} className="pointer-events-none absolute left-6 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search by name, username or phone")}
          className="w-full rounded-full bg-slate-100 py-2.5 pl-10 pr-9 text-[15px] outline-none ring-brand-500 focus:ring-2 dark:bg-night-900" />
        {query && (
          <button className="absolute right-5 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400" onClick={() => setQuery('')} aria-label={tr("Clear")}>
            <CloseIcon width={18} height={18} />
          </button>
        )}
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto pb-24">
        {query.trim() ? (
          <SearchUsers query={query} onDone={() => { setQuery(''); setLeftTab('chats') }} />
        ) : (
          <div className="px-2">
            {error && <p className="px-3 text-sm text-red-500">{error}</p>}
            <button className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-brand-500 hover:bg-slate-100 dark:hover:bg-night-700"
              onClick={() => setModal({})}>
              <span className="flex h-[46px] w-[46px] items-center justify-center"><PersonAddIcon width={24} height={24} /></span>
              <span className="font-medium">{tr("Add Contact")}</span>
            </button>
            {sortedSaved.length > 0 && <p className="section-title !pt-2">{sortedSaved.length} {tr("contacts")}</p>}
            {sortedSaved.map((c) =>
              row(c.user, contactName(c), c.note || null,
                <button className="icon-btn mr-1 h-9 w-9 opacity-0 transition group-hover:opacity-100 max-sm:opacity-60" aria-label={`Edit ${contactName(c)}`}
                  onClick={() => setModal({ contact: c })}>
                  <EditIcon width={17} height={17} />
                </button>),
            )}
            {others.length > 0 && <p className="section-title !pt-3">{tr("People you chat with")}</p>}
            {others.map((u) =>
              row(u, u.display_name, null,
                <button className="icon-btn mr-1 h-9 w-9 text-brand-500 opacity-0 transition group-hover:opacity-100 max-sm:opacity-60" aria-label={`Add ${u.display_name} to contacts`}
                  onClick={() => setModal({ user: u })}>
                  <PersonAddIcon width={18} height={18} />
                </button>),
            )}
            {sortedSaved.length === 0 && others.length === 0 && (
              <p className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {tr("Add a contact by phone number, or search above to find someone.")}
              </p>
            )}
          </div>
        )}
      </div>
      {modal && <ContactModal user={modal.user} contact={modal.contact} onClose={() => setModal(null)} />}
    </>
  )
}
