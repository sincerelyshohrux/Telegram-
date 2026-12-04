import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ChatActionsMenu from './ChatActionsMenu'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import type { Chat } from '../types'
import ChatItem from './ChatItem'
import Spinner from './Spinner'
import { tr } from '../i18n'

export default function ChatList({ chats, activeChatId, inFolder, archive = false, header }: {
  chats: Chat[]
  activeChatId: number | null
  inFolder: boolean
  archive?: boolean
  header?: React.ReactNode
}) {
  const loaded = useChatsStore((s) => s.loaded)
  const myId = useAuthStore((s) => s.user?.id ?? 0)
  const navigate = useNavigate()
  const [menu, setMenu] = useState<{ chat: Chat; x: number; y: number } | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  if (!loaded) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6 text-brand-500" />
      </div>
    )
  }
  if (chats.length === 0) {
    return (
      <>{header}<div className="px-6 py-12 text-center text-slate-500 dark:text-slate-400">
        <p className="font-medium">{archive ? tr("Archive is empty") : inFolder ? tr("No chats in this folder") : tr("No chats yet")}</p>
        <p className="mt-1 text-sm">
          {archive
            ? tr("Right-click a chat and choose Archive to move it here.")
            : inFolder
            ? tr("Chats that match this folder will appear here.")
            : tr("Search by username, name or phone number above to start a conversation.")}
        </p>
      </div></>
    )
  }
  return (
    <div className="space-y-0.5 px-2 pb-2">
      {header}
      {chats.map((c) => (
        <div key={c.id} onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ chat: c, x: e.clientX, y: e.clientY })
        }}>
          <ChatItem chat={c} myId={myId} active={c.id === activeChatId} onClick={() => navigate(`/c/${c.id}`)} />
        </div>
      ))}
      {menu && (
        <div className="fixed z-50 w-48 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
          style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 60) }}
          onClick={(e) => e.stopPropagation()}>
          <ChatActionsMenu chat={menu.chat} onClose={() => setMenu(null)} />
        </div>
      )}
    </div>
  )
}
