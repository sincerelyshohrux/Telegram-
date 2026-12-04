import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { searchApi } from '../api'
import { useUiStore } from '../store/ui'
import type { Message } from '../types'
import { formatChatListTime, formatDuration, formatFileSize } from '../utils/format'
import { firstUrl } from '../utils/markup'
import { FileIcon, LinkIcon, MicIcon, PlayIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

type Kind = 'media' | 'files' | 'links' | 'voice' | 'music'
const TABS: { id: Kind; label: string }[] = [
  { id: 'media', label: 'Media' },
  { id: 'files', label: 'Files' },
  { id: 'links', label: 'Links' },
  { id: 'voice', label: 'Voice' },
  { id: 'music', label: 'Music' },
]

/** Shared Media / Files / Links / Voice / Music tabs in profile and group info. */
export default function SharedMedia({ chatId, onNavigate }: { chatId: number; onNavigate?: () => void }) {
  const [kind, setKind] = useState<Kind>('media')
  const [items, setItems] = useState<Message[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    let alive = true
    setItems(null)
    searchApi.shared(chatId, kind).then((r) => {
      if (!alive) return
      setItems(r)
      setHasMore(r.length === 60)
    }).catch(() => alive && setItems([]))
    return () => {
      alive = false
    }
  }, [chatId, kind])

  const more = async () => {
    if (!items?.length) return
    const r = await searchApi.shared(chatId, kind, items[items.length - 1].id)
    setItems([...items, ...r])
    setHasMore(r.length === 60)
  }

  const open = (m: Message) => {
    onNavigate?.()
    useUiStore.getState().setJumpTarget({ chatId, messageId: m.id })
    navigate(`/c/${chatId}`)
  }

  return (
    <div className="border-t border-slate-100 dark:border-night-700" data-testid="shared-media">
      <div className="scroll-thin flex gap-1 overflow-x-auto px-3 pt-2">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setKind(t.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${kind === t.id ? 'bg-brand-500/10 text-brand-500' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-night-700'}`}>
            {tr(t.label)}
          </button>
        ))}
      </div>
      <div className="max-h-80 overflow-y-auto p-2">
        {items === null && <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>}
        {items?.length === 0 && <p className="py-6 text-center text-sm text-slate-500">{tr("Nothing here yet")}</p>}
        {kind === 'media' && items && items.length > 0 && (
          <div className="grid grid-cols-3 gap-1">
            {items.map((m) => (
              <button key={m.id} onClick={() => open(m)} className="relative aspect-square overflow-hidden rounded-md bg-slate-200 dark:bg-night-600">
                {m.file_type === 'image' ? (
                  <img src={m.file_url!} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <>
                    <video src={m.file_url!} preload="metadata" muted className="h-full w-full object-cover" />
                    <span className="absolute inset-0 flex items-center justify-center text-white"><PlayIcon width={26} height={26} /></span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
        {kind !== 'media' && items?.map((m) => {
          const url = kind === 'links' ? firstUrl(m.text) : null
          return (
            <button key={m.id} onClick={() => open(m)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-white">
                {kind === 'links' ? <LinkIcon width={18} height={18} /> : kind === 'voice' ? <MicIcon width={18} height={18} /> : <FileIcon width={18} height={18} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {kind === 'links' ? url : kind === 'voice' ? `Voice message${m.duration ? ` · ${formatDuration(m.duration)}` : ''}` : m.file_name}
                </span>
                <span className="block truncate text-xs text-slate-500">
                  {kind === 'links' ? m.text : `${m.file_size ? `${formatFileSize(m.file_size)} · ` : ''}${m.sender?.display_name ?? ''}`} · {formatChatListTime(m.created_at)}
                </span>
              </span>
            </button>
          )
        })}
        {hasMore && <button className="w-full py-2 text-sm font-medium text-brand-500" onClick={() => void more()}>{tr("Show more")}</button>}
      </div>
    </div>
  )
}
