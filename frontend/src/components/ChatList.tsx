import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../api'
import { ArchiveIcon } from './Icons'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import type { Chat } from '../types'
import ChatItem from './ChatItem'
import Spinner from './Spinner'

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

  const toggleArchive = async (chat: Chat) => {
    setMenu(null)
    const updated = await chatsApi.archive(chat.id, !chat.archived)
    useChatsStore.getState().upsert(updated)
  }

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
        <p className="font-medium">{archive ? 'Archive is empty' : inFolder ? 'No chats in this folder' : 'No chats yet'}</p>
        <p className="mt-1 text-sm">
          {archive
            ? 'Right-click a chat and choose Archive to move it here.'
            : inFolder
            ? 'Chats that match this folder will appear here.'
            : 'Search by username, name or phone number above to start a conversation.'}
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
          <button className="menu-item text-sm" onClick={() => void toggleArchive(menu.chat)}>
            <ArchiveIcon width={18} height={18} /> {menu.chat.archived ? 'Unarchive' : 'Archive'}
          </button>
        </div>
      )}
    </div>
  )
}
