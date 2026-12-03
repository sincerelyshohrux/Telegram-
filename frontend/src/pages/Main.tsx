import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { errorMessage } from '../api/client'
import ChatWindow from '../components/ChatWindow'
import Sidebar from '../components/Sidebar'
import { useWebSocket } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import { useUiStore } from '../store/ui'
import { CloseIcon } from '../components/Icons'

export default function Main() {
  const { chatId } = useParams()
  const activeChatId = chatId && /^\d+$/.test(chatId) ? Number(chatId) : null
  const fetchChats = useChatsStore((s) => s.fetch)
  const [error, setError] = useState('')
  const toasts = useUiStore((s) => s.toasts)
  const dismissToast = useUiStore((s) => s.dismissToast)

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
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[min(92vw,380px)] -translate-x-1/2 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} role="status"
            className="pointer-events-auto flex items-start gap-3 rounded-xl bg-slate-900/95 px-4 py-3 text-white shadow-2xl dark:bg-night-600">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.title}</p>
              <p className="text-sm text-white/80">{t.text}</p>
            </div>
            <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="text-white/60 hover:text-white">
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
