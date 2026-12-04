import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, messagesApi, storiesApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useAuthStore } from '../../store/auth'
import { useChatsStore } from '../../store/chats'
import { useStoriesStore } from '../../store/stories'
import { useUiStore } from '../../store/ui'
import type { StoryViewer as Viewer } from '../../types'
import { formatAgo, formatTime } from '../../utils/format'
import Avatar from '../Avatar'
import { BackIcon, ChevronRightIcon, CloseIcon, EyeIcon, SendIcon, TrashIcon } from '../Icons'
import { tr } from '../../i18n'

const IMAGE_MS = 6000
const STORY_REACTIONS = ['❤️', '🔥', '😂', '😮', '😢', '👏']

/** Full-screen story player with progress bars, tap navigation, replies, reactions and viewers. */
export default function StoryViewer() {
  const me = useAuthStore((s) => s.user)
  const { groups, viewer, close, setIndex, markSeen, setReaction, removeStory } = useStoriesStore()
  const navigate = useNavigate()
  const group = viewer ? groups.find((g) => g.user.id === viewer.userId) : undefined
  const story = group?.stories[viewer?.index ?? 0]
  const own = !!story && story.user_id === me?.id

  const [progress, setProgress] = useState(0)
  const [held, setHeld] = useState(false)
  const [reply, setReply] = useState('')
  const [replyFocused, setReplyFocused] = useState(false)
  const [viewers, setViewers] = useState<Viewer[] | null>(null)
  const [mediaReady, setMediaReady] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const paused = held || replyFocused || viewers !== null || !mediaReady

  const go = useCallback(
    (dir: 1 | -1) => {
      if (!viewer || !group) return
      const next = viewer.index + dir
      if (next >= 0 && next < group.stories.length) return setIndex(group.user.id, next)
      const gi = groups.findIndex((g) => g.user.id === group.user.id)
      const ng = groups[gi + dir]
      if (!ng) return dir === 1 ? close() : setIndex(group.user.id, 0)
      setIndex(ng.user.id, dir === 1 ? Math.max(0, ng.stories.findIndex((s) => !s.seen)) : ng.stories.length - 1)
    },
    [viewer, group, groups, setIndex, close],
  )

  // The group disappeared (all stories deleted / expired)
  useEffect(() => {
    if (viewer && !story) close()
  }, [viewer, story, close])

  // Mark as seen
  useEffect(() => {
    setProgress(0)
    setMediaReady(false)
    setViewers(null)
    if (!story) return
    if (!story.seen && !own) {
      markSeen(story.id)
      void storiesApi.view(story.id).catch(() => undefined)
    }
  }, [story?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Progress timer for photos
  useEffect(() => {
    if (!story || story.kind !== 'image' || paused) return
    let last = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const dt = now - last
      last = now
      setProgress((p) => {
        const np = p + dt / IMAGE_MS
        if (np >= 1) {
          queueMicrotask(() => go(1))
          return 1
        }
        return np
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [story, paused, go])

  // Pause / resume videos
  useEffect(() => {
    const v = videoRef.current
    if (!v || story?.kind !== 'video') return
    if (paused && mediaReady) v.pause()
    else if (!paused) v.play().catch(() => {
      v.muted = true
      void v.play().catch(() => undefined)
    })
  }, [paused, mediaReady, story])

  useEffect(() => {
    if (!viewer) return
    const onKey = (e: KeyboardEvent) => {
      if (replyFocused) return
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewer, go, close, replyFocused])

  if (!viewer || !group || !story) return null

  const openViewers = async () => {
    setViewers([])
    try {
      setViewers(await storiesApi.viewers(story.id))
    } catch {
      setViewers(null)
    }
  }

  const remove = async () => {
    if (!window.confirm('Delete this story?')) return
    await storiesApi.remove(story.id)
    removeStory(story.id)
  }

  const react = async (emoji: string) => {
    const next = story.my_reaction === emoji ? null : emoji
    setReaction(story.id, next)
    await storiesApi.react(story.id, next).catch(() => undefined)
  }

  const sendReply = async () => {
    const text = reply.trim()
    if (!text) return
    try {
      const chat = await chatsApi.openPrivate(group.user.id)
      useChatsStore.getState().upsert(chat)
      await messagesApi.send(chat.id, `↩️ Reply to story: ${text}`)
      setReply('')
      ;(document.activeElement as HTMLElement | null)?.blur()
      useUiStore.getState().pushToast('Message sent', `Your reply was sent to ${group.user.display_name}.`, 3000)
    } catch (e) {
      useUiStore.getState().pushToast('Could not send', errorMessage(e, 'Try again'), 4000)
    }
  }

  const openChat = async () => {
    const chat = await chatsApi.openPrivate(group.user.id)
    useChatsStore.getState().upsert(chat)
    close()
    useUiStore.getState().setLeftTab('chats')
    navigate(`/c/${chat.id}`)
  }

  return (
    <div className="fixed inset-0 z-[56] flex items-center justify-center bg-black/95" data-testid="story-viewer">
      <button aria-label={tr("Close stories")} onClick={close} className="absolute right-4 top-4 z-20 text-white/80 hover:text-white">
        <CloseIcon width={28} height={28} />
      </button>
      <button aria-label={tr("Previous story")} onClick={() => go(-1)}
        className="absolute left-[calc(50%-290px)] top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 md:flex">
        <BackIcon width={24} height={24} />
      </button>
      <button aria-label={tr("Next story")} onClick={() => go(1)}
        className="absolute right-[calc(50%-290px)] top-1/2 z-20 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 md:flex">
        <ChevronRightIcon width={24} height={24} />
      </button>

      <div className="relative flex h-full max-h-[900px] w-full max-w-[460px] flex-col overflow-hidden bg-black text-white md:h-[92vh] md:rounded-2xl">
        {/* progress bars */}
        <div className="absolute inset-x-0 top-0 z-10 flex gap-1 px-3 pt-3">
          {group.stories.map((s, i) => (
            <div key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
              <div className="h-full bg-white"
                style={{ width: `${i < viewer.index ? 100 : i === viewer.index ? Math.min(100, progress * 100) : 0}%` }} />
            </div>
          ))}
        </div>
        {/* header */}
        <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-3 bg-gradient-to-b from-black/60 to-transparent px-3 pb-6 pt-6">
          <button className="flex min-w-0 items-center gap-3 text-left" onClick={() => !own && void openChat()}>
            <Avatar id={group.user.id} name={group.user.display_name} url={group.user.avatar_url} size={38} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{own ? tr("My Story") : group.user.display_name}</p>
              <p className="text-xs text-white/70" title={formatTime(story.created_at)}>{formatAgo(story.created_at)}</p>
            </div>
          </button>
          <div className="flex-1" />
          {own && (
            <button aria-label={tr("Delete story")} onClick={() => void remove()} className="rounded-full p-2 hover:bg-white/10">
              <TrashIcon width={20} height={20} />
            </button>
          )}
        </div>

        {/* media + tap zones */}
        <div className="relative min-h-0 flex-1"
          onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerLeave={() => setHeld(false)}>
          {story.kind === 'image' ? (
            <img key={story.id} src={story.url} alt="" className="absolute inset-0 h-full w-full object-contain" draggable={false}
              onLoad={() => setMediaReady(true)} onError={() => setMediaReady(true)} />
          ) : (
            <video key={story.id} ref={videoRef} src={story.url} playsInline autoPlay className="absolute inset-0 h-full w-full object-contain"
              onLoadedData={() => setMediaReady(true)} onError={() => setMediaReady(true)}
              onTimeUpdate={(e) => {
                const v = e.currentTarget
                if (v.duration) setProgress(v.currentTime / v.duration)
              }}
              onEnded={() => go(1)} />
          )}
          <button aria-hidden tabIndex={-1} className="absolute inset-y-0 left-0 w-1/3" onClick={() => go(-1)} />
          <button aria-hidden tabIndex={-1} className="absolute inset-y-0 right-0 w-1/3" onClick={() => go(1)} />
          {story.caption && (
            <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-4 pb-4 pt-10 text-center text-[15px]">
              {story.caption}
            </p>
          )}
        </div>

        {/* footer */}
        {own ? (
          <div className="flex items-center justify-center p-3">
            <button onClick={() => void openViewers()} data-testid="story-views"
              className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-medium hover:bg-white/20">
              <EyeIcon width={18} height={18} /> {story.views_count ?? 0} {story.views_count === 1 ? 'view' : 'views'}
            </button>
          </div>
        ) : (
          <div className="space-y-2 p-3">
            {!replyFocused && (
              <div className="flex justify-center gap-2">
                {STORY_REACTIONS.map((e) => (
                  <button key={e} aria-label={`React ${e}`} onClick={() => void react(e)}
                    className={`rounded-full px-2 py-1 text-2xl transition hover:scale-110 ${story.my_reaction === e ? 'bg-white/25' : ''}`}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder={tr("Reply privately…")}
                onFocus={() => setReplyFocused(true)} onBlur={() => setReplyFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void sendReply()
                  if (e.key === 'Escape') (e.target as HTMLInputElement).blur()
                }}
                className="flex-1 rounded-full border border-white/30 bg-transparent px-4 py-2.5 outline-none placeholder:text-white/60 focus:border-white" />
              {reply.trim() && (
                <button aria-label={tr("Send reply")} onMouseDown={(e) => e.preventDefault()} onClick={() => void sendReply()}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500">
                  <SendIcon width={20} height={20} />
                </button>
              )}
            </div>
          </div>
        )}

        {viewers !== null && (
          <div className="absolute inset-x-0 bottom-0 z-20 max-h-[60%] overflow-y-auto rounded-t-2xl bg-night-800 p-3 shadow-2xl">
            <div className="mb-2 flex items-center justify-between px-1">
              <p className="font-semibold">{tr("Viewers")}</p>
              <button aria-label={tr("Close viewers")} onClick={() => setViewers(null)} className="text-white/70 hover:text-white">
                <CloseIcon width={20} height={20} />
              </button>
            </div>
            {viewers.length === 0 && <p className="px-1 py-6 text-center text-sm text-white/60">{tr("No views yet")}</p>}
            {viewers.map((v) => (
              <div key={v.user.id} className="flex items-center gap-3 rounded-xl px-1 py-1.5">
                <Avatar id={v.user.id} name={v.user.display_name} url={v.user.avatar_url} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{v.user.display_name}</p>
                  <p className="text-xs text-white/60">{formatAgo(v.viewed_at)}</p>
                </div>
                {v.reaction && <span className="text-xl">{v.reaction}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
