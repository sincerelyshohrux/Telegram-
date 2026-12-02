import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { errorMessage } from '../api/client'
import ChatWindow from '../components/ChatWindow'
import Sidebar from '../components/Sidebar'
import { useWebSocket } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'

export default function Main() {
  const { chatId } = useParams()
  const activeChatId = chatId && /^\d+$/.test(chatId) ? Number(chatId) : null
  const fetchChats = useChatsStore((s) => s.fetch)
  const [error, setError] = useState('')

  useWebSocket(true)

  useEffect(() => {
    fetchChats().catch((e) => setError(errorMessage(e, 'Could not load chats')))
  }, [fetchChats])

  // Clear cached data when the user logs out
  useEffect(
    () =>
      useAuthStore.subscribe((s, prev) => {
        if (prev.status === 'authenticated' && s.status !== 'authenticated') {
          useChatsStore.getState().reset()
          useMessagesStore.getState().reset()
        }
      }),
    [],
  )

  return (
    <div className="flex h-full overflow-hidden">
      <aside
        className={`${activeChatId ? 'hidden md:flex' : 'flex'} h-full w-full flex-col border-r border-slate-200 bg-white dark:border-night-900 dark:bg-night-800 md:w-[340px] lg:w-[380px]`}
      >
        <Sidebar activeChatId={activeChatId} loadError={error} />
      </aside>
      <main className={`${activeChatId ? 'flex' : 'hidden md:flex'} chat-bg h-full min-w-0 flex-1 flex-col`}>
        {activeChatId ? (
          <ChatWindow key={activeChatId} chatId={activeChatId} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <span className="rounded-full bg-black/25 px-4 py-1.5 text-sm font-medium text-white">
              Select a chat to start messaging
            </span>
          </div>
        )}
      </main>
    </div>
  )
}
