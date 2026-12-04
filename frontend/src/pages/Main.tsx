import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { errorMessage } from '../api/client'
import CallOverlay from '../components/CallOverlay'
import GroupCallPanel from '../components/GroupCallPanel'
import ChannelPreviewModal from '../components/ChannelPreviewModal'
import ChatWindow from '../components/ChatWindow'
import { CloseIcon } from '../components/Icons'
import BottomTabs from '../components/layout/BottomTabs'
import CallsPanel from '../components/layout/CallsPanel'
import ChatsPanel from '../components/layout/ChatsPanel'
import ContactsPanel from '../components/layout/ContactsPanel'
import FolderRail from '../components/layout/FolderRail'
import SettingsPanel from '../components/layout/SettingsPanel'
import SettingsRouter from '../components/settings/SettingsRouter'
import { useWebSocket } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useFoldersStore } from '../store/folders'
import { useMessagesStore } from '../store/messages'
import { useUiStore } from '../store/ui'
import { useStoriesStore } from '../store/stories'
import { useContactsStore } from '../store/contacts'
import { useSettings } from '../store/settings'
import { purgeOldMedia } from '../components/settings/StoragePage'
import { syncPush } from '../utils/push'
import { runLiveLocationUpdater } from '../utils/liveLocation'
import StoryCamera from '../components/stories/StoryCamera'
import StoryViewer from '../components/stories/StoryViewer'
import { tr } from '../i18n'

export default function Main() {
  const { chatId, username, invite } = useParams()
  const activeChatId = chatId && /^\d+$/.test(chatId) ? Number(chatId) : null
  const fetchChats = useChatsStore((s) => s.fetch)
  const fetchFolders = useFoldersStore((s) => s.fetch)
  const { leftTab, settingsPage, toasts, dismissToast } = useUiStore()
  const [error, setError] = useState('')
  const cameraOpen = useStoriesStore((s) => s.cameraOpen)

  useWebSocket(true)
  const navigate = useNavigate()
  // Live locations I share keep updating while the app is open
  useEffect(() => runLiveLocationUpdater(), [])
  const chatsLoaded = useChatsStore((s) => s.loaded)
  useEffect(() => {
    if (chatsLoaded) setError('') // e.g. back online after starting offline
  }, [chatsLoaded])

  // Push notifications: keep this browser registered; clicking a notification opens the chat
  useEffect(() => {
    void syncPush(useSettings.getState().showMessageText)
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e: MessageEvent) => {
      const msg = e.data as { type?: string; url?: string } | null
      if (msg?.type === 'open-url' && typeof msg.url === 'string' && msg.url.startsWith('/')) {
        useUiStore.getState().setLeftTab('chats')
        navigate(msg.url)
      } else if (msg?.type === 'push-resync') {
        void syncPush(useSettings.getState().showMessageText)
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate])

  useEffect(() => {
    fetchChats().catch((e) => setError(errorMessage(e, 'Could not load chats')))
    fetchFolders().catch(() => undefined)
    useStoriesStore.getState().fetch().catch(() => undefined)
    useContactsStore.getState().fetch().catch(() => undefined)
    // Drop cached media past its "Keep media" limit (Settings → Data and Storage)
    const purge = setTimeout(() => void purgeOldMedia(useSettings.getState().keepMedia).catch(() => undefined), 20_000)
    return () => clearTimeout(purge)
  }, [fetchChats, fetchFolders])

  // Clear cached data when the user logs out
  useEffect(
    () =>
      useAuthStore.subscribe((s, prev) => {
        if (prev.status === 'authenticated' && s.status !== 'authenticated') {
          useChatsStore.getState().reset()
          useMessagesStore.getState().reset()
          useFoldersStore.getState().reset()
          useStoriesStore.getState().reset()
          useContactsStore.getState().reset()
          useUiStore.setState({ leftTab: 'chats', settingsPage: null, activeFolder: null, archiveOpen: false })
        }
      }),
    [],
  )

  const settingsOpen = leftTab === 'settings' && settingsPage !== null
  const showChat = !settingsOpen && activeChatId !== null && leftTab !== 'settings'
  const rightVisible = settingsOpen || showChat

  return (
    <div className="flex h-full gap-2 overflow-hidden md:p-2">
      <FolderRail />

      <aside
        className={`${rightVisible ? 'hidden md:flex' : 'flex'} panel relative h-full w-full flex-col overflow-hidden md:w-[360px] md:rounded-2xl lg:w-[400px]`}
      >
        {leftTab === 'chats' && <ChatsPanel activeChatId={activeChatId} loadError={error} />}
        {leftTab === 'contacts' && <ContactsPanel />}
        {leftTab === 'calls' && <CallsPanel />}
        {leftTab === 'settings' && <SettingsPanel />}
        <BottomTabs />
      </aside>

      <main
        className={`${rightVisible ? 'flex' : 'hidden md:flex'} h-full min-w-0 flex-1 flex-col overflow-hidden md:rounded-2xl ${
          settingsOpen ? '' : 'chat-bg'
        }`}
      >
        {settingsOpen ? (
          <SettingsRouter />
        ) : showChat ? (
          <ChatWindow key={activeChatId} chatId={activeChatId!} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <span className="rounded-full bg-black/25 px-4 py-1.5 text-sm font-medium text-white">
              {leftTab === 'settings' ? tr("Choose a setting on the left") : tr("Select a chat to start messaging")}
            </span>
          </div>
        )}
      </main>

      {cameraOpen && <StoryCamera />}
      <StoryViewer />
      {username && <ChannelPreviewModal key={username} username={username} />}
      {invite && <ChannelPreviewModal key={invite} invite={invite} />}
      <CallOverlay />
      <GroupCallPanel />

      <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[min(92vw,380px)] -translate-x-1/2 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} role="status"
            className="pointer-events-auto flex items-start gap-3 rounded-xl bg-slate-900/95 px-4 py-3 text-white shadow-2xl dark:bg-night-600">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.title}</p>
              <p className="text-sm text-white/80">{t.text}</p>
            </div>
            <button onClick={() => dismissToast(t.id)} aria-label={tr("Dismiss")} className="text-white/60 hover:text-white">
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
