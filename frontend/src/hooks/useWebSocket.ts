import { decryptMessage } from '../utils/secret'
import { useEffect } from 'react'
import { refreshAccessToken, tokens } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useCallStore } from '../store/call'
import { groupCallSocketLost, useGroupCallStore } from '../store/groupCall'
import { refetchStories, useStoriesStore } from '../store/stories'
import { useChatsStore } from '../store/chats'
import { useFoldersStore } from '../store/folders'
import { useMessagesStore } from '../store/messages'
import { notifyMessage } from '../utils/notify'
import { useUiStore } from '../store/ui'
import type { ServerEvent } from '../types'

const WS_UNAUTHORIZED = 4401
const WS_SESSION_TERMINATED = 4403
const PING_INTERVAL = 25_000
const MAX_BACKOFF = 15_000

let socket: WebSocket | null = null

/** The chat currently open on screen (set by ChatWindow). */
export const viewing = { chatId: null as number | null }

export function isViewingChat(chatId: number): boolean {
  return viewing.chatId === chatId && document.visibilityState === 'visible'
}

/** Send a client event over the shared socket (ignored while disconnected). */
export function wsSend(type: string, data: Record<string, unknown> = {}) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, data }))
}

function wsUrl(token: string): string {
  const base = import.meta.env.VITE_WS_URL as string | undefined
  if (base) return `${base.replace(/\/$/, '')}/ws?token=${encodeURIComponent(token)}`
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`
}

function handleEvent(ev: ServerEvent) {
  const myId = useAuthStore.getState().user?.id
  if (!myId) return
  const chats = useChatsStore.getState()
  const messages = useMessagesStore.getState()

  switch (ev.type) {
    case 'message_new': {
      const msg = ev.data.message
      if (msg.encrypted && !msg.decrypted) {
        // decrypt first, then handle it like any other message
        void chats.ensureChat(msg.chat_id)
          .then((chat) => decryptMessage(msg, chat ?? undefined))
          .then((m) => handleEvent({ ...ev, data: { ...ev.data, message: m } }))
        break
      }
      messages.add(msg)
      if (msg.sender_id) chats.clearTyping(msg.chat_id, msg.sender_id)
      const viewingIt = isViewingChat(msg.chat_id)
      if (chats.chats.some((c) => c.id === msg.chat_id)) {
        chats.onMessage(msg, myId, viewingIt)
      } else {
        // First message of a chat we don't know yet (someone wrote to us)
        void chats.ensureChat(msg.chat_id)
      }
      if (msg.sender_id !== myId && !viewingIt && !msg.thread_root_id) {
        void chats.ensureChat(msg.chat_id).then((chat) =>
          notifyMessage(msg, chat ?? undefined, () => {
            useUiStore.getState().setLeftTab('chats')
            window.history.pushState({}, '', `/c/${msg.chat_id}`)
            window.dispatchEvent(new PopStateEvent('popstate'))
          }),
        )
      }
      break
    }
    case 'message_edited':
      messages.update(ev.data.message)
      chats.onMessageEdited(ev.data.message)
      break
    case 'message_deleted':
      messages.remove(ev.data.chat_id, ev.data.message_id)
      chats.onMessageDeleted(ev.data.chat_id, ev.data.message_id)
      break
    case 'message_reactions':
      messages.setReactions(ev.data.chat_id, ev.data.message_id, ev.data.reactions)
      break
    case 'messages_read':
      chats.onRead(ev.data, myId)
      break
    case 'typing':
      if (ev.data.user_id !== myId) chats.setTyping(ev.data.chat_id, ev.data.user_id, ev.data.display_name)
      break
    case 'user_online':
    case 'user_offline':
      chats.setPresence(ev.data)
      break
    case 'user_updated':
      chats.updateUser(ev.data)
      if (ev.data.id === myId) useAuthStore.getState().setUser(ev.data)
      break
    case 'chat_created':
    case 'chat_updated':
      chats.upsert(ev.data)
      break
    case 'login_code':
      useUiStore
        .getState()
        .pushToast(
          'Login code',
          `${ev.data.code} — someone is signing in to your account. If it wasn't you, don't share this code.`,
        )
      break
    case 'folders_updated':
      useFoldersStore.getState().setAll(ev.data)
      break
    case 'session_terminated':
      useAuthStore.getState().reset()
      break
    case 'chat_removed':
      chats.remove(ev.data.chat_id)
      messages.dropChat(ev.data.chat_id)
      break
    case 'call_ringing':
      useCallStore.getState().onRinging(ev.data.call, ev.data.peer)
      break
    case 'call_incoming':
      useCallStore.getState().onIncoming(ev.data.call, ev.data.peer)
      break
    case 'call_accepted':
      void useCallStore.getState().onAccepted(ev.data.call)
      break
    case 'call_signal':
      void useCallStore.getState().onSignal(ev.data.call_id, ev.data.data)
      break
    case 'call_ended':
      useCallStore.getState().onEnded(ev.data.call?.id, ev.data.reason)
      break
    case 'gc_state':
      useGroupCallStore.getState().onState(ev.data)
      break
    case 'gc_joined':
      void useGroupCallStore.getState().onJoined(ev.data.chat_id, ev.data.participants)
      break
    case 'gc_peer_joined':
      useGroupCallStore.getState().onPeerJoined(ev.data.chat_id, ev.data)
      break
    case 'gc_peer_left':
      useGroupCallStore.getState().onPeerLeft(ev.data.chat_id, ev.data.user_id)
      break
    case 'gc_peer_updated':
      useGroupCallStore.getState().onPeerUpdated(ev.data.chat_id, ev.data.user_id, ev.data.muted, ev.data.video)
      break
    case 'gc_signal':
      void useGroupCallStore.getState().onSignal(ev.data.chat_id, ev.data.from_user_id, ev.data.data)
      break
    case 'gc_error':
      useGroupCallStore.getState().onError(ev.data.detail)
      break
    case 'gc_ended':
      useGroupCallStore.getState().onEnded(ev.data.chat_id)
      break
    case 'topics_updated':
      window.dispatchEvent(new CustomEvent('chatgram:topics', { detail: ev.data.chat_id }))
      break
    case 'poll_updated':
      messages.setPoll(ev.data.chat_id, ev.data.message_id, ev.data.poll)
      break
    case 'draft_updated':
      useChatsStore.getState().setDraft(ev.data.chat_id, ev.data.draft)
      window.dispatchEvent(new CustomEvent('chatgram:draft', { detail: ev.data }))
      break
    case 'callback_answer':
      window.dispatchEvent(new CustomEvent('chatgram:callback-answer', { detail: ev.data }))
      if (ev.data.text) useUiStore.getState().pushToast(ev.data.show_alert ? '⚠️ Bot' : 'Bot', ev.data.text, ev.data.show_alert ? 15_000 : 3_000)
      if (ev.data.url) window.open(ev.data.url, '_blank', 'noopener,noreferrer')
      break
    case 'scheduled_changed':
      window.dispatchEvent(new CustomEvent('chatgram:scheduled', { detail: ev.data.chat_id }))
      break
    case 'story_new':
      refetchStories()
      break
    case 'story_deleted': {
      const st = useStoriesStore.getState()
      st.removeStory(ev.data.story_id)
      refetchStories()
      break
    }
    case 'story_views':
      useStoriesStore.getState().setViews(ev.data.story_id, ev.data.views_count)
      break
    case 'call_error':
      useCallStore.getState().onError(ev.data.detail)
      break
    default:
      break
  }
}

/** Keeps one WebSocket open while logged in, reconnecting with backoff. */
export function useWebSocket(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let attempt = 0
    let hadConnection = false
    let pingTimer: ReturnType<typeof setInterval> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const setConnection = useUiStore.getState().setConnection

    const scheduleReconnect = () => {
      if (stopped) return
      const delay = Math.min(MAX_BACKOFF, 1000 * 2 ** attempt) + Math.random() * 300
      attempt += 1
      retryTimer = setTimeout(connect, delay)
    }

    const connect = () => {
      if (stopped) return
      const token = tokens.access
      if (!token) return
      setConnection('connecting')
      const ws = new WebSocket(wsUrl(token))
      socket = ws

      ws.onopen = () => {
        attempt = 0
        setConnection('online')
        pingTimer = setInterval(() => wsSend('ping'), PING_INTERVAL)
        if (hadConnection || !useChatsStore.getState().loaded) {
          // We may have missed events while offline (or started offline): resync
          useMessagesStore.getState().invalidateAll()
          void useChatsStore.getState().fetch()
          refetchStories()
        }
        hadConnection = true
      }

      ws.onmessage = (e) => {
        try {
          handleEvent(JSON.parse(e.data) as ServerEvent)
        } catch (err) {
          console.error('Bad WebSocket event', err)
        }
      }

      ws.onclose = (e) => {
        clearInterval(pingTimer)
        if (socket === ws) socket = null
        useCallStore.getState().onSocketLost()
        groupCallSocketLost()
        if (stopped) return
        setConnection('offline')
        if (e.code === WS_SESSION_TERMINATED) {
          useAuthStore.getState().reset()
          return
        }
        if (e.code === WS_UNAUTHORIZED) {
          refreshAccessToken()
            .then(() => connect())
            .catch(() => scheduleReconnect())
        } else {
          scheduleReconnect()
        }
      }
    }

    const onOnline = () => {
      if (!socket && !stopped) {
        clearTimeout(retryTimer)
        attempt = 0
        connect()
      }
    }

    connect()
    window.addEventListener('online', onOnline)
    return () => {
      stopped = true
      window.removeEventListener('online', onOnline)
      clearInterval(pingTimer)
      clearTimeout(retryTimer)
      socket?.close(1000)
      socket = null
    }
  }, [enabled])
}
