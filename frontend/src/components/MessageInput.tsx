import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { messagesApi } from '../api'
import { errorMessage } from '../api/client'
import { wsSend } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import { useSettings } from '../store/settings'
import type { Message } from '../types'
import { formatFileSize, messagePreview } from '../utils/format'
import EmojiPanel from './EmojiPanel'
import { CloseIcon, EditIcon, FileIcon, PaperclipIcon, ReplyIcon, SendIcon, SmileIcon } from './Icons'
import { useStickersStore } from '../store/stickers'
import type { StickerItem } from '../types'
import Spinner from './Spinner'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_TEXT = 4096
const TYPING_EVERY_MS = 2500

interface Props {
  chatId: number
  replyTo: Message | null
  editing: Message | null
  droppedFile: File | null
  onClearReply: () => void
  onClearEdit: () => void
  onDroppedFileTaken: () => void
  onSent: () => void
}

export default function MessageInput(props: Props) {
  const { chatId, replyTo, editing, droppedFile } = props
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [panelOpen, setPanelOpen] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const lastTypingRef = useRef(0)
  const draftRef = useRef('')

  // Load the message text into the box when editing starts
  useEffect(() => {
    if (editing) {
      draftRef.current = text
      setText(editing.text)
      setFile(null)
      textRef.current?.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  useEffect(() => {
    if (replyTo) textRef.current?.focus()
  }, [replyTo])

  useEffect(() => {
    if (droppedFile) {
      pickFile(droppedFile)
      props.onDroppedFileTaken()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droppedFile])

  // Image preview URL lifecycle
  useEffect(() => {
    if (file && file.type.startsWith('image/')) {
      const url = URL.createObjectURL(file)
      setPreview(url)
      return () => URL.revokeObjectURL(url)
    }
    setPreview(null)
  }, [file])

  // Auto-grow the textarea
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  function pickFile(f: File | undefined | null) {
    if (!f) return
    if (editing) props.onClearEdit()
    if (f.size > MAX_FILE_BYTES) {
      setError(`"${f.name}" is too large. Maximum size is 20 MB.`)
      return
    }
    if (f.size === 0) {
      setError('This file is empty')
      return
    }
    setError('')
    setFile(f)
    textRef.current?.focus()
  }

  const onChange = (value: string) => {
    setText(value)
    const now = Date.now()
    if (value.trim() && !editing && now - lastTypingRef.current > TYPING_EVERY_MS) {
      lastTypingRef.current = now
      wsSend('typing', { chat_id: chatId })
    }
  }

  const cancelEdit = () => {
    props.onClearEdit()
    setText(draftRef.current)
  }

  const applyNewMessage = (msg: Message) => {
    useMessagesStore.getState().add(msg)
    const myId = useAuthStore.getState().user?.id ?? 0
    useChatsStore.getState().onMessage(msg, myId, true)
  }

  const send = async () => {
    if (sending) return
    const body = text.replace(/^\s+|\s+$/g, '')
    if (body.length > MAX_TEXT) {
      setError(`Message is too long (${body.length}/${MAX_TEXT})`)
      return
    }
    setError('')

    try {
      if (editing) {
        if (!body && !editing.file_url) {
          setError('Message cannot be empty')
          return
        }
        setSending(true)
        const updated = await messagesApi.edit(editing.id, body)
        useMessagesStore.getState().update(updated)
        useChatsStore.getState().onMessageEdited(updated)
        props.onClearEdit()
        setText(draftRef.current)
        return
      }

      if (file) {
        setSending(true)
        setProgress(0)
        const msg = await messagesApi.sendFile(chatId, file, body, replyTo?.id ?? null, setProgress)
        applyNewMessage(msg)
        setFile(null)
        if (fileRef.current) fileRef.current.value = ''
      } else {
        if (!body) return
        setSending(true)
        const msg = await messagesApi.send(chatId, body, replyTo?.id ?? null)
        applyNewMessage(msg)
      }
      setText('')
      props.onClearReply()
      props.onSent()
    } catch (e) {
      setError(errorMessage(e, 'Message was not sent'))
    } finally {
      setSending(false)
      setProgress(null)
      textRef.current?.focus()
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const sendWithEnter = useSettings.getState().sendWithEnter
    const wantsSend = sendWithEnter ? !e.shiftKey : e.ctrlKey || e.metaKey
    if (e.key === 'Enter' && wantsSend && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    } else if (e.key === 'Escape') {
      if (editing) cancelEdit()
      else if (replyTo) props.onClearReply()
      else if (file) setFile(null)
    } else if (e.key === 'ArrowUp' && !text && !editing && !file) {
      // Like Telegram: arrow up edits your last message
      const items = useMessagesStore.getState().byChat[chatId]?.items ?? []
      const myId = useAuthStore.getState().user?.id
      const lastMine = [...items].reverse().find((m) => m.sender_id === myId)
      if (lastMine) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('chatgram:edit', { detail: lastMine }))
      }
    }
  }

  const insertEmoji = (emoji: string) => {
    const el = textRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const next = text.slice(0, start) + emoji + text.slice(end)
    setText(next)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  const sendSticker = async (sticker: StickerItem) => {
    if (editing) return
    setError('')
    try {
      const msg = await messagesApi.sendSticker(chatId, sticker.id, replyTo?.id ?? null)
      applyNewMessage(msg)
      useStickersStore.getState().markUsed(sticker)
      props.onClearReply()
      props.onSent()
    } catch (e) {
      setError(errorMessage(e, 'Sticker was not sent'))
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const item = Array.from(e.clipboardData.files)[0]
    if (item) {
      e.preventDefault()
      pickFile(item)
    }
  }

  const canSend = !!file || !!text.trim() || (!!editing && !!editing.file_url)

  return (
    <div className="mx-auto w-full max-w-3xl px-2 pb-2 sm:px-4 sm:pb-4">
      {error && (
        <div className="mb-2 flex items-center justify-between rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 shadow dark:bg-red-950 dark:text-red-300">
          <span>{error}</span>
          <button onClick={() => setError('')} aria-label="Dismiss"><CloseIcon width={16} height={16} /></button>
        </div>
      )}
      <div className="relative">
      {panelOpen && <EmojiPanel onEmoji={insertEmoji} onSticker={sendSticker} onClose={() => setPanelOpen(false)} />}
      <div className="overflow-hidden rounded-2xl bg-white shadow-md dark:bg-night-800">
        {(replyTo || editing) && (
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 dark:border-night-700">
            {editing ? <EditIcon width={20} height={20} className="shrink-0 text-brand-500" /> : <ReplyIcon width={20} height={20} className="shrink-0 text-brand-500" />}
            <div className="min-w-0 flex-1 border-l-2 border-brand-500 pl-2 text-sm">
              <p className="font-medium text-brand-500">
                {editing ? 'Edit message' : `Reply to ${replyTo?.sender?.display_name ?? 'message'}`}
              </p>
              <p className="truncate text-slate-500 dark:text-slate-400">{messagePreview((editing || replyTo)!)}</p>
            </div>
            <button className="icon-btn h-8 w-8" onClick={editing ? cancelEdit : props.onClearReply} aria-label="Cancel">
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        )}

        {file && (
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 dark:border-night-700">
            {preview ? (
              <img src={preview} alt="" className="h-14 w-14 rounded-lg object-cover" />
            ) : (
              <span className="flex h-14 w-14 items-center justify-center rounded-lg bg-brand-500 text-white"><FileIcon /></span>
            )}
            <div className="min-w-0 flex-1 text-sm">
              <p className="truncate font-medium">{file.name}</p>
              <p className="text-slate-500 dark:text-slate-400">
                {progress !== null ? `Uploading… ${progress}%` : formatFileSize(file.size)}
              </p>
              {progress !== null && (
                <div className="mt-1 h-1 overflow-hidden rounded bg-slate-200 dark:bg-night-600">
                  <div className="h-full bg-brand-500 transition-all" style={{ width: `${progress}%` }} />
                </div>
              )}
            </div>
            {!sending && (
              <button className="icon-btn h-8 w-8" onClick={() => setFile(null)} aria-label="Remove file">
                <CloseIcon width={18} height={18} />
              </button>
            )}
          </div>
        )}

        <div className="flex items-end gap-1 p-1.5">
          <button className="icon-btn" data-emoji-toggle onClick={() => setPanelOpen((v) => !v)} aria-label="Emoji and stickers"
            aria-expanded={panelOpen}>
            <SmileIcon width={24} height={24} className={panelOpen ? 'text-brand-500' : ''} />
          </button>
          <button className="icon-btn" onClick={() => fileRef.current?.click()} disabled={!!editing || sending} aria-label="Attach file">
            <PaperclipIcon width={22} height={22} />
          </button>
          <input ref={fileRef} type="file" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
          <textarea
            ref={textRef}
            rows={1}
            value={text}
            maxLength={MAX_TEXT + 100}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={file ? 'Add a caption…' : 'Message'}
            className="scroll-thin max-h-[180px] flex-1 resize-none bg-transparent px-1 py-2 text-[15px] outline-none placeholder:text-slate-400"
          />
          <button
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition ${
              canSend ? 'bg-brand-500 text-white hover:bg-brand-600' : 'text-slate-400'
            }`}
            onClick={() => void send()}
            disabled={!canSend || sending}
            aria-label={editing ? 'Save' : 'Send'}
          >
            {sending ? <Spinner className="h-5 w-5" /> : editing ? <EditIcon width={20} height={20} /> : <SendIcon width={22} height={22} />}
          </button>
        </div>
      </div>
      </div>
    </div>
  )
}
