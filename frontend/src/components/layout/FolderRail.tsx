import { useChatsStore } from '../../store/chats'
import { chatInFolder, useFoldersStore } from '../../store/folders'
import { useUiStore } from '../../store/ui'
import { ChatsIcon, FolderFilledIcon, SlidersIcon } from '../Icons'
import { tr } from '../../i18n'

function Badge({ count }: { count: number }) {
  if (!count) return null
  return (
    <span className="absolute -right-2 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-white bg-brand-500 px-1 text-[11px] font-semibold text-white dark:border-night-800">
      {count > 99 ? '99+' : count}
    </span>
  )
}

/** Vertical folder tabs on the far left (Telegram Desktop "tabs on the left"). */
export default function FolderRail() {
  const chats = useChatsStore((s) => s.chats)
  const folders = useFoldersStore((s) => s.folders)
  const { activeFolder, setActiveFolder, setLeftTab, openSettings } = useUiStore()

  const items = [
    { id: null as number | null, name: tr('All Chats'), icon: <ChatsIcon width={30} height={30} />, unread: chats.filter((c) => c.unread_count > 0 && !c.archived).length },
    ...folders.map((f) => ({
      id: f.id as number | null,
      name: f.name,
      icon: f.emoji ? <span className="text-[26px] leading-[30px]">{f.emoji}</span> : <FolderFilledIcon width={30} height={30} />,
      unread: chats.filter((c) => c.unread_count > 0 && !c.archived && chatInFolder(c, f)).length,
    })),
  ]

  return (
    <nav className="panel hidden w-[76px] shrink-0 flex-col items-center rounded-2xl py-3 md:flex">
      <div className="scroll-thin flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto">
        {items.map((it) => {
          const active = activeFolder === it.id
          return (
            <button
              key={it.id ?? 'all'}
              onClick={() => {
                setActiveFolder(it.id)
                setLeftTab('chats')
              }}
              className={`flex w-[68px] flex-col items-center gap-1 rounded-xl px-1 py-2 transition ${
                active ? 'text-brand-500' : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-night-700'
              }`}
              title={it.name}
            >
              <span className="relative">
                {it.icon}
                <Badge count={it.unread} />
              </span>
              <span className={`w-full truncate text-center text-[11px] font-medium ${active ? '' : 'text-slate-700 dark:text-slate-200'}`}>
                {it.name}
              </span>
            </button>
          )
        })}
      </div>
      <button className="icon-btn mt-2" onClick={() => openSettings('folders')} aria-label={tr("Edit folders")} title={tr("Chat folders")}>
        <SlidersIcon width={24} height={24} />
      </button>
    </nav>
  )
}
