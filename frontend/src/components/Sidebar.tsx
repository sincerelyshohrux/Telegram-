import { useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../store/auth'
import { useUiStore } from '../store/ui'
import { prettyPhone } from '../utils/countries'
import Avatar from './Avatar'
import ChatList from './ChatList'
import CreateGroupModal from './CreateGroupModal'
import { CloseIcon, LogoutIcon, MenuIcon, MoonIcon, SearchIcon, SunIcon, UserIcon, UsersIcon } from './Icons'
import ProfileModal from './ProfileModal'
import SearchUsers from './SearchUsers'

export default function Sidebar({ activeChatId, loadError }: { activeChatId: number | null; loadError: string }) {
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const { theme, toggleTheme, connection } = useUiStore()
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [modal, setModal] = useState<'profile' | 'group' | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  if (!user) return null
  const searching = query.trim().length > 0

  return (
    <>
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="relative" ref={menuRef}>
          <button className="icon-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
            <MenuIcon />
          </button>
          {menuOpen && (
            <div className="absolute left-0 top-12 z-30 w-64 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700">
              <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 dark:border-night-600">
                <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={42} />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{user.display_name}</p>
                  <p className="truncate text-sm text-slate-500 dark:text-slate-400">{prettyPhone(user.phone)}</p>
                </div>
              </div>
              <button className="menu-item" onClick={() => { setModal('profile'); setMenuOpen(false) }}>
                <UserIcon width={20} height={20} className="text-slate-500" /> My Profile
              </button>
              <button className="menu-item" onClick={() => { setModal('group'); setMenuOpen(false) }}>
                <UsersIcon width={20} height={20} className="text-slate-500" /> New group
              </button>
              <button className="menu-item" onClick={toggleTheme}>
                {theme === 'dark' ? (
                  <SunIcon width={20} height={20} className="text-slate-500" />
                ) : (
                  <MoonIcon width={20} height={20} className="text-slate-500" />
                )}
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </button>
              <button className="menu-item text-red-500" onClick={() => void logout()}>
                <LogoutIcon width={20} height={20} /> Log out
              </button>
            </div>
          )}
        </div>
        <div className="relative flex-1">
          <SearchIcon width={18} height={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="w-full rounded-full bg-slate-100 py-2.5 pl-10 pr-9 text-[15px] outline-none ring-brand-500 transition focus:bg-white focus:ring-2 dark:bg-night-900 dark:focus:bg-night-900"
          />
          {searching && (
            <button className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              onClick={() => setQuery('')} aria-label="Clear search">
              <CloseIcon width={18} height={18} />
            </button>
          )}
        </div>
      </div>

      {connection !== 'online' && (
        <div className="mx-3 mb-1 rounded-lg bg-amber-50 px-3 py-1.5 text-center text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {connection === 'connecting' ? 'Connecting…' : 'Waiting for network…'}
        </div>
      )}
      {loadError && <p className="mx-3 mb-1 rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-600 dark:bg-red-500/10">{loadError}</p>}

      <div className="scroll-thin flex-1 overflow-y-auto">
        {searching ? <SearchUsers query={query} onDone={() => setQuery('')} /> : <ChatList activeChatId={activeChatId} />}
      </div>

      {modal === 'profile' && <ProfileModal userId={user.id} onClose={() => setModal(null)} />}
      {modal === 'group' && <CreateGroupModal onClose={() => setModal(null)} />}
    </>
  )
}
