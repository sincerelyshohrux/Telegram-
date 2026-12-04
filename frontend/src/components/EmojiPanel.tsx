import { useEffect, useRef, useState } from 'react'
import { gifsApi } from '../api'
import { useStickersStore } from '../store/stickers'
import { useUiStore } from '../store/ui'
import type { GifItem, StickerItem } from '../types'
import { EMOJI_CATEGORIES, pushRecentEmoji, recentEmoji } from '../utils/emoji'
import { GearIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

type Tab = 'emoji' | 'stickers' | 'gifs'

/** Emoji & sticker picker shown above the message box. */
export default function EmojiPanel({ onEmoji, onSticker, onGif, onClose }: {
  onEmoji: (e: string) => void
  /** Leave out (with onGif) for an emoji-only panel, e.g. secret chats */
  onSticker?: (s: StickerItem) => void
  onGif?: (g: { saved_gif_id?: number; tenor_url?: string }) => void
  onClose: () => void
}) {
  const [storedTab, setTab] = useState<Tab>(() => (localStorage.getItem('chatgram-panel-tab') as Tab) || 'emoji')
  const tab: Tab = !onSticker ? 'emoji' : storedTab === 'gifs' && !onGif ? 'emoji' : storedTab
  const [recent, setRecent] = useState(recentEmoji)
  const { sets, loaded, recent: recentStickers, fetch } = useStickersStore()
  const ref = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!loaded) fetch().catch(() => undefined)
  }, [loaded, fetch])

  useEffect(() => {
    try {
      localStorage.setItem('chatgram-panel-tab', storedTab)
    } catch {
      /* ignore */
    }
  }, [storedTab])

  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!ref.current?.contains(target) && !target.closest('[data-emoji-toggle]')) onClose()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const pickEmoji = (e: string) => {
    pushRecentEmoji(e)
    setRecent(recentEmoji())
    onEmoji(e)
  }

  const jump = (id: string) => scrollRef.current?.querySelector(`#panel-${id}`)?.scrollIntoView({ behavior: 'smooth' })

  const emojiSections = [
    ...(recent.length ? [{ id: 'recent', name: 'Recently used', icon: '🕘', emoji: recent }] : []),
    ...EMOJI_CATEGORIES,
  ]
  const stickerSections = [
    ...(recentStickers.length ? [{ id: 'recent', title: 'Recently used', stickers: recentStickers, thumb: recentStickers[0] }] : []),
    ...sets.map((s) => ({ id: `set-${s.id}`, title: s.title, stickers: s.stickers, thumb: s.stickers[0] })),
  ]

  return (
    <div
      ref={ref}
      className="absolute bottom-full left-0 z-30 mb-2 flex h-[380px] w-[min(380px,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5 dark:bg-night-800 dark:ring-white/5"
    >
      {tab === 'gifs' && onGif ? <GifTab onGif={onGif} /> : (
      <>
      {/* section shortcuts */}
      <div className="scroll-thin flex shrink-0 gap-1 overflow-x-auto border-b border-slate-100 px-2 py-1.5 dark:border-night-700">
        {tab === 'emoji'
          ? emojiSections.map((c) => (
              <button key={c.id} onClick={() => jump(c.id)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xl hover:bg-slate-100 dark:hover:bg-night-700" title={c.name}>
                {c.icon}
              </button>
            ))
          : stickerSections.map((s) => (
              <button key={s.id} onClick={() => jump(s.id)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-night-700" title={s.title}>
                {s.id === 'recent' ? <span className="text-lg">🕘</span> : s.thumb ? <img src={s.thumb.url} alt="" className="h-7 w-7 object-contain" /> : <span className="text-xs">{s.title[0]}</span>}
              </button>
            ))}
        {tab === 'stickers' && (
          <button onClick={() => { onClose(); useUiStore.getState().openSettings('stickers') }} className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-night-700" title={tr("Manage sticker sets")} aria-label={tr("Manage sticker sets")}>
            <GearIcon width={18} height={18} />
          </button>
        )}
      </div>

      <div ref={scrollRef} className="scroll-thin flex-1 overflow-y-auto px-2 pb-2">
        {tab === 'emoji' &&
          emojiSections.map((c) => (
            <section key={c.id} id={`panel-${c.id}`}>
              <h4 className="sticky top-0 bg-white/95 px-1 py-1.5 text-xs font-medium text-slate-500 backdrop-blur dark:bg-night-800/95">{c.name}</h4>
              <div className="grid grid-cols-8 gap-0.5">
                {c.emoji.map((e, i) => (
                  <button key={`${e}-${i}`} onClick={() => pickEmoji(e)} className="flex aspect-square items-center justify-center rounded-lg text-[26px] hover:bg-slate-100 dark:hover:bg-night-700" aria-label={e}>
                    {e}
                  </button>
                ))}
              </div>
            </section>
          ))}
        {tab === 'stickers' &&
          (!loaded ? (
            <div className="flex justify-center py-10"><Spinner className="h-6 w-6 text-brand-500" /></div>
          ) : (
            stickerSections.map((s) => (
              <section key={s.id} id={`panel-${s.id}`}>
                <h4 className="sticky top-0 z-[1] bg-white/95 px-1 py-1.5 text-xs font-medium text-slate-500 backdrop-blur dark:bg-night-800/95">{s.title}</h4>
                {s.stickers.length === 0 ? (
                  <p className="px-1 pb-2 text-xs text-slate-400">{tr("No stickers yet — add some in Settings → Stickers.")}</p>
                ) : (
                  <div className="grid grid-cols-4 gap-1 sm:grid-cols-5">
                    {s.stickers.map((st) => (
                      <button key={`${s.id}-${st.id}`} onClick={() => onSticker?.(st)} className="flex aspect-square items-center justify-center rounded-xl p-1 transition hover:bg-slate-100 dark:hover:bg-night-700" title={st.emoji} aria-label={`Sticker ${st.emoji}`}>
                        <img src={st.url} alt={st.emoji} className="h-full w-full object-contain" />
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))
          ))}
      </div>

      </>
      )}

      <div className="flex shrink-0 justify-center gap-1 border-t border-slate-100 p-1.5 dark:border-night-700">
        {((!onSticker ? ['emoji'] : onGif ? ['emoji', 'stickers', 'gifs'] : ['emoji', 'stickers']) as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1 text-sm font-medium capitalize ${tab === t ? 'bg-brand-500/15 text-brand-500' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-night-700'}`}>
            {t === 'gifs' ? tr("GIFs") : t}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Saved GIFs, plus Tenor search when the server has a key. */
function GifTab({ onGif }: { onGif: (g: { saved_gif_id?: number; tenor_url?: string }) => void }) {
  const [saved, setSaved] = useState<GifItem[] | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GifItem[] | null>(null)
  const [searchOff, setSearchOff] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    gifsApi.saved().then(setSaved).catch(() => setSaved([]))
  }, [])
  useEffect(() => {
    const q = query.trim()
    if (!q || searchOff) {
      setResults(null)
      return
    }
    const t = window.setTimeout(() => {
      setBusy(true)
      gifsApi.search(q).then(setResults)
        .catch((e) => {
          if (e?.response?.status === 404) setSearchOff(true)
          setResults([])
        })
        .finally(() => setBusy(false))
    }, 350)
    return () => window.clearTimeout(t)
  }, [query, searchOff])

  const remove = async (g: GifItem) => {
    if (!g.id) return
    await gifsApi.unsave(g.id).catch(() => undefined)
    setSaved((list) => (list ?? []).filter((x) => x.id !== g.id))
  }
  const list = results ?? saved
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="gif-tab">
      <div className="shrink-0 p-2">
        <input className="input h-9 py-1" placeholder={searchOff ? tr("GIF search is off on this server") : tr("Search GIFs")} value={query}
          disabled={searchOff} onChange={(e) => setQuery(e.target.value)} aria-label={tr("Search GIFs")} />
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {list === null || busy ? <div className="flex justify-center py-10"><Spinner className="h-6 w-6 text-brand-500" /></div>
          : list.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-slate-500">
              {results ? tr("Nothing found.") : tr("No saved GIFs yet. Right-click a GIF in a chat and choose \"Save GIF\".")}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1">
              {list.map((g) => (
                <div key={g.id ?? g.url} className="group relative aspect-video overflow-hidden rounded-lg bg-slate-100 dark:bg-night-700">
                  <button className="h-full w-full" aria-label={tr("Send GIF")}
                    onClick={() => onGif(g.id ? { saved_gif_id: g.id } : { tenor_url: g.url })}>
                    {g.preview_url || /\.gif$/i.test(g.url) ? <img src={g.preview_url || g.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                      : <video src={g.url} autoPlay loop muted playsInline className="h-full w-full object-cover" />}
                  </button>
                  {g.id && !results && (
                    <button className="absolute right-1 top-1 hidden h-6 w-6 items-center justify-center rounded-full bg-black/50 text-xs text-white group-hover:flex"
                      onClick={() => void remove(g)} aria-label={tr("Remove from saved GIFs")}>✕</button>
                  )}
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  )
}
