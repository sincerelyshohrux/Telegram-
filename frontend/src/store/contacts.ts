import { create } from 'zustand'
import { contactsApi, type ContactInput } from '../api'
import type { Contact } from '../types'
import { useChatsStore } from './chats'

interface ContactsState {
  contacts: Contact[]
  loaded: boolean
  fetch: () => Promise<void>
  save: (data: ContactInput & { phone?: string; user_id?: number }) => Promise<Contact>
  update: (userId: number, data: ContactInput) => Promise<Contact>
  remove: (userId: number) => Promise<void>
  reset: () => void
}

/** Chat titles use your saved contact names (server side), so refresh them after edits. */
const refreshChats = () => void useChatsStore.getState().fetch().catch(() => undefined)

export const useContactsStore = create<ContactsState>((set) => ({
  contacts: [],
  loaded: false,
  fetch: async () => set({ contacts: await contactsApi.list(), loaded: true }),
  save: async (data) => {
    const c = await contactsApi.add(data)
    set((s) => ({ contacts: [...s.contacts.filter((x) => x.user.id !== c.user.id), c] }))
    refreshChats()
    return c
  },
  update: async (userId, data) => {
    const c = await contactsApi.update(userId, data)
    set((s) => ({ contacts: s.contacts.map((x) => (x.user.id === userId ? c : x)) }))
    refreshChats()
    return c
  },
  remove: async (userId) => {
    await contactsApi.remove(userId)
    set((s) => ({ contacts: s.contacts.filter((x) => x.user.id !== userId) }))
    refreshChats()
  },
  reset: () => set({ contacts: [], loaded: false }),
}))

export function contactName(c: Contact): string {
  return `${c.first_name} ${c.last_name}`.trim()
}
