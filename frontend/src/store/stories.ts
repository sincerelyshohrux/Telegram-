import { create } from 'zustand'
import { storiesApi } from '../api'
import type { StoryGroup } from '../types'

interface StoriesState {
  groups: StoryGroup[]
  /** Open viewer: index into `groups` and the story inside it */
  viewer: { userId: number; index: number } | null
  cameraOpen: boolean
  fetch: () => Promise<void>
  open: (userId: number, startAtUnseen?: boolean) => void
  close: () => void
  setIndex: (userId: number, index: number) => void
  markSeen: (storyId: number) => void
  setViews: (storyId: number, count: number) => void
  setReaction: (storyId: number, emoji: string | null) => void
  removeStory: (storyId: number) => void
  setCamera: (open: boolean) => void
  reset: () => void
}

let fetchTimer: ReturnType<typeof setTimeout> | undefined

export const useStoriesStore = create<StoriesState>((set, get) => ({
  groups: [],
  viewer: null,
  cameraOpen: false,
  fetch: async () => {
    const groups = await storiesApi.feed()
    // keep the open viewer's group even if it has just expired
    set({ groups })
  },
  open: (userId, startAtUnseen = true) => {
    const g = get().groups.find((x) => x.user.id === userId)
    if (!g || g.stories.length === 0) return
    const first = startAtUnseen ? g.stories.findIndex((s) => !s.seen) : 0
    set({ viewer: { userId, index: Math.max(0, first) } })
  },
  close: () => set({ viewer: null }),
  setIndex: (userId, index) => set({ viewer: { userId, index } }),
  markSeen: (storyId) =>
    set((s) => ({
      groups: s.groups.map((g) => {
        if (!g.stories.some((x) => x.id === storyId)) return g
        const stories = g.stories.map((x) => (x.id === storyId ? { ...x, seen: true } : x))
        return { ...g, stories, has_unseen: stories.some((x) => !x.seen) }
      }),
    })),
  setViews: (storyId, count) =>
    set((s) => ({
      groups: s.groups.map((g) => ({
        ...g,
        stories: g.stories.map((x) => (x.id === storyId ? { ...x, views_count: count } : x)),
      })),
    })),
  setReaction: (storyId, emoji) =>
    set((s) => ({
      groups: s.groups.map((g) => ({
        ...g,
        stories: g.stories.map((x) => (x.id === storyId ? { ...x, my_reaction: emoji } : x)),
      })),
    })),
  removeStory: (storyId) =>
    set((s) => ({
      groups: s.groups
        .map((g) => ({ ...g, stories: g.stories.filter((x) => x.id !== storyId) }))
        .filter((g) => g.stories.length > 0),
    })),
  setCamera: (cameraOpen) => set({ cameraOpen }),
  reset: () => set({ groups: [], viewer: null, cameraOpen: false }),
}))

/** Debounced refetch used by WebSocket events. */
export function refetchStories() {
  clearTimeout(fetchTimer)
  fetchTimer = setTimeout(() => void useStoriesStore.getState().fetch().catch(() => undefined), 300)
}
