import { useEffect, useMemo, useRef, useState } from 'react'
import { messagesApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useMessagesStore } from '../store/messages'
import type { Chat, Message } from '../types'
import { formatTime } from '../utils/format'
import { FormattedText } from '../utils/markup'
import { nameColor } from '../utils/theme'
import Avatar from './Avatar'
import { CloseIcon, SendIcon, TrashIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

/** Comments under a channel post (a side panel over the chat). */
export default function CommentsPanel({ chat, post, onClose }: { chat: Chat; post: Message; onClose: () => void }) {
  const me = useAuthStore((s) => s.user)
  const all = useMessagesStore((s) => s.byChat[chat.id]?.items)
  const comments = useMemo(() => (all ?? []).filter((m) => m.thread_root_id === post.id), [all, post.id])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    let alive = true
    messagesApi.history(chat.id, null, 100, post.id)
      .then((page) => alive && useMessagesStore.getState().merge(chat.id, page.items))
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setLoading(false))
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => {
      alive = false
      window.removeEventListener('keydown', onKey)
    }
  }, [chat.id, post.id])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [comments.length])

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setError('')
    try {
      const m = await messagesApi.send(chat.id, body, null, false, post.id)
      useMessagesStore.getState().add(m)
      setText('')
    } catch (e) {
      setError(errorMessage(e, 'Comment was not sent'))
    } finally {
      setSending(false)
    }
  }

  const remove = async (m: Message) => {
    if (!window.confirm('Delete this comment?')) return
    await messagesApi.remove(m.id).catch(() => undefined)
    useMessagesStore.getState().remove(chat.id, m.id)
  }

  return (
    <div className="absolute inset-0 z-30 flex justify-end bg-black/20" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl dark:bg-night-800" data-testid="comments-panel">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-100 px-3 dark:border-night-700">
          <h2 className="flex-1 text-[17px] font-semibold">{comments.length} {comments.length === 1 ? tr("Comment") : tr("Comments")}</h2>
          <button className="icon-btn" aria-label={tr("Close comments")} onClick={onClose}><CloseIcon width={22} height={22} /></button>
        </header>
        <div ref={listRef} className="scroll-thin flex-1 space-y-3 overflow-y-auto p-3">
          <div className="rounded-xl bg-brand-500/10 p-3 text-[15px]">
            <p className="mb-1 text-sm font-semibold text-brand-500">{chat.title}</p>
            <p className="whitespace-pre-wrap break-words"><FormattedText text={post.text || '📎 Media'} /></p>
          </div>
          {loading && <div className="flex justify-center py-4"><Spinner className="h-5 w-5 text-brand-500" /></div>}
          {!loading && comments.length === 0 && <p className="py-6 text-center text-sm text-slate-500">{tr("No comments yet. Be the first!")}</p>}
          {comments.map((m) => (
            <div key={m.id} className="group flex gap-2">
              <Avatar id={m.sender?.id ?? 0} name={m.sender?.display_name ?? '?'} url={m.sender?.avatar_url} size={34} />
              <div className="min-w-0 rounded-2xl rounded-tl-md bg-slate-100 px-3 py-1.5 dark:bg-night-700">
                <p className="text-sm font-semibold" style={{ color: nameColor(m.sender?.id ?? 0, m.sender?.name_color) }}>
                  {m.sender?.display_name ?? tr("Deleted account")}
                </p>
                <p className="text-msg whitespace-pre-wrap break-words"><FormattedText text={m.text} /></p>
                <p className="text-right text-[11px] text-slate-400">{formatTime(m.created_at)}</p>
              </div>
              {m.sender_id === me?.id && (
                <button className="icon-btn h-8 w-8 self-center opacity-0 group-hover:opacity-100" aria-label={tr("Delete comment")} onClick={() => void remove(m)}>
                  <TrashIcon width={16} height={16} />
                </button>
              )}
            </div>
          ))}
        </div>
        {error && <p className="px-4 pb-1 text-sm text-red-500">{error}</p>}
        <div className="flex items-end gap-2 border-t border-slate-100 p-3 dark:border-night-700">
          <textarea rows={1} value={text} maxLength={4096} placeholder={tr("Leave a comment…")} aria-label={tr("Comment")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
            className="max-h-32 flex-1 resize-none rounded-2xl bg-slate-100 px-4 py-2.5 outline-none dark:bg-night-900" />
          <button className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500 text-white disabled:opacity-50"
            aria-label={tr("Send comment")} disabled={!text.trim() || sending} onClick={() => void send()}>
            {sending ? <Spinner className="h-4 w-4" /> : <SendIcon width={20} height={20} />}
          </button>
        </div>
      </aside>
    </div>
  )
}
