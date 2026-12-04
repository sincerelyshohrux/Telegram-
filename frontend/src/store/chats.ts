import { create } from 'zustand'
import { chatsApi } from '../api'
import type { Chat, Message, Presence, ReadReceipt, User } from '../types'
import { decryptChats, deviceKeyId, setChatLookup } from '../utils/secret'

/** Secret chats already checked to belong to this device */
const secretHere = new Set<number>()
/** Chats deleted/left in this tab: an open window shouldn't try to reload them */
export const goneChats = new Set<number>()

interface TypingEntry {
  name: string
  timer: ReturnType<typeof setTimeout>
}

interface ChatsState {
  chats: Chat[]
  loaded: boolean
  presence: Record<number, { is_online: boolean; last_seen_at: string | null }>
  typing: Record<number, Record<number, TypingEntry>>

  fetch: () => Promise<void>
  ensureChat: (chatId: number) => Promise<Chat | null>
  upsert: (chat: Chat) => void
  remove: (chatId: number) => void
  setDraft: (chatId: number, draft: Chat['draft']) => void
  onMessage: (msg: Message, myId: number, isViewing: boolean) => void
  onMessageEdited: (msg: Message) => void
  onMessageDeleted: (chatId: number, messageId: number) => void
  onRead: (receipt: ReadReceipt, myId: number) => void
  setPresence: (p: Presence) => void
  updateUser: (user: User) => void
  setTyping: (chatId: number, userId: number, name: string) => void
  clearTyping: (chatId: number, userId: number) => void
  reset: () => void
}

const TYPING_TTL = 5000

function sortChats(chats: Chat[]): Chat[] {
  const key = (c: Chat) => new Date(c.last_message?.created_at ?? c.created_at).getTime()
  return [...chats].sort((a, b) => key(b) - key(a))
}

function presenceFromChats(chats: Chat[]) {
  const presence: ChatsState['presence'] = {}
  for (const c of chats) {
    for (const m of c.members) {
      presence[m.user.id] = { is_online: m.user.is_online, last_seen_at: m.user.last_seen_at }
    }
  }
  return presence
}

const pendingFetches = new Map<number, Promise<Chat | null>>()


export const useChatsStore = create<ChatsState>((set, get) => ({
  chats: [],
  loaded: false,
  presence: {},
  typing: {},

  fetch: async () => {
    const chats = await chatsApi.list()
    set((s) => ({
      chats: sortChats(chats),
      loaded: true,
      presence: { ...s.presence, ...presenceFromChats(chats) },
    }))
  },

  ensureChat: async (chatId) => {
    const existing = get().chats.find((c) => c.id === chatId)
    if (existing) return existing
    let p = pendingFetches.get(chatId)
    if (!p) {
      p = chatsApi
        .get(chatId)
        .then((chat) => {
          get().upsert(chat)
          return chat
        })
        .catch(() => null)
        .finally(() => pendingFetches.delete(chatId))
      pendingFetches.set(chatId, p)
    }
    return p
  },

  setDraft: (chatId, draft) =>
    set((s) => ({ chats: s.chats.map((c) => (c.id === chatId ? { ...c, draft } : c)) })),

  upsert: (chat) => {
    if (chat.type === 'secret' && !secretHere.has(chat.id) && !(chat.secret?.state === 'pending' && !chat.secret.is_initiator)) {
      // A secret chat lives on one device only: other devices of the same account drop it
      void deviceKeyId().then((mine) => {
        if (chat.secret?.my_key_id === mine) {
          secretHere.add(chat.id)
          get().upsert(chat)
        } else {
          get().remove(chat.id)
        }
      }).catch(() => get().remove(chat.id))
      return
    }
    if (chat.type === 'secret' && chat.last_message?.encrypted && !chat.last_message.decrypted) {
      void decryptChats([chat]).then(([c]) => get().upsert(c))
      return
    }
    goneChats.delete(chat.id)
    set((s) => {
      const others = s.chats.filter((c) => c.id !== chat.id)
      return {
        chats: sortChats([...others, chat]),
        presence: { ...s.presence, ...presenceFromChats([chat]) },
      }
    })
  },

  remove: (chatId) => {
    goneChats.add(chatId)
    set((s) => ({ chats: s.chats.filter((c) => c.id !== chatId) }))
  },

  onMessage: (msg, myId, isViewing) =>
    set((s) => {
      if (msg.thread_root_id) return {} // channel comments don't change the chat list
      const chat = s.chats.find((c) => c.id === msg.chat_id)
      if (!chat) return {}
      const mine = msg.sender_id === myId
      const isNewer = !chat.last_message || msg.id > chat.last_message.id
      const updated: Chat = {
        ...chat,
        last_message: isNewer ? msg : chat.last_message,
        unread_count: !mine && !isViewing ? chat.unread_count + 1 : chat.unread_count,
        archived: mine ? chat.archived : false,
        last_read_message_id: mine ? Math.max(msg.id, chat.last_read_message_id ?? 0) : chat.last_read_message_id,
      }
      return { chats: sortChats(s.chats.map((c) => (c.id === chat.id ? updated : c))) }
    }),

  onMessageEdited: (msg) =>
    set((s) => ({
      chats: s.chats.map((c) =>
        c.id === msg.chat_id && c.last_message?.id === msg.id ? { ...c, last_message: msg } : c,
      ),
    })),

  onMessageDeleted: (chatId) => {
    // The last message or unread count may have changed: reload this chat from the server
    const chat = get().chats.find((c) => c.id === chatId)
    if (!chat) return
    chatsApi
      .get(chatId)
      .then((fresh) => get().upsert(fresh))
      .catch(() => undefined)
  },

  onRead: (r, myId) =>
    set((s) => ({
      chats: s.chats.map((c) => {
        if (c.id !== r.chat_id) return c
        if (r.user_id === myId) {
          return { ...c, last_read_message_id: r.last_read_message_id, unread_count: r.unread_count }
        }
        return { ...c, others_read_up_to: Math.max(c.others_read_up_to ?? 0, r.last_read_message_id) }
      }),
    })),

  setPresence: (p) =>
    set((s) => ({
      presence: { ...s.presence, [p.user_id]: { is_online: p.is_online, last_seen_at: p.last_seen_at } },
    })),

  updateUser: (user) =>
    set((s) => ({
      chats: s.chats.map((c) => {
        if (!c.members.some((m) => m.user.id === user.id)) return c
        const members = c.members.map((m) => (m.user.id === user.id ? { ...m, user } : m))
        if (c.type === 'private' && c.peer?.id === user.id) {
          return { ...c, members, peer: user, title: user.display_name, avatar_url: user.avatar_url }
        }
        return { ...c, members }
      }),
    })),

  setTyping: (chatId, userId, name) => {
    const prev = get().typing[chatId]?.[userId]
    if (prev) clearTimeout(prev.timer)
    const timer = setTimeout(() => get().clearTyping(chatId, userId), TYPING_TTL)
    set((s) => ({ typing: { ...s.typing, [chatId]: { ...s.typing[chatId], [userId]: { name, timer } } } }))
  },

  clearTyping: (chatId, userId) =>
    set((s) => {
      const entry = s.typing[chatId]?.[userId]
      if (!entry) return {}
      clearTimeout(entry.timer)
      const forChat = { ...s.typing[chatId] }
      delete forChat[userId]
      return { typing: { ...s.typing, [chatId]: forChat } }
    }),

  reset: () => set({ chats: [], loaded: false, presence: {}, typing: {} }),
}))

/** Names of people currently typing in a chat. */
export function typingNames(typing: ChatsState['typing'], chatId: number): string[] {
  return Object.values(typing[chatId] ?? {}).map((t) => t.name)
}

setChatLookup((id) => useChatsStore.getState().chats.find((c) => c.id === id))
