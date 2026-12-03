import { create } from 'zustand'
import { stickersApi } from '../api'
import type { StickerItem, StickerSet } from '../types'

const RECENT_KEY = 'chatgram-recent-stickers'

function loadRecent(): StickerItem[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') as StickerItem[]
  } catch {
    return []
  }
}

interface StickersState {
  sets: StickerSet[]
  loaded: boolean
  recent: StickerItem[]
  fetch: () => Promise<void>
  upsertSet: (set: StickerSet) => void
  removeSet: (id: number) => void
  markUsed: (s: StickerItem) => void
}

export const useStickersStore = create<StickersState>((set, get) => ({
  sets: [],
  loaded: false,
  recent: loadRecent(),
  fetch: async () => set({ sets: await stickersApi.mySets(), loaded: true }),
  upsertSet: (s) =>
    set((st) => {
      const exists = st.sets.some((x) => x.id === s.id)
      if (!s.installed) return { sets: st.sets.filter((x) => x.id !== s.id) }
      return { sets: exists ? st.sets.map((x) => (x.id === s.id ? s : x)) : [...st.sets, s] }
    }),
  removeSet: (id) => set((st) => ({ sets: st.sets.filter((x) => x.id !== id) })),
  markUsed: (s) => {
    const recent = [s, ...get().recent.filter((x) => x.id !== s.id)].slice(0, 20)
    set({ recent })
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
    } catch {
      /* ignore */
    }
  },
}))
