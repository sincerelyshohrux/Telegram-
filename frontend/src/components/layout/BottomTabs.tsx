import { useAuthStore } from '../../store/auth'
import { useChatsStore } from '../../store/chats'
import { useUiStore, type LeftTab } from '../../store/ui'
import Avatar from '../Avatar'
import { ChatsIcon, PersonCircleIcon, PhoneIcon } from '../Icons'
import { tr } from '../../i18n'

/** Floating tab bar at the bottom of the left panel: Contacts · Calls · Chats · Settings */
export default function BottomTabs() {
  const user = useAuthStore((s) => s.user)
  const unread = useChatsStore((s) => s.chats.filter((c) => c.unread_count > 0 && !c.archived).length)
  const { leftTab, setLeftTab } = useUiStore()
  if (!user) return null

  const tab = (id: LeftTab, label: string, content: React.ReactNode) => (
    <button
      onClick={() => setLeftTab(id)}
      aria-label={label}
      title={tr(label)}
      className={`relative flex h-12 flex-1 items-center justify-center rounded-full transition ${
        leftTab === id ? 'bg-slate-200/80 text-brand-500 dark:bg-night-600' : 'text-slate-500 hover:text-slate-700 dark:text-slate-300 dark:hover:text-white'
      }`}
    >
      {content}
    </button>
  )

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
      <div className="pointer-events-auto flex w-full max-w-[340px] items-center gap-1 rounded-full border border-slate-200 bg-white/90 p-1 shadow-lg backdrop-blur dark:border-night-600 dark:bg-night-700/90">
        {tab('contacts', 'Contacts', <PersonCircleIcon width={28} height={28} />)}
        {tab('calls', 'Calls', <PhoneIcon width={25} height={25} />)}
        {tab(
          'chats',
          'Chats',
          <span className="relative">
            <ChatsIcon width={28} height={28} />
            {unread > 0 && (
              <span className="absolute -right-3 -top-2 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-semibold text-white">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </span>,
        )}
        {tab(
          'settings',
          'Settings',
          <span className={`rounded-full ${leftTab === 'settings' ? 'ring-2 ring-brand-500' : ''}`}>
            <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={30} />
          </span>,
        )}
      </div>
    </div>
  )
}
