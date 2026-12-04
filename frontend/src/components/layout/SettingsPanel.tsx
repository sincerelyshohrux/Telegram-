import { useEffect, useState } from 'react'
import { sessionsApi } from '../../api'
import { useAuthStore } from '../../store/auth'
import { useUiStore, type SettingsPage } from '../../store/ui'
import { prettyPhone } from '../../utils/countries'
import Avatar from '../Avatar'
import { BellIcon, BookmarkIcon, BrushIcon, DatabaseIcon, FolderIcon, GearIcon, LaptopIcon, LockIcon, LogoutIcon, PersonCircleIcon, StickerIcon, TranslateIcon } from '../Icons'
import { useNavigate } from 'react-router-dom'
import { botsApi, chatsApi } from '../../api'
import { useChatsStore } from '../../store/chats'
import { IconTile, Row } from '../settings/ui'
import { installApp, useCanInstall } from '../../utils/install'
import { currentLanguage, LANGUAGES, tr } from '../../i18n'

/** Left-panel Settings list; pages open on the right. */
export default function SettingsPanel() {
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const { settingsPage, openSettings } = useUiStore()
  const [sessions, setSessions] = useState<number | null>(null)
  const navigate = useNavigate()
  const canInstall = useCanInstall()
  const openSaved = async () => {
    const chat = await chatsApi.openSaved()
    useChatsStore.getState().upsert(chat)
    useUiStore.getState().setLeftTab('chats')
    navigate(`/c/${chat.id}`)
  }

  const openBotFather = async () => {
    const bf = await botsApi.botFather()
    const chat = await chatsApi.openPrivate(bf.id)
    useChatsStore.getState().upsert(chat)
    useUiStore.getState().setLeftTab('chats')
    navigate(`/c/${chat.id}`)
  }

  useEffect(() => {
    sessionsApi.list().then((s) => setSessions(s.length)).catch(() => setSessions(null))
  }, [settingsPage])

  if (!user) return null
  const is = (p: SettingsPage) => settingsPage === p || (p === 'folders' && settingsPage?.startsWith('folder-'))

  const item = (page: SettingsPage, label: string, tile: string, icon: React.ReactNode, value?: React.ReactNode) => (
    <Row
      icon={<IconTile bg={tile}>{icon}</IconTile>}
      label={label}
      value={value}
      onClick={() => openSettings(page)}
      active={is(page)}
    />
  )

  return (
    <>
      <header className="relative flex h-14 shrink-0 items-center justify-center px-3">
        <h2 className="text-[17px] font-semibold">{tr("Settings")}</h2>
        <button className="absolute right-4 text-[15px] font-medium text-brand-500 hover:underline" onClick={() => openSettings('profile-edit')}>
          {tr("Edit")}
        </button>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-3 pb-24">
        <button
          onClick={() => openSettings('profile')}
          className="flex w-full items-center gap-4 rounded-2xl px-3 py-3 text-left hover:bg-slate-100 dark:hover:bg-night-700"
        >
          <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={64} />
          <div className="min-w-0">
            <p className="truncate text-[17px] font-semibold">{user.display_name}</p>
            <p className="truncate text-sm text-slate-500 dark:text-slate-400">{prettyPhone(user.phone)}</p>
            {user.username && <p className="truncate text-sm text-slate-500 dark:text-slate-400">@{user.username}</p>}
          </div>
        </button>

        <div className="card mt-3 !bg-transparent [&>*]:rounded-xl">
          {item('profile', 'My Profile', 'bg-rose-500', <PersonCircleIcon width={20} height={20} />)}
          <Row icon={<IconTile bg="bg-brand-500"><BookmarkIcon width={18} height={18} /></IconTile>} label={tr("Saved Messages")} onClick={() => void openSaved()} />
        </div>
        <div className="card mt-3 !bg-transparent [&>*]:rounded-xl">
          {item('general', 'General', 'bg-slate-500', <GearIcon width={18} height={18} />)}
          {item('notifications', 'Notifications and Sounds', 'bg-red-500', <BellIcon width={18} height={18} />)}
          {item('privacy', 'Privacy and Security', 'bg-blue-500', <LockIcon width={18} height={18} />)}
          {item('sessions', 'Active Sessions', 'bg-orange-500', <LaptopIcon width={18} height={18} />, sessions ?? undefined)}
          {item('storage', 'Data and Storage', 'bg-emerald-500', <DatabaseIcon width={18} height={18} />)}
          {item('appearance', 'Appearance', 'bg-sky-500', <BrushIcon width={18} height={18} />)}
          {item('stickers', 'Stickers and Emoji', 'bg-amber-500', <StickerIcon width={18} height={18} />)}
          {item('folders', 'Chat Folders', 'bg-violet-500', <FolderIcon width={18} height={18} />)}
          {item('language', 'Language', 'bg-teal-500', <TranslateIcon width={18} height={18} />,
            LANGUAGES.find((l) => l.code === currentLanguage())?.name)}
        </div>
        <div className="card mt-3 !bg-transparent [&>*]:rounded-xl">
          <Row icon={<IconTile bg="bg-cyan-500"><span className="text-base" aria-hidden>🤖</span></IconTile>} label={tr("My Bots")}
            onClick={() => void openBotFather()} />
          {canInstall && (
            <Row icon={<IconTile bg="bg-emerald-500"><span className="text-base" aria-hidden>⬇️</span></IconTile>} label={tr("Install Chatgram App")}
              onClick={() => void installApp()} />
          )}
        </div>
        <div className="card mt-3 !bg-transparent [&>*]:rounded-xl">
          <Row
            icon={<IconTile bg="bg-red-500"><LogoutIcon width={18} height={18} /></IconTile>}
            label={tr("Log Out")}
            danger
            chevron={false}
            onClick={() => {
              if (window.confirm('Are you sure you want to log out?')) void logout()
            }}
          />
        </div>
        <p className="px-4 pt-4 text-xs text-slate-400">{tr("Chatgram 1.1")}</p>
      </div>
    </>
  )
}
