import { create } from 'zustand'
import { foldersApi } from '../api'
import type { Chat, ChatFolder } from '../types'

interface FoldersState {
  folders: ChatFolder[]
  loaded: boolean
  fetch: () => Promise<void>
  setAll: (folders: ChatFolder[]) => void
  reset: () => void
}

export const useFoldersStore = create<FoldersState>((set) => ({
  folders: [],
  loaded: false,
  fetch: async () => set({ folders: await foldersApi.list(), loaded: true }),
  setAll: (folders) => set({ folders: [...folders].sort((a, b) => a.position - b.position), loaded: true }),
  reset: () => set({ folders: [], loaded: false }),
}))

/** Does a chat belong to a folder? (rules + hand-picked chats) */
export function chatInFolder(chat: Chat, folder: ChatFolder): boolean {
  if (folder.chat_ids.includes(chat.id)) return !folder.exclude_read || chat.unread_count > 0
  if (folder.excluded_chat_ids?.includes(chat.id)) return false
  const included =
    (folder.include_private && chat.type === 'private') ||
    (folder.include_groups && chat.type === 'group') ||
    (folder.include_channels && chat.type === 'channel')
  if (!included) return false
  return !folder.exclude_read || chat.unread_count > 0
}

/** Built-in "Unread" tab id */
export const UNREAD_FOLDER = -1

export function filterChats(chats: Chat[], folderId: number | null, folders: ChatFolder[]): Chat[] {
  if (folderId === null) return chats
  if (folderId === UNREAD_FOLDER) return chats.filter((c) => c.unread_count > 0)
  const folder = folders.find((f) => f.id === folderId)
  return folder ? chats.filter((c) => chatInFolder(c, folder)) : chats
}
