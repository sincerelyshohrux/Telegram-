import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { activeTopic, blocksApi, botsApi, chatsApi, messagesApi, scheduledApi, secretApi, topicsApi } from '../api'
import CommentsPanel from './CommentsPanel'
import { useGroupCallStore } from '../store/groupCall'
import TopicsBar from './TopicsBar'
import { errorMessage } from '../api/client'
import { isViewingChat, viewing } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useUiStore } from '../store/ui'
import { goneChats, typingNames, useChatsStore } from '../store/chats'
import { emptyChatMessages, useMessagesStore } from '../store/messages'
import type { BotInfo, Message, Topic } from '../types'
import { isBirthdayToday, serviceText, formatDateSeparator, formatLastSeen, formatTime, isSameDay, messagePreview } from '../utils/format'
import Avatar from './Avatar'
import GroupInfoModal from './GroupInfoModal'
import { BackIcon, ChevronDownIcon, CloseIcon, ClockIcon, KeyIcon, LockIcon, MoreVerticalIcon, PhoneIcon, PinIcon, SearchIcon, VideoIcon } from './Icons'
import { useCallStore } from '../store/call'
import ChatActionsMenu from './ChatActionsMenu'
import ScheduledModal from './ScheduledModal'
import MessageBubble from './MessageBubble'
import MessageInput from './MessageInput'
import ProfileModal from './ProfileModal'
import ReportModal from './ReportModal'
import { NAME_COLORS } from '../utils/theme'
import StickerSetModal from './StickerSetModal'
import ForwardModal from './ForwardModal'
import Spinner from './Spinner'
import { EncryptionKeyModal, SecretBar, SecretIntro } from './SecretChat'
import { tr } from '../i18n'

const NEAR_BOTTOM_PX = 150
const GROUP_GAP_MS = 5 * 60 * 1000

export default function ChatWindow({ chatId }: { chatId: number }) {
  const navigate = useNavigate()
  const myId = useAuthStore((s) => s.user?.id ?? 0)
  const chat = useChatsStore((s) => s.chats.find((c) => c.id === chatId))
  const chatsLoaded = useChatsStore((s) => s.loaded)
  const typing = useChatsStore(useShallow((s) => typingNames(s.typing, chatId)))
  const peerPresence = useChatsStore((s) => (chat?.peer ? s.presence[chat.peer.id] : undefined))
  const startCall = useCallStore((s) => s.start)
  const onlineCount = useChatsStore(
    (s) => chat?.members.filter((m) => m.user.id !== myId && s.presence[m.user.id]?.is_online).length ?? 0,
  )
  const state = useMessagesStore((s) => s.byChat[chatId]) ?? emptyChatMessages
  const { loadInitial, loadOlder, loadUntil } = useMessagesStore.getState()
  const ready = !!chat

  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [editing, setEditing] = useState<Message | null>(null)
  const [highlightId, setHighlightId] = useState<number | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [stickerId, setStickerId] = useState<number | null>(null)
  const [forwarding, setForwarding] = useState<number[] | null>(null)
  const [modal, setModal] = useState<{ kind: 'user'; id: number } | { kind: 'group' } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const [reporting, setReporting] = useState<Message | null>(null)
  const botPeerId = chat?.type === 'private' && chat.peer?.is_bot ? chat.peer.id : null
  const isBotChat = botPeerId !== null
  const [botInfo, setBotInfo] = useState<BotInfo | null>(null)
  const [starting, setStarting] = useState(false)
  useEffect(() => {
    setBotInfo(null)
    if (botPeerId === null) return
    let alive = true
    botsApi.info(botPeerId).then((i) => alive && setBotInfo(i)).catch(() => alive && setBotInfo({ user_id: botPeerId, description: '', about: '', commands: [] }))
    return () => { alive = false }
  }, [botPeerId])
  const startBot = async () => {
    setStarting(true)
    try {
      const msg = await messagesApi.send(chatId, '/start', null, false)
      useMessagesStore.getState().add(msg)
      useChatsStore.getState().onMessage(msg, myId, true)
    } catch (e) {
      useUiStore.getState().pushToast('Bot', errorMessage(e), 4000)
    } finally {
      setStarting(false)
    }
  }
  const [scheduledOpen, setScheduledOpen] = useState(false)
  const [scheduledCount, setScheduledCount] = useState(0)
  const [topic, setTopic] = useState<number | 'all'>('all')
  const gcRoom = useGroupCallStore((s) => s.rooms[chatId])
  const gcChat = useGroupCallStore((s) => s.chatId)
  const joinGroupCall = useGroupCallStore((s) => s.join)
  useEffect(() => {
    void useGroupCallStore.getState().loadState(chatId)
  }, [chatId])
  const [topics, setTopics] = useState<Topic[]>([])
  const [commentsFor, setCommentsFor] = useState<Message | null>(null)
  const forumOn = !!chat?.forum

  // Forum topics
  useEffect(() => {
    setTopic('all')
    setCommentsFor(null)
  }, [chatId])
  useEffect(() => {
    if (!forumOn) {
      setTopics([])
      activeTopic.delete(chatId)
      return
    }
    let alive = true
    const load = () => topicsApi.list(chatId).then((t) => alive && setTopics(t)).catch(() => undefined)
    void load()
    const onChange = (e: Event) => (e as CustomEvent<number>).detail === chatId && void load()
    window.addEventListener('chatgram:topics', onChange)
    return () => {
      alive = false
      window.removeEventListener('chatgram:topics', onChange)
    }
  }, [chatId, forumOn])
  useEffect(() => {
    activeTopic.set(chatId, forumOn && typeof topic === 'number' && topic > 0 ? topic : null)
  }, [chatId, topic, forumOn])
  // A topic may have few messages among the latest ones: page back until there are enough
  useEffect(() => {
    if (!forumOn || topic === 'all' || !state.loaded || state.loading || !state.hasMore) return
    const shown = state.items.filter((m) => !m.thread_root_id && (topic === 0 ? !m.topic_id : m.topic_id === topic)).length
    if (shown < 25) loadOlder(chatId).catch(() => undefined)
  }, [forumOn, topic, state.loaded, state.loading, state.hasMore, state.items, chatId, loadOlder])

  useEffect(() => {
    if (!menuOpen) return
    const close = () => setMenuOpen(false)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menuOpen])

  // Scheduled messages counter ("📅 2 scheduled")
  useEffect(() => {
    let alive = true
    const load = () => scheduledApi.list(chatId).then((l) => alive && setScheduledCount(l.length)).catch(() => undefined)
    void load()
    const onChange = (e: Event) => (e as CustomEvent<number>).detail === chatId && void load()
    window.addEventListener('chatgram:scheduled', onChange)
    return () => {
      alive = false
      window.removeEventListener('chatgram:scheduled', onChange)
    }
  }, [chatId])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Message[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [showScrollDown, setShowScrollDown] = useState(false)
  const [droppedFile, setDroppedFile] = useState<File[] | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const prevFirstId = useRef<number | null>(null)
  const prevLastId = useRef<number | null>(null)
  const prevScrollHeight = useRef(0)
  const stickToBottom = useRef(true)
  const readRequested = useRef(0)

  // Register as the chat on screen (affects unread counting)
  useEffect(() => {
    viewing.chatId = chatId
    return () => {
      if (viewing.chatId === chatId) viewing.chatId = null
    }
  }, [chatId])

  // Make sure the chat exists (e.g. opened via URL)
  useEffect(() => {
    if (chatsLoaded && !chat && !goneChats.has(chatId)) {
      useChatsStore.getState().ensureChat(chatId).then((c) => !c && setNotFound(true))
    }
  }, [chatsLoaded, chat, chatId])

  // Load history; runs again after a reconnect invalidated the cache
  useEffect(() => {
    if (!state.loaded && !state.loading && !notFound && !goneChats.has(chatId)) {
      loadInitial(chatId).catch((e) => setLoadError(errorMessage(e, 'Could not load messages')))
    }
  }, [chatId, state.loaded, state.loading, notFound, loadInitial])

  // Edit last message via ArrowUp (event fired by MessageInput)
  useEffect(() => {
    const onEdit = (e: Event) => startEdit((e as CustomEvent<Message>).detail)
    window.addEventListener('chatgram:edit', onEdit)
    return () => window.removeEventListener('chatgram:edit', onEdit)
  }, [])

  // --- scrolling -----------------------------------------------------------
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const items = state.items
    const first = items[0]?.id ?? null
    const last = items[items.length - 1]?.id ?? null

    if (prevFirstId.current === null && items.length > 0) {
      scrollToBottom() // first render of history
    } else if (first !== prevFirstId.current && last === prevLastId.current) {
      // Older messages prepended: keep the same messages under the user's eyes
      el.scrollTop += el.scrollHeight - prevScrollHeight.current
    } else if (last !== prevLastId.current) {
      const newest = items[items.length - 1]
      if (stickToBottom.current || newest?.sender_id === myId) scrollToBottom(true)
    }
    prevFirstId.current = first
    prevLastId.current = last
    prevScrollHeight.current = el.scrollHeight
    // `ready`: the scroll container only exists once the chat itself is known
  }, [state.items, myId, scrollToBottom, ready])

  // If we're already near the top once a load finishes (fast scroll, or the first page
  // doesn't fill the screen), keep loading older messages without waiting for a scroll event
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !state.loaded || state.loading || !state.hasMore) return
    if (el.scrollTop < 300) loadOlder(chatId).catch(() => undefined)
  }, [chatId, state.loaded, state.loading, state.hasMore, state.items, loadOlder, ready])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottom.current = distance < NEAR_BOTTOM_PX
    setShowScrollDown(distance > 400)
    prevScrollHeight.current = el.scrollHeight
    // loadOlder itself ignores the call while a page is loading or nothing is left
    if (el.scrollTop < 300) loadOlder(chatId).catch(() => undefined)
  }

  // --- read receipts -------------------------------------------------------
  const lastMessage = state.items[state.items.length - 1]
  const markRead = useCallback(() => {
    if (!chat || !lastMessage) return
    if (!isViewingChat(chatId)) return
    const already = Math.max(chat.last_read_message_id ?? 0, readRequested.current)
    if (lastMessage.id <= already && chat.unread_count === 0) return
    readRequested.current = lastMessage.id
    chatsApi
      .markRead(chatId, lastMessage.id)
      .then((r) => useChatsStore.getState().onRead(r, myId))
      .catch(() => {
        readRequested.current = 0
      })
  }, [chat, lastMessage, chatId, myId])

  useEffect(() => {
    markRead()
  }, [markRead])

  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && markRead()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [markRead])

  // --- actions -------------------------------------------------------------
  const startEdit = useCallback((m: Message) => {
    setReplyTo(null)
    setEditing(m)
  }, [])

  const startReply = useCallback((m: Message) => {
    setEditing(null)
    setReplyTo(m)
  }, [])

  const removeMany = useCallback(async (ids: number[]) => {
    const deleted = ids.length === 1 ? (await messagesApi.remove(ids[0]), ids) : await messagesApi.removeMany(chatId, ids)
    for (const id of deleted) {
      useMessagesStore.getState().remove(chatId, id)
      useChatsStore.getState().onMessageDeleted(chatId, id)
    }
    return deleted
  }, [chatId])

  const albumIds = useCallback((m: Message) =>
    m.album_id ? useMessagesStore.getState().byChat[chatId]?.items.filter((x) => x.album_id === m.album_id && !x.deleted).map((x) => x.id) ?? [m.id] : [m.id],
  [chatId])

  const deleteMessage = useCallback(async (m: Message) => {
    const ids = albumIds(m)
    if (!window.confirm(ids.length > 1 ? `Delete this album (${ids.length} items) for everyone?` : 'Delete this message for everyone?')) return
    try {
      await removeMany(ids)
    } catch (e) {
      window.alert(errorMessage(e, 'Could not delete message'))
    }
  }, [albumIds, removeMany])

  // Selecting several messages (forward / delete / copy them together)
  const [selected, setSelected] = useState<Set<number> | null>(null)
  const toggleSelect = useCallback((m: Message) => {
    const ids = albumIds(m)
    setSelected((prev) => {
      const next = new Set(prev ?? [])
      const on = ids.every((id) => next.has(id))
      ids.forEach((id) => (on ? next.delete(id) : next.add(id)))
      return next.size ? next : null
    })
  }, [albumIds])
  const startSelect = useCallback((m: Message) => setSelected(new Set(albumIds(m))), [albumIds])
  useEffect(() => setSelected(null), [chatId])
  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])
  const deleteSelected = async () => {
    if (!selected) return
    const ids = [...selected]
    if (!window.confirm(`Delete ${ids.length} message${ids.length === 1 ? '' : 's'} for everyone?`)) return
    try {
      const done = await removeMany(ids)
      if (done.length < ids.length) useUiStore.getState().pushToast('Delete', `${ids.length - done.length} of them can't be deleted by you.`, 4000)
      setSelected(null)
    } catch (e) {
      window.alert(errorMessage(e, 'Could not delete messages'))
    }
  }
  const copySelected = async () => {
    if (!selected) return
    const all = useMessagesStore.getState().byChat[chatId]?.items ?? []
    const text = all.filter((x) => selected.has(x.id) && x.text).map((x) => {
      const who = x.sender?.display_name ?? ''
      return all.length && who ? `${who}: ${x.text}` : x.text
    }).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      useUiStore.getState().pushToast('Copied', `${selected.size} message${selected.size === 1 ? '' : 's'} copied.`, 2000)
    } catch {
      /* clipboard unavailable */
    }
    setSelected(null)
  }

  const jumpTo = useCallback(
    async (messageId: number) => {
      const found = await loadUntil(chatId, messageId)
      if (!found) return
      requestAnimationFrame(() => {
        document.getElementById(`msg-${messageId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        setHighlightId(messageId)
        setTimeout(() => setHighlightId((h) => (h === messageId ? null : h)), 1800)
      })
    },
    [chatId, loadUntil],
  )

  // Jump requests from global search / shared media
  const jumpTarget = useUiStore((s) => s.jumpTarget)
  useEffect(() => {
    if (!jumpTarget || jumpTarget.chatId !== chatId) return
    useUiStore.getState().setJumpTarget(null)
    const t = setTimeout(() => void jumpTo(jumpTarget.messageId), 300)
    return () => clearTimeout(t)
  }, [jumpTarget, chatId, jumpTo])

  const react = useCallback(async (m: Message, emoji: string | null) => {
    try {
      const updated = await messagesApi.react(m.id, emoji)
      useMessagesStore.getState().setReactions(m.chat_id, m.id, updated.reactions)
    } catch (e) {
      useUiStore.getState().pushToast('Reaction failed', errorMessage(e), 3000)
    }
  }, [])

  const forward = useCallback((m: Message) => setForwarding(albumIds(m)), [albumIds])
  const deleteSecret = async () => {
    if (!window.confirm(tr('Delete this secret chat for both of you?'))) return
    try {
      await secretApi.remove(chatId)
      navigate('/')
      useChatsStore.getState().remove(chatId)
      useMessagesStore.getState().dropChat(chatId)
    } catch (e) {
      window.alert(errorMessage(e))
    }
  }

  const pin = useCallback(async (m: Message, doPin: boolean) => {
    try {
      await chatsApi.pin(m.chat_id, doPin ? m.id : null)
      const fresh = await chatsApi.get(m.chat_id)
      useChatsStore.getState().upsert(fresh)
    } catch (e) {
      useUiStore.getState().pushToast('Pin failed', errorMessage(e), 3000)
    }
  }, [])

  const openUser = useCallback((id: number) => id !== myId && setModal({ kind: 'user', id }), [myId])

  // --- message search ------------------------------------------------------
  useEffect(() => {
    if (!searchOpen) return
    const q = searchQuery.trim()
    if (!q) {
      setSearchResults(null)
      return
    }
    let cancelled = false
    setSearching(true)
    const t = setTimeout(() => {
      messagesApi
        .search(chatId, q)
        .then((r) => !cancelled && setSearchResults(r))
        .catch(() => !cancelled && setSearchResults([]))
        .finally(() => !cancelled && setSearching(false))
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [searchQuery, searchOpen, chatId])

  const closeSearch = () => {
    setSearchOpen(false)
    setSearchQuery('')
    setSearchResults(null)
  }

  // --- drag & drop ---------------------------------------------------------
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const fs = Array.from(e.dataTransfer.files ?? [])
    if (fs.length) setDroppedFile(fs)
  }

  if (notFound) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <span className="rounded-full bg-black/25 px-4 py-1.5 text-sm text-white">{tr("Chat not found")}</span>
        <button className="btn-primary" onClick={() => navigate('/')}>{tr("Back to chats")}</button>
      </div>
    )
  }
  if (!chat) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner className="h-7 w-7 text-white" />
      </div>
    )
  }

  const isGroup = chat.type === 'group'
  const isChannel = chat.type === 'channel'
  const isSecret = chat.type === 'secret'
  const isForum = chat.type === 'group' && chat.forum
  const currentTopic = isForum && typeof topic === 'number' ? topics.find((t) => t.id === topic) : undefined
  const topicClosed = !!currentTopic?.closed && chat.my_role !== 'admin'
  const canPost = !isChannel || chat.my_role === 'admin'
  let status: string
  let statusAccent = false
  if (typing.length > 0) {
    status = isGroup
      ? typing.length === 1
        ? tr('{name} is typing…', { name: typing[0] })
        : tr('{n} people are typing…', { n: typing.length })
      : tr('typing…')
    statusAccent = true
  } else if (isChannel) {
    status = chat.members_count === 1 ? tr('1 subscriber') : tr('{n} subscribers', { n: chat.members_count })
  } else if (isGroup) {
    status = (chat.members.length === 1 ? tr('1 member') : tr('{n} members', { n: chat.members.length })) + (onlineCount ? tr(', {n} online', { n: onlineCount }) : '')
  } else if (chat.is_saved) {
    status = tr('your cloud notes')
  } else if (chat.peer?.is_bot) {
    status = tr('bot')
  } else if (chat.peer) {
    const online = peerPresence?.is_online ?? chat.peer.is_online
    status = online ? tr('online') : formatLastSeen(peerPresence?.last_seen_at ?? chat.peer.last_seen_at)
    statusAccent = online
  } else {
    status = ''
  }

  const items = state.items.filter(
    (m) => !m.thread_root_id && (!isForum || topic === 'all' || (topic === 0 ? !m.topic_id : m.topic_id === topic)),
  )
  // Consecutive items of one album are drawn as a single bubble
  const units: { m: Message; album?: Message[] }[] = []
  for (const m of items) {
    const last = units[units.length - 1]
    if (m.album_id && last && last.m.album_id === m.album_id) {
      ;(last.album ??= [last.m]).push(m)
      continue
    }
    units.push({ m })
  }
  const myRights = new Set(chat.my_rights ?? [])
  const canPin = chat.type === 'private' || myRights.has('pin_messages')
  const canCall = chat.type === 'private' && !chat.is_saved && !!chat.peer && !chat.peer.is_bot
  const canGroupCall = chat.type === 'group' || chat.type === 'channel'
  const pinned = chat.pinned_message
  const others = chat.others_read_up_to ?? 0

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
      onDrop={onDrop}
    >
      {selected && (
        <div className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 p-2 sm:p-3" data-testid="selection-bar">
          <div className="flex flex-1 items-center gap-1 rounded-full border border-slate-200/80 bg-white/95 p-1 shadow-sm backdrop-blur dark:border-night-600 dark:bg-night-800/95">
            <button className="icon-btn h-9 w-9" onClick={() => setSelected(null)} aria-label={tr("Cancel selection")}><CloseIcon width={20} height={20} /></button>
            <span className="flex-1 px-1 font-semibold">{selected.size} {tr("selected")}</span>
            <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand-500 hover:bg-brand-500/10" onClick={() => void copySelected()}>{tr("Copy")}</button>
            {!isSecret && <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand-500 hover:bg-brand-500/10"
              onClick={() => { setForwarding([...selected].sort((a, b) => a - b)); setSelected(null) }}>{tr("Forward")}</button>}
            <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-red-500 hover:bg-red-500/10" onClick={() => void deleteSelected()}>{tr("Delete")}</button>
          </div>
        </div>
      )}
      {/* Header: floating pills over the wallpaper, like Telegram Desktop */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-2 p-2 sm:p-3">
        <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1 rounded-full border border-slate-200/80 bg-white/90 py-1 pl-1 pr-3 shadow-sm backdrop-blur dark:border-night-600 dark:bg-night-800/90 sm:max-w-md sm:flex-none">
          <button className="icon-btn h-9 w-9 md:hidden" onClick={() => navigate('/')} aria-label={tr("Back")}>
            <BackIcon width={20} height={20} />
          </button>
          {searchOpen ? (
            <div className="relative flex-1 sm:w-80">
              <SearchIcon width={18} height={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input autoFocus value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={tr("Search messages")}
                onKeyDown={(e) => e.key === 'Escape' && closeSearch()}
                className="w-full rounded-full bg-transparent py-2 pl-10 pr-3 outline-none" />
            </div>
          ) : (
            <button className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full text-left"
              onClick={() => (isGroup || isChannel ? setModal({ kind: 'group' }) : chat.peer && setModal({ kind: 'user', id: chat.peer.id }))}>
              <Avatar id={chat.id} name={chat.title} url={chat.avatar_url} size={40} group={isGroup} saved={chat.is_saved} />
              <div className="min-w-0">
                <p className={`flex items-center gap-1 truncate font-semibold leading-tight ${isSecret ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{isSecret && <LockIcon width={14} height={14} className="shrink-0" data-testid="secret-lock" />}{chat.title}{isBirthdayToday(chat.peer?.birthday) && ' 🎂'}</p>
                <p className={`truncate text-[13px] ${statusAccent ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>{status}</p>
              </div>
            </button>
          )}
        </div>
        <div className="flex-1 max-sm:hidden" />
        <div className="pointer-events-auto flex items-center rounded-full border border-slate-200/80 bg-white/90 p-1 shadow-sm backdrop-blur dark:border-night-600 dark:bg-night-800/90">
          {canCall && !searchOpen && (
            <>
              <button className="icon-btn h-10 w-10" aria-label={tr("Voice call")} title={tr("Call")}
                onClick={() => void startCall(chat.id, { ...chat.peer!, display_name: chat.title }, false)}>
                <PhoneIcon width={20} height={20} />
              </button>
              <button className="icon-btn h-10 w-10" aria-label={tr("Video call")} title={tr("Video call")}
                onClick={() => void startCall(chat.id, { ...chat.peer!, display_name: chat.title }, true)}>
                <VideoIcon width={21} height={21} />
              </button>
            </>
          )}
          {!isSecret && <button className="icon-btn h-10 w-10" onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
            aria-label={searchOpen ? tr("Close search") : tr("Search in chat")}>
            {searchOpen ? <CloseIcon width={20} height={20} /> : <SearchIcon width={20} height={20} />}
          </button>}
          {isSecret && chat.secret?.state === 'active' && (
            <button className="icon-btn h-10 w-10" onClick={() => setKeyOpen(true)} aria-label={tr("Encryption key")} title={tr("Encryption key")}>
              <KeyIcon width={20} height={20} />
            </button>
          )}
          {canGroupCall && !searchOpen && (
            <button className="icon-btn h-10 w-10" aria-label={gcRoom?.active ? tr("Join group call") : tr("Start group call")}
              title={gcRoom?.active ? tr("Join voice chat") : tr("Start voice chat")} onClick={() => void joinGroupCall(chat.id, false)}>
              <PhoneIcon width={20} height={20} />
            </button>
          )}
          {!searchOpen && !chat.is_saved && (
            <div className="relative">
              <button className="icon-btn h-10 w-10" aria-label={tr("More actions")} onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v) }}>
                <MoreVerticalIcon width={20} height={20} />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-12 z-30 w-56 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
                  onClick={(e) => e.stopPropagation()}>
                  {isSecret ? (
                    <>
                      {chat.secret?.state === 'active' && (
                        <button className="menu-item" onClick={() => { setMenuOpen(false); setKeyOpen(true) }}>
                          <KeyIcon width={18} height={18} /> {tr("Encryption key")}
                        </button>
                      )}
                      <button className="menu-item text-red-500" data-testid="secret-delete" onClick={() => { setMenuOpen(false); void deleteSecret() }}>
                        <LockIcon width={18} height={18} /> {tr("Delete secret chat")}
                      </button>
                    </>
                  ) : (
                    <ChatActionsMenu chat={chat} onClose={() => setMenuOpen(false)} onScheduled={canPost ? () => setScheduledOpen(true) : undefined} />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {canGroupCall && gcRoom?.active && gcChat !== chat.id && (
        <div className="absolute inset-x-0 top-[60px] z-[11] flex justify-center">
          <button onClick={() => void joinGroupCall(chat.id, false)} data-testid="gc-join-bar"
            className="flex items-center gap-2 rounded-full bg-emerald-500 px-4 py-1.5 text-sm font-semibold text-white shadow-md hover:bg-emerald-600">
            {tr("🎙 Voice chat ·")} {gcRoom.participants.length} {gcRoom.participants.length === 1 ? 'participant' : 'participants'} {tr("· Join")}
          </button>
        </div>
      )}
      {isForum && (
        <div className={`absolute inset-x-0 z-[9] ${pinned ? 'top-[112px]' : 'top-[60px]'}`}>
          <TopicsBar chat={chat} topics={topics} active={topic} onSelect={setTopic} />
        </div>
      )}
      {pinned && (
        <div className="absolute left-2 right-2 top-[64px] z-[9] sm:left-3 sm:right-auto sm:w-[28rem]">
          <div className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/95 py-1.5 pl-3 pr-1 shadow-sm backdrop-blur dark:border-night-600 dark:bg-night-800/95">
            <PinIcon width={18} height={18} className="shrink-0 text-brand-500" />
            <button className="min-w-0 flex-1 border-l-2 border-brand-500 pl-2 text-left" onClick={() => void jumpTo(pinned.id)}>
              <span className="block text-[13px] font-medium text-brand-500">{tr("Pinned message")}</span>
              <span className="block truncate text-sm">{messagePreview(pinned)}</span>
            </button>
            {canPin && (
              <button className="icon-btn h-8 w-8" aria-label={tr("Unpin message")}
                onClick={() => void pin({ id: pinned.id, chat_id: chat.id } as Message, false)}>
                <CloseIcon width={16} height={16} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search results */}
      {searchOpen && searchQuery.trim() && (
        <div className="scroll-thin absolute left-2 right-2 top-[68px] z-20 max-h-[50%] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-night-600 dark:bg-night-800 sm:left-3 sm:right-auto sm:w-[28rem]">
          {searching && <div className="flex justify-center py-4"><Spinner className="h-5 w-5 text-brand-500" /></div>}
          {!searching && searchResults?.length === 0 && <p className="px-4 py-4 text-sm text-slate-500">{tr("No messages found")}</p>}
          {!searching &&
            searchResults?.map((m) => (
              <button key={m.id} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
                onClick={() => { closeSearch(); void jumpTo(m.id) }}>
                <Avatar id={m.sender?.id ?? 0} name={m.sender?.display_name ?? '?'} url={m.sender?.avatar_url} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium">{m.sender?.display_name ?? tr("Deleted account")}</span>
                    <span className="shrink-0 text-xs text-slate-400">
                      {formatDateSeparator(m.created_at)} {formatTime(m.created_at)}
                    </span>
                  </div>
                  <p className="truncate text-sm text-slate-500 dark:text-slate-400">{messagePreview(m)}</p>
                </div>
              </button>
            ))}
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} onScroll={onScroll} className={`scroll-thin flex-1 overflow-y-auto overflow-x-hidden pb-2 ${pinned ? (isForum ? 'pt-[160px]' : 'pt-[124px]') : isForum ? 'pt-[108px]' : 'pt-[72px]'}`}>
        <div className="mx-auto flex max-w-3xl flex-col gap-0.5">
          {state.loading && state.loaded && (
            <div className="flex justify-center py-2"><Spinner className="h-5 w-5 text-white" /></div>
          )}
          {!state.loaded && !loadError && (
            <div className="flex justify-center py-10"><Spinner className="h-7 w-7 text-white" /></div>
          )}
          {loadError && (
            <div className="flex justify-center py-6">
              <span className="rounded-full bg-red-500/80 px-4 py-1.5 text-sm text-white">{loadError}</span>
            </div>
          )}
          {state.loaded && items.length === 0 && isBotChat && (
            <div className="flex justify-center py-16" data-testid="bot-intro">
              <div className="max-w-sm rounded-2xl bg-white/95 px-5 py-4 text-[15px] shadow-sm dark:bg-night-800/95">
                <p className="mb-1 font-semibold">{tr("What can this bot do?")}</p>
                {botInfo === null ? <Spinner className="h-4 w-4 text-brand-500" /> : (
                  <p className="whitespace-pre-wrap text-slate-600 dark:text-slate-300">
                    {botInfo.description || botInfo.about || tr("This bot has no description yet. Press Start to talk to it.")}
                  </p>
                )}
              </div>
            </div>
          )}
          {isSecret && state.loaded && items.length === 0 && <SecretIntro chat={chat} />}
          {state.loaded && items.length === 0 && !isBotChat && !isSecret && (
            <div className="flex justify-center py-16">
              <span className="rounded-2xl bg-black/25 px-5 py-3 text-center text-sm text-white">
                {tr("No messages here yet.")}<br />{tr("Say hi! 👋")}
              </span>
            </div>
          )}
          {units.map(({ m, album }, i) => {
            const prev = units[i - 1]?.m
            const next = units[i + 1]?.m
            const newDay = !prev || !isSameDay(prev.created_at, m.created_at)
            const sameAsPrev =
              !!prev && !newDay && prev.sender_id === m.sender_id &&
              new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_GAP_MS
            const sameAsNext =
              !!next && isSameDay(next.created_at, m.created_at) && next.sender_id === m.sender_id &&
              new Date(next.created_at).getTime() - new Date(m.created_at).getTime() < GROUP_GAP_MS
            return (
              <Fragment key={m.id}>
                {newDay && (
                  <div className="pointer-events-none sticky top-0 z-[5] my-2 flex justify-center">
                    <span className="rounded-full bg-black/25 px-3 py-1 text-xs font-medium text-white backdrop-blur">
                      {formatDateSeparator(m.created_at)}
                    </span>
                  </div>
                )}
                {m.service ? (
                  <div className="my-2 flex justify-center" data-testid="service-message">
                    <span className="rounded-full bg-black/25 px-3 py-1 text-xs font-medium text-white backdrop-blur">
                      {serviceText(m.service, m.sender_id === myId ? 'You' : m.sender?.display_name ?? 'Someone')}
                    </span>
                  </div>
                ) : (
                <div className={sameAsPrev ? '' : 'mt-1.5'}>
                  <MessageBubble
                    message={m}
                    album={album}
                    selecting={!!selected}
                    selected={!!selected && (album ?? [m]).every((x) => selected.has(x.id))}
                    onToggleSelect={toggleSelect}
                    onStartSelect={startSelect}
                    mine={!isChannel && m.sender_id === myId}
                    canManage={isChannel ? chat.my_role === 'admin' : undefined}
                    canEdit={isSecret ? false : isChannel ? (m.sender_id === myId ? myRights.has('post_messages') : myRights.has('edit_messages')) : undefined}
                    canDelete={m.sender_id === myId || myRights.has('delete_messages')}
                    signature={isChannel && chat.signatures ? m.sender?.display_name : undefined}
                    channelColor={chat.color != null ? NAME_COLORS[chat.color]?.hex : undefined}
                    allowedReactions={chat.allowed_reactions}
                    onReport={chat.type !== 'private' && !isSecret ? setReporting : undefined}
                    canReply={canPost}
                    channelTitle={isChannel ? chat.title : undefined}
                    isGroup={isGroup}
                    showName={!sameAsPrev}
                    showAvatar={!sameAsNext}
                    read={m.id <= others}
                    highlighted={highlightId === m.id}
                    onReply={startReply}
                    onEdit={startEdit}
                    onDelete={deleteMessage}
                    onJump={jumpTo}
                    onOpenImage={setImageUrl}
                    onOpenSticker={setStickerId}
                    myId={myId}
                    canPin={canPin}
                    isPinned={chat.pinned_message?.id === m.id}
                    onReact={react}
                    onForward={isSecret ? undefined : forward}
                    onPin={pin}
                    onOpenUser={openUser}
                    onOpenComments={isChannel && chat.comments ? setCommentsFor : undefined}
                    topicLabel={isForum && topic === 'all' && m.topic_id ? topics.find((t) => t.id === m.topic_id)?.title : undefined}
                  />
                </div>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>

      {showScrollDown && (
        <button
          className="absolute bottom-24 right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-600 shadow-lg dark:bg-night-700 dark:text-slate-300"
          onClick={() => scrollToBottom(true)}
          aria-label={tr("Scroll to bottom")}
        >
          <ChevronDownIcon />
          {chat.unread_count > 0 && (
            <span className="absolute -top-2 rounded-full bg-brand-500 px-1.5 text-xs font-semibold text-white">{chat.unread_count}</span>
          )}
        </button>
      )}

      {commentsFor && <CommentsPanel chat={chat} post={commentsFor} onClose={() => setCommentsFor(null)} />}
      {scheduledCount > 0 && canPost && !chat.blocked && !isSecret && (
        <div className="relative z-10 flex justify-center pb-1">
          <button onClick={() => setScheduledOpen(true)}
            className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-sm font-medium text-brand-500 shadow-sm dark:bg-night-800/90">
            <ClockIcon width={15} height={15} /> {scheduledCount} {tr("scheduled")} {scheduledCount === 1 ? 'message' : 'messages'}
          </button>
        </div>
      )}
      {scheduledOpen && <ScheduledModal chatId={chatId} onClose={() => setScheduledOpen(false)} />}
      {chat.blocked ? (
        <div className="relative z-10 flex justify-center p-3">
          <button onClick={() => void blocksApi.unblock(chat.peer!.id)}
            className="rounded-full bg-white/95 px-6 py-2.5 font-semibold text-red-500 shadow-sm hover:bg-white dark:bg-night-800/95">
            {tr("Unblock")} {chat.title}
          </button>
        </div>
      ) : topicClosed ? (
        <div className="relative z-10 flex justify-center p-3">
          <span className="rounded-full bg-white/95 px-6 py-2.5 font-medium text-slate-500 shadow-sm dark:bg-night-800/95">{tr("🔒 This topic is closed")}</span>
        </div>
      ) : isBotChat && state.loaded && state.items.length === 0 ? (
        <div className="relative z-10 flex justify-center p-3">
          <button onClick={() => void startBot()} disabled={starting}
            className="w-full max-w-md rounded-2xl bg-white/95 px-6 py-3 font-semibold uppercase tracking-wide text-brand-500 shadow-sm hover:bg-white dark:bg-night-800/95">
            {starting ? <Spinner className="mx-auto h-5 w-5" /> : tr("Start")}
          </button>
        </div>
      ) : chat.type === 'private' && !chat.is_saved && !chat.peer ? (
        <div className="relative z-10 flex justify-center p-3" data-testid="deleted-peer">
          <span className="rounded-full bg-white/95 px-6 py-2.5 text-sm text-slate-500 shadow-sm dark:bg-night-800/95">
            {tr("This account was deleted")}
          </span>
        </div>
      ) : isSecret && chat.secret?.state !== 'active' ? (
        <SecretBar chat={chat} />
      ) : !canPost ? (
        <div className="relative z-10 flex justify-center p-3">
          <button onClick={() => setModal({ kind: 'group' })}
            className="rounded-full bg-white/95 px-6 py-2.5 font-semibold text-brand-500 shadow-sm hover:bg-white dark:bg-night-800/95">
            {tr("📢 Channel info")}
          </button>
        </div>
      ) : (
      <MessageInput
        chatId={chatId}
        replyTo={replyTo}
        editing={editing}
        droppedFile={droppedFile}
        onClearReply={() => setReplyTo(null)}
        onClearEdit={() => setEditing(null)}
        onDroppedFileTaken={() => setDroppedFile(null)}
        onSent={() => {
          stickToBottom.current = true
        }}
      />
      )}

      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-4 border-dashed border-brand-500 bg-white/80 text-lg font-semibold text-brand-500 dark:bg-night-800/80">
          {tr("Drop file to send")}
        </div>
      )}

      {imageUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4" onClick={() => setImageUrl(null)}>
          <button className="absolute right-4 top-4 text-white" aria-label={tr("Close")}><CloseIcon width={28} height={28} /></button>
          <img src={imageUrl} alt="" className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}

      {forwarding && <ForwardModal messageIds={forwarding} onClose={() => setForwarding(null)} />}
      {stickerId !== null && <StickerSetModal stickerId={stickerId} onClose={() => setStickerId(null)} />}
      {modal?.kind === 'user' && <ProfileModal userId={modal.id} onClose={() => setModal(null)} />}
      {modal?.kind === 'group' && <GroupInfoModal chat={chat} onClose={() => setModal(null)} onSearch={() => setSearchOpen(true)} />}
      {keyOpen && <EncryptionKeyModal chat={chat} onClose={() => setKeyOpen(false)} />}
      {reporting && <ReportModal chatId={chat.id} messageIds={albumIds(reporting)} what={tr("message")} onClose={() => setReporting(null)} />}
    </div>
  )
}
