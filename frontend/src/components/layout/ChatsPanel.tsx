import { useEffect, useRef, useState } from 'react'
import { useChatsStore } from '../../store/chats'
import { chatInFolder, filterChats, useFoldersStore } from '../../store/folders'
import { useUiStore } from '../../store/ui'
import ChatList from '../ChatList'
import CreateGroupModal from '../CreateGroupModal'
import CreateChannelModal from '../CreateChannelModal'
import { ArchiveIcon, BackIcon, BookmarkIcon, ChatBubbleIcon, CloseIcon, ComposeIcon, MegaphoneIcon, SearchIcon, UsersIcon } from '../Icons'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../../api'
import SearchUsers from '../SearchUsers'
import StoriesBar from '../stories/StoriesBar'
import { tr } from '../../i18n'

export default function ChatsPanel({ activeChatId, loadError }: { activeChatId: number | null; loadError: string }) {
  const connection = useUiStore((s) => s.connection)
  const activeFolder = useUiStore((s) => s.activeFolder)
  const setActiveFolder = useUiStore((s) => s.setActiveFolder)
  const setLeftTab = useUiStore((s) => s.setLeftTab)
  const chats = useChatsStore((s) => s.chats)
  const folders = useFoldersStore((s) => s.folders)
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [channelOpen, setChannelOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const openSaved = async () => {
    setMenuOpen(false)
    const chat = await chatsApi.openSaved()
    useChatsStore.getState().upsert(chat)
    navigate(`/c/${chat.id}`)
  }
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  // ⌘K / Ctrl+K focuses search, like Telegram Desktop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Folder was deleted elsewhere
  useEffect(() => {
    if (activeFolder !== null && activeFolder > 0 && !folders.some((f) => f.id === activeFolder)) setActiveFolder(null)
  }, [folders, activeFolder, setActiveFolder])

  const archiveOpen = useUiStore((s) => s.archiveOpen)
  const setArchiveOpen = useUiStore((s) => s.setArchiveOpen)
  const archived = chats.filter((c) => c.archived)
  const visible = archiveOpen ? archived : filterChats(chats.filter((c) => !c.archived), activeFolder, folders)
  const archiveRow = !archiveOpen && activeFolder === null && archived.length > 0 && (
    <button onClick={() => setArchiveOpen(true)} data-testid="archive-row"
      className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
      <span className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full bg-slate-400 text-white dark:bg-night-500">
        <ArchiveIcon width={24} height={24} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between">
          <span className="font-semibold">{tr("Archived Chats")}</span>
          {archived.some((c) => c.unread_count > 0) && (
            <span className="rounded-full bg-slate-400 px-1.5 text-xs font-semibold text-white">
              {archived.filter((c) => c.unread_count > 0).length}
            </span>
          )}
        </span>
        <span className="block truncate text-[15px] text-slate-500 dark:text-slate-400">{archived.map((c) => c.title).join(', ')}</span>
      </span>
    </button>
  )
  const searching = query.trim().length > 0
  const isMac = navigator.platform.toLowerCase().includes('mac')

  return (
    <>
      <header className="relative flex h-14 shrink-0 items-center justify-center px-3">
        {archiveOpen && (
          <button className="icon-btn absolute left-2 text-brand-500" aria-label={tr("Back to chats")} onClick={() => setArchiveOpen(false)}>
            <BackIcon width={22} height={22} />
          </button>
        )}
        <h2 className="text-[17px] font-semibold">
          {archiveOpen ? tr("Archive") : <>
          {connection === 'online' ? tr("Chats") : connection === 'connecting' ? tr("Connecting…") : tr("Waiting for network…")}
          </>}
        </h2>
        <div className="absolute right-2" ref={menuRef}>
          <button className="icon-btn text-brand-500 dark:text-brand-400" onClick={() => setMenuOpen((v) => !v)} aria-label={tr("New chat")}>
            <ComposeIcon width={22} height={22} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-11 z-30 w-52 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700">
              <button className="menu-item" onClick={() => { setMenuOpen(false); setGroupOpen(true) }}>
                <UsersIcon width={20} height={20} className="text-slate-500" /> {tr("New Group")}
              </button>
              <button className="menu-item" onClick={() => { setMenuOpen(false); setChannelOpen(true) }}>
                <MegaphoneIcon width={20} height={20} className="text-slate-500" /> {tr("New Channel")}
              </button>
              <button className="menu-item" onClick={() => { setMenuOpen(false); setLeftTab('contacts') }}>
                <ChatBubbleIcon width={20} height={20} className="text-slate-500" /> {tr("New Message")}
              </button>
              <button className="menu-item" onClick={() => void openSaved()}>
                <BookmarkIcon width={20} height={20} className="text-slate-500" /> {tr("Saved Messages")}
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="relative px-3 pb-2">
        <SearchIcon width={18} height={18} className="pointer-events-none absolute left-6 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400" />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          placeholder={`${tr('Search')} (${isMac ? '⌘' : 'Ctrl+'}K)`}
          className="w-full rounded-full bg-slate-100 py-2.5 pl-10 pr-9 text-[15px] outline-none ring-brand-500 transition focus:ring-2 dark:bg-night-900"
        />
        {searching && (
          <button className="absolute right-5 top-[calc(50%-4px)] -translate-y-1/2 text-slate-400 hover:text-slate-600"
            onClick={() => setQuery('')} aria-label={tr("Clear search")}>
            <CloseIcon width={18} height={18} />
          </button>
        )}
      </div>

      {/* Folder tabs on phones (the rail is hidden there) */}
      {!searching && folders.length > 0 && (
        <div className="scroll-thin flex gap-1 overflow-x-auto border-b border-slate-100 px-3 dark:border-night-700 md:hidden">
          {[{ id: null as number | null, name: 'All' }, ...folders].map((f) => {
            const active = activeFolder === f.id
            const unread = f.id === null
              ? chats.filter((c) => c.unread_count > 0).length
              : chats.filter((c) => c.unread_count > 0 && chatInFolder(c, folders.find((x) => x.id === f.id)!)).length
            return (
              <button key={f.id ?? 'all'} onClick={() => setActiveFolder(f.id)}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${
                  active ? 'border-brand-500 text-brand-500' : 'border-transparent text-slate-500'}`}>
                {f.name}
                {unread > 0 && <span className="rounded-full bg-slate-400 px-1.5 text-[11px] text-white dark:bg-night-500">{unread}</span>}
              </button>
            )
          })}
        </div>
      )}

      {!searching && !archiveOpen && <StoriesBar />}

      {loadError && <p className="mx-3 mb-1 rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-600 dark:bg-red-500/10">{loadError}</p>}

      <div className="scroll-thin flex-1 overflow-y-auto pb-20">
        {searching ? (
          <SearchUsers query={query} onDone={() => setQuery('')} />
        ) : (
          <ChatList chats={visible} activeChatId={activeChatId} inFolder={activeFolder !== null} archive={archiveOpen} header={archiveRow || undefined} />
        )}
      </div>

      {groupOpen && <CreateGroupModal onClose={() => setGroupOpen(false)} />}
      {channelOpen && <CreateChannelModal onClose={() => setChannelOpen(false)} />}
    </>
  )
}
