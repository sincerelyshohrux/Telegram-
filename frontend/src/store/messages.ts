import { create } from 'zustand'
import { messagesApi } from '../api'
import type { Poll, Message } from '../types'
import { decryptAll, decryptMessage } from '../utils/secret'

export interface ChatMessages {
  items: Message[] // oldest -> newest
  hasMore: boolean
  loading: boolean
  loaded: boolean
}

const EMPTY: ChatMessages = { items: [], hasMore: true, loading: false, loaded: false }
const PAGE_SIZE = 50

interface MessagesState {
  byChat: Record<number, ChatMessages>
  loadInitial: (chatId: number) => Promise<void>
  loadOlder: (chatId: number) => Promise<void>
  loadUntil: (chatId: number, messageId: number) => Promise<boolean>
  add: (msg: Message) => void
  update: (msg: Message) => void
  remove: (chatId: number, messageId: number) => void
  setReactions: (chatId: number, messageId: number, reactions: Message['reactions']) => void
  setPoll: (chatId: number, messageId: number, poll: Poll) => void
  merge: (chatId: number, msgs: Message[]) => void
  dropChat: (chatId: number) => void
  invalidateAll: () => void
  reset: () => void
}

function insertSorted(items: Message[], msg: Message): Message[] {
  if (items.some((m) => m.id === msg.id)) return items.map((m) => (m.id === msg.id ? msg : m))
  const next = [...items, msg]
  next.sort((a, b) => a.id - b.id)
  return next
}

export const useMessagesStore = create<MessagesState>((set, get) => {
  const patch = (chatId: number, p: Partial<ChatMessages>) =>
    set((s) => ({ byChat: { ...s.byChat, [chatId]: { ...(s.byChat[chatId] ?? EMPTY), ...p } } }))

  return {
    byChat: {},

    loadInitial: async (chatId) => {
      const cur = get().byChat[chatId]
      if (cur?.loaded || cur?.loading) return
      patch(chatId, { loading: true })
      try {
        const page = await messagesApi.history(chatId, null, PAGE_SIZE)
        page.items = await decryptAll(page.items)
        // Merge with anything that arrived over WebSocket meanwhile
        const live = get().byChat[chatId]?.items ?? []
        let items = page.items
        for (const m of live) items = insertSorted(items, m)
        patch(chatId, { items, hasMore: page.has_more, loaded: true, loading: false })
      } catch (e) {
        patch(chatId, { loading: false })
        throw e
      }
    },

    loadOlder: async (chatId) => {
      const cur = get().byChat[chatId]
      if (!cur || !cur.loaded || cur.loading || !cur.hasMore) return
      const oldest = cur.items[0]?.id
      patch(chatId, { loading: true })
      try {
        const page = await messagesApi.history(chatId, oldest, PAGE_SIZE)
        page.items = await decryptAll(page.items)
        const existing = get().byChat[chatId]?.items ?? []
        const ids = new Set(existing.map((m) => m.id))
        patch(chatId, {
          items: [...page.items.filter((m) => !ids.has(m.id)), ...existing],
          hasMore: page.has_more,
          loading: false,
        })
      } catch (e) {
        patch(chatId, { loading: false })
        throw e
      }
    },

    /** Load older pages until `messageId` is present (used to jump to search results). */
    loadUntil: async (chatId, messageId) => {
      for (let i = 0; i < 40; i++) {
        const cur = get().byChat[chatId]
        if (!cur) return false
        if (cur.items.some((m) => m.id === messageId)) return true
        if (!cur.hasMore) return false
        await get().loadOlder(chatId)
      }
      return false
    },

    add: (msg) => {
      if (msg.encrypted && !msg.decrypted) {
        void decryptMessage(msg).then((m) => get().add(m))
        return
      }
      const cur = get().byChat[msg.chat_id]
      if (!cur) return // chat never opened: it will load from the server
      let items = cur.items
      // A new comment bumps its post's counter
      if (msg.thread_root_id && !items.some((m) => m.id === msg.id)) {
        items = items.map((m) => (m.id === msg.thread_root_id ? { ...m, comments_count: (m.comments_count ?? 0) + 1 } : m))
      }
      patch(msg.chat_id, { items: insertSorted(items, msg) })
    },

    update: (msg) => {
      if (msg.encrypted && !msg.decrypted) {
        void decryptMessage(msg).then((m) => get().update(m))
        return
      }
      const cur = get().byChat[msg.chat_id]
      if (!cur) return
      patch(msg.chat_id, {
        items: cur.items.map((m) => {
          if (m.id === msg.id) return msg
          if (m.reply_to?.id === msg.id) {
            return { ...m, reply_to: { ...m.reply_to, text: msg.text } }
          }
          return m
        }),
      })
    },

    remove: (chatId, messageId) => {
      const cur = get().byChat[chatId]
      if (!cur) return
      patch(chatId, {
        items: cur.items
          .filter((m) => m.id !== messageId)
          .map((m) =>
            m.reply_to?.id === messageId
              ? { ...m, reply_to: { ...m.reply_to, deleted: true, text: '', sender_name: null } }
              : m,
          ),
      })
    },

    merge: (chatId, msgs) => {
      const cur = get().byChat[chatId]
      if (!cur) return
      let items = cur.items
      for (const m of msgs) items = insertSorted(items, m)
      patch(chatId, { items })
    },

    setPoll: (chatId, messageId, poll) => {
      const cur = get().byChat[chatId]
      if (!cur) return
      patch(chatId, { items: cur.items.map((m) => (m.id === messageId ? { ...m, poll } : m)) })
    },

    setReactions: (chatId, messageId, reactions) => {
      const cur = get().byChat[chatId]
      if (!cur) return
      patch(chatId, { items: cur.items.map((m) => (m.id === messageId ? { ...m, reactions } : m)) })
    },

    dropChat: (chatId) =>
      set((s) => {
        const byChat = { ...s.byChat }
        delete byChat[chatId]
        return { byChat }
      }),

    /** After a reconnect we may have missed events: force reload on next open. */
    invalidateAll: () => set({ byChat: {} }),

    reset: () => set({ byChat: {} }),
  }
})

export const emptyChatMessages = EMPTY

