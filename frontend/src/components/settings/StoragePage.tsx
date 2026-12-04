import { useCallback, useEffect, useMemo, useState } from 'react'
import { storageApi } from '../../api'
import { useChatsStore } from '../../store/chats'
import { useSettings, type Settings } from '../../store/settings'
import type { MediaItem } from '../../types'
import { formatFileSize } from '../../utils/format'
import { deleteCached, listCached, mediaCacheSupported, storageEstimate, type CachedEntry } from '../../utils/mediaCache'
import Avatar from '../Avatar'
import { CheckIcon, FileIcon, MicIcon } from '../Icons'
import Spinner from '../Spinner'
import { Section, SettingsPage } from './ui'
import { tr } from '../../i18n'
import { ExportSection } from './AccountTools'

type Category = 'video' | 'other' | 'image' | 'file' | 'audio' | 'voice'

const CATEGORIES: { id: Category; name: string; color: string }[] = [
  { id: 'video', name: 'Videos', color: '#3b6fe0' },
  { id: 'other', name: 'Miscellaneous', color: '#f0a03c' },
  { id: 'image', name: 'Photos', color: '#5ab8f0' },
  { id: 'file', name: 'Files', color: '#4cb963' },
  { id: 'audio', name: 'Music', color: '#e5484d' },
  { id: 'voice', name: 'Voice', color: '#b4b8c0' },
]

const KEEP_OPTIONS = [
  { days: 1, label: '1 day' },
  { days: 7, label: '1 week' },
  { days: 30, label: '1 month' },
  { days: 0, label: 'Forever' },
]

interface Entry extends CachedEntry {
  category: Category
  item?: MediaItem
}

function categorize(e: CachedEntry, index: Map<string, MediaItem>): Entry {
  const item = index.get(e.path)
  const kind = item?.kind
  const category: Category =
    kind === 'video' || kind === 'image' || kind === 'file' || kind === 'audio' || kind === 'voice' ? kind : 'other'
  return { ...e, category, item }
}

/** Remove cached files older than the "Keep Media" limit for their chat type. */
export async function purgeOldMedia(keep: Settings['keepMedia']): Promise<number> {
  if (!mediaCacheSupported()) return 0
  const [cached, media] = await Promise.all([listCached(), storageApi.media().catch(() => [] as MediaItem[])])
  const index = new Map(media.map((m) => [m.url, m]))
  const now = Date.now()
  const old = cached.filter((e) => {
    const item = index.get(e.path)
    const days = e.path.startsWith('/uploads/stories/')
      ? keep.stories
      : item?.chat_type === 'group'
        ? keep.groups
        : item?.chat_type === 'channel'
          ? keep.channels
          : keep.private
    return days > 0 && e.cachedAt > 0 && now - e.cachedAt > days * 86_400_000
  })
  await deleteCached(old.map((e) => e.path))
  return old.length
}

function Donut({ parts, total }: { parts: { value: number; color: string }[]; total: number }) {
  const r = 70
  const c = 2 * Math.PI * r
  let offset = 0
  return (
    <svg width="200" height="200" viewBox="0 0 200 200" aria-hidden>
      <circle cx="100" cy="100" r={r} fill="none" strokeWidth="44" className="stroke-slate-200 dark:stroke-night-600" />
      {total > 0 &&
        parts.map((p, i) => {
          const len = (p.value / total) * c
          const el = (
            <circle key={i} cx="100" cy="100" r={r} fill="none" stroke={p.color} strokeWidth="44"
              strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 100 100)" />
          )
          offset += len
          return el
        })}
      <text x="100" y="106" textAnchor="middle" className="fill-current text-[17px] font-semibold">
        {formatFileSize(total) || '0 B'}
      </text>
    </svg>
  )
}

export function StoragePage({ onBack }: { onBack: () => void }) {
  const chats = useChatsStore((s) => s.chats)
  const keepMedia = useSettings((s) => s.keepMedia)
  const setSetting = useSettings((s) => s.set)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const [selected, setSelected] = useState<Set<Category>>(new Set(CATEGORIES.map((c) => c.id)))
  const [tab, setTab] = useState<'chats' | 'media' | 'files' | 'voice'>('chats')
  const [busy, setBusy] = useState(false)
  const supported = mediaCacheSupported()

  const load = useCallback(async () => {
    if (!supported) {
      setEntries([])
      return
    }
    await purgeOldMedia(useSettings.getState().keepMedia)
    const [cached, media] = await Promise.all([listCached(), storageApi.media().catch(() => [] as MediaItem[])])
    const index = new Map(media.map((m) => [m.url, m]))
    setEntries(cached.map((e) => categorize(e, index)))
    setEstimate(await storageEstimate())
  }, [supported])

  useEffect(() => {
    void load()
  }, [load])

  const totals = useMemo(() => {
    const t = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0])) as Record<Category, number>
    for (const e of entries ?? []) t[e.category] += e.size
    return t
  }, [entries])
  const total = Object.values(totals).reduce((a, b) => a + b, 0)
  const shownTotal = CATEGORIES.filter((c) => selected.has(c.id)).reduce((a, c) => a + totals[c.id], 0)
  const allSelected = selected.size === CATEGORIES.length

  const byChat = useMemo(() => {
    const m = new Map<number, number>()
    for (const e of entries ?? []) if (e.item) m.set(e.item.chat_id, (m.get(e.item.chat_id) ?? 0) + e.size)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [entries])

  const clear = async (paths: string[]) => {
    setBusy(true)
    try {
      await deleteCached(paths)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const toggle = (id: Category) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const list = entries ?? []
  return (
    <SettingsPage title={tr("Storage Usage")} onBack={onBack}>
      {!supported && (
        <p className="mx-4 mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          {tr("The media cache needs a secure connection (HTTPS or localhost). Open Chatgram that way to keep media on this device.")}
        </p>
      )}
      <div className="flex flex-col items-center pt-2 text-center">
        {entries === null ? (
          <div className="py-16"><Spinner className="h-6 w-6 text-brand-500" /></div>
        ) : (
          <Donut total={shownTotal} parts={CATEGORIES.filter((c) => selected.has(c.id)).map((c) => ({ value: totals[c.id], color: c.color }))} />
        )}
        <h3 className="mt-2 text-lg font-semibold">{tr("Storage Usage")}</h3>
        {estimate && (
          <>
            <p className="text-[15px] text-slate-500 dark:text-slate-400">
              {tr("Chatgram uses")} {((estimate.usage / estimate.quota) * 100).toFixed(2)}{tr("% of the storage available to this browser.")}
            </p>
            <div className="mt-2 h-1 w-64 overflow-hidden rounded-full bg-slate-200 dark:bg-night-600">
              <div className="h-full bg-brand-500" style={{ width: `${Math.max(1, (estimate.usage / estimate.quota) * 100)}%` }} />
            </div>
          </>
        )}
      </div>

      <div className="card mt-5">
        {CATEGORIES.map((c) => {
          const on = selected.has(c.id)
          return (
            <button key={c.id} onClick={() => toggle(c.id)} aria-pressed={on}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-night-600/60">
              <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 text-white"
                style={{ borderColor: c.color, background: on ? c.color : 'transparent' }}>
                {on && <CheckIcon width={14} height={14} />}
              </span>
              <span className="flex-1 text-[15px]">
                {c.name} {on && total > 0 && <span className="text-slate-500">{((totals[c.id] / Math.max(1, shownTotal)) * 100).toFixed(1)}%</span>}
              </span>
              <span className="text-[15px] text-slate-500">{formatFileSize(totals[c.id]) || '0 B'}</span>
            </button>
          )
        })}
        <div className="p-3">
          <button className="btn-primary h-12 w-full justify-center rounded-xl" disabled={busy || shownTotal === 0}
            onClick={() => void clear(list.filter((e) => selected.has(e.category)).map((e) => e.path))}>
            {busy && <Spinner className="h-4 w-4" />} {allSelected ? tr("Clear Entire Cache") : tr("Clear Selected")} {formatFileSize(shownTotal)}
          </button>
        </div>
      </div>
      <p className="px-4 pt-2 text-[13px] text-slate-500 dark:text-slate-400">
        {tr("All media will stay in the Chatgram cloud and can be downloaded again if you need it.")}
      </p>

      <Section title={tr("Keep media")} footer={tr("Photos, videos and other files from cloud chats that you have not accessed during this period will be removed from this device to save disk space.")}>
        {([
          ['private', 'Private Chats'],
          ['groups', 'Groups'],
          ['channels', 'Channels'],
          ['stories', 'Stories'],
        ] as const).map(([key, label]) => (
          <label key={key} className="flex items-center gap-3 px-4 py-3">
            <span className="flex-1 text-[15px]">{tr(label)}</span>
            <select value={keepMedia[key]} aria-label={`Keep media: ${label}`}
              onChange={(e) => setSetting('keepMedia', { ...keepMedia, [key]: Number(e.target.value) })}
              className="rounded-lg bg-transparent text-[15px] text-brand-500 outline-none">
              {KEEP_OPTIONS.map((o) => <option key={o.days} value={o.days}>{tr(o.label)}</option>)}
            </select>
          </label>
        ))}
      </Section>

      <div className="mt-6 flex justify-center">
        <div className="flex rounded-full bg-white p-1 text-[15px] shadow-sm dark:bg-night-700">
          {(['chats', 'media', 'files', 'voice'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`rounded-full px-4 py-1.5 capitalize ${tab === t ? 'bg-slate-100 font-medium dark:bg-night-600' : 'text-slate-500'}`}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="card mt-3">
        {tab === 'chats' &&
          (byChat.length === 0 ? <Empty /> : byChat.map(([chatId, size]) => {
            const chat = chats.find((c) => c.id === chatId)
            return (
              <button key={chatId} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-night-600/60"
                title={tr("Clear this chat's cache")}
                onClick={() => window.confirm(`Clear cached media of ${chat?.title ?? 'this chat'}?`) &&
                  void clear(list.filter((e) => e.item?.chat_id === chatId).map((e) => e.path))}>
                <Avatar id={chatId} name={chat?.title ?? 'Chat'} url={chat?.avatar_url} size={40} group={chat?.type === 'group'} saved={chat?.is_saved} />
                <span className="min-w-0 flex-1 truncate font-medium">{chat?.title ?? tr("Chat")}</span>
                <span className="text-[15px] text-slate-500">{formatFileSize(size)}</span>
              </button>
            )
          }))}
        {tab === 'media' && (() => {
          const media = list.filter((e) => e.category === 'image' || e.category === 'video')
          return media.length === 0 ? <Empty /> : (
            <div className="grid grid-cols-4 gap-1 p-2">
              {media.map((e) => (
                <div key={e.path} className="relative aspect-square overflow-hidden rounded-lg bg-slate-200 dark:bg-night-600">
                  {e.category === 'image' ? <img src={e.path} alt="" className="h-full w-full object-cover" /> : <video src={e.path} muted className="h-full w-full object-cover" />}
                  <span className="absolute bottom-1 right-1 rounded bg-black/50 px-1 text-[10px] text-white">{formatFileSize(e.size)}</span>
                </div>
              ))}
            </div>
          )
        })()}
        {(tab === 'files' || tab === 'voice') && (() => {
          const rows = list.filter((e) => (tab === 'files' ? e.category === 'file' || e.category === 'audio' : e.category === 'voice'))
          return rows.length === 0 ? <Empty /> : rows.map((e) => (
            <div key={e.path} className="flex items-center gap-3 px-4 py-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500 text-white">
                {tab === 'voice' ? <MicIcon width={18} height={18} /> : <FileIcon width={18} height={18} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{e.item?.name ?? e.path.split('/').pop()}</span>
              <span className="text-sm text-slate-500">{formatFileSize(e.size)}</span>
            </div>
          ))
        })()}
      </div>
      <ExportSection />
    </SettingsPage>
  )
}

function Empty() {
  return <p className="px-4 py-8 text-center text-sm text-slate-500">{tr("Nothing cached on this device yet.")}</p>
}
