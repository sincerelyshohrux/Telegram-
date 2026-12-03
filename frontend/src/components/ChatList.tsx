import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import ChatItem from './ChatItem'
import Spinner from './Spinner'

export default function ChatList({ activeChatId }: { activeChatId: number | null }) {
  const chats = useChatsStore((s) => s.chats)
  const loaded = useChatsStore((s) => s.loaded)
  const myId = useAuthStore((s) => s.user?.id ?? 0)
  const navigate = useNavigate()

  if (!loaded) {
    return (
      <div className="flex justify-center py-10">
        <Spinner className="h-6 w-6 text-brand-500" />
      </div>
    )
  }
  if (chats.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-slate-500 dark:text-slate-400">
        <p className="font-medium">No chats yet</p>
        <p className="mt-1 text-sm">Search by username, name or phone number above to start a conversation.</p>
      </div>
    )
  }
  return (
    <div className="space-y-0.5 px-2 pb-2">
      {chats.map((c) => (
        <ChatItem key={c.id} chat={c} myId={myId} active={c.id === activeChatId} onClick={() => navigate(`/c/${c.id}`)} />
      ))}
    </div>
  )
}
