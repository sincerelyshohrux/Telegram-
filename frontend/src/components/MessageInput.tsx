import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { botsApi, chatsApi, gifsApi, messagesApi, scheduledApi, secretApi } from '../api'
import { errorMessage } from '../api/client'
import { wsSend } from '../hooks/useWebSocket'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import { useSettings } from '../store/settings'
import { useUiStore } from '../store/ui'
import type { BotCommand, Message } from '../types'
import { formatFileSize, messagePreview } from '../utils/format'
import EmojiPanel from './EmojiPanel'
import { BellIcon, BellOffIcon, ClockIcon, CloseIcon, EditIcon, BoldIcon, CodeIcon, FileIcon, ItalicIcon, LinkIcon, MicIcon, PaperclipIcon, PollIcon, SpoilerIcon, StrikeIcon, VideoNoteIcon, ReplyIcon, SendIcon, SmileIcon, TrashIcon } from './Icons'
import { formatDuration } from '../utils/format'
import { useStickersStore } from '../store/stickers'
import type { StickerItem } from '../types'
import Spinner from './Spinner'
import { ScheduleTimeModal } from './ScheduledModal'
import CreatePollModal from './CreatePollModal'
import ImageEditor from './ImageEditor'
import LocationModal from './LocationModal'
import ContactPickModal from './ContactPickModal'
import { VideoNoteRecorder } from './VideoNote'
import { wrapSelection } from '../utils/markup'
import { tr } from '../i18n'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_TEXT = 4096
const TYPING_EVERY_MS = 2500

interface Props {
  chatId: number
  replyTo: Message | null
  editing: Message | null
  droppedFile: File[] | null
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
  // Several files picked at once: photos/videos go as albums, other files one by one
  const [files, setFiles] = useState<File[]>([])
  const [thumbs, setThumbs] = useState<(string | null)[]>([])
  // Photo editor: -1 = the single picked file, otherwise an index into `files`
  const [editImage, setEditImage] = useState<number | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [sendMenu, setSendMenu] = useState(false)
  const [formatBar, setFormatBar] = useState<{ left: number; bottom: number } | null>(null)
  const [attachMenu, setAttachMenu] = useState<false | { left: number; bottom: number }>(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [locationOpen, setLocationOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const [videoNoteOpen, setVideoNoteOpen] = useState(false)
  const isChannel = useChatsStore((s) => s.chats.find((c) => c.id === chatId)?.type === 'channel')
  /** Secret chats: everything is encrypted here before it leaves the browser */
  const isSecret = useChatsStore((s) => s.chats.find((c) => c.id === chatId)?.type === 'secret')
  const secretChat = () => {
    const c = useChatsStore.getState().chats.find((x) => x.id === chatId)
    return c?.type === 'secret' ? c : null
  }
  // Channels: posts can go out without a sound (remembered per channel), like Telegram's bell
  const silentKey = `chatgram-silent-${chatId}`
  const [silentPosts, setSilentPosts] = useState(() => {
    try {
      return localStorage.getItem(silentKey) === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      setSilentPosts(localStorage.getItem(silentKey) === '1')
    } catch {
      /* ignore */
    }
  }, [silentKey])
  const toggleSilent = () => {
    const next = !silentPosts
    setSilentPosts(next)
    try {
      if (next) localStorage.setItem(silentKey, '1')
      else localStorage.removeItem(silentKey)
    } catch {
      /* ignore */
    }
    useUiStore.getState().pushToast(next ? 'Silent posts' : 'Posts with sound', next
      ? 'Subscribers will get your posts without a sound.' : 'Subscribers will be notified with a sound.', 2500)
  }
  const [schedulePick, setSchedulePick] = useState(false)
  const [error, setError] = useState('')
  const [panelOpen, setPanelOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recSeconds, setRecSeconds] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recStartRef = useRef(0)
  const recTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const discardRef = useRef(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  // --- Drafts: unsent text stays with its chat and syncs to your other devices ---
  const localDrafts = useRef(new Map<number, string>())
  const savedDrafts = useRef(new Map<number, string>())
  const prevChat = useRef(chatId)
  const textNow = useRef(text)
  textNow.current = text
  const editingNow = useRef(!!editing)
  editingNow.current = !!editing
  const saveDraft = useCallback((cid: number, value: string) => {
    if (useChatsStore.getState().chats.find((c) => c.id === cid)?.type === 'secret') return
    const known = savedDrafts.current.get(cid) ?? useChatsStore.getState().chats.find((c) => c.id === cid)?.draft?.text ?? ''
    if (known === value) return
    savedDrafts.current.set(cid, value)
    chatsApi.saveDraft(cid, value).catch(() => savedDrafts.current.delete(cid))
  }, [])
  useEffect(() => {
    const prev = prevChat.current
    if (prev !== chatId) {
      if (!editingNow.current) {
        localDrafts.current.set(prev, textNow.current)
        saveDraft(prev, textNow.current)
        useChatsStore.getState().setDraft(prev, textNow.current.trim() ? { text: textNow.current, updated_at: new Date().toISOString() } : null)
      }
      prevChat.current = chatId
    }
    const chat = useChatsStore.getState().chats.find((c) => c.id === chatId)
    setText(localDrafts.current.get(chatId) ?? chat?.draft?.text ?? '')
  }, [chatId, saveDraft])
  useEffect(() => {
    if (editing) return
    localDrafts.current.set(chatId, text)
    const t = window.setTimeout(() => saveDraft(chatId, text), 1200)
    return () => window.clearTimeout(t)
  }, [text, chatId, editing, saveDraft])
  // The chat list may arrive after the input (e.g. on page load): use its draft then
  const serverDraft = useChatsStore((s) => s.chats.find((c) => c.id === chatId)?.draft?.text)
  useEffect(() => {
    if (!serverDraft || editingNow.current || textNow.current || localDrafts.current.get(chatId)) return
    savedDrafts.current.set(chatId, serverDraft)
    setText(serverDraft)
  }, [serverDraft, chatId])
  // A draft typed on another device shows up here if you aren't typing
  useEffect(() => {
    const onDraft = (e: Event) => {
      const d = (e as CustomEvent<{ chat_id: number; draft: { text: string } | null }>).detail
      if (d.chat_id !== chatId || editingNow.current || document.activeElement === textRef.current) return
      const value = d.draft?.text ?? ''
      savedDrafts.current.set(chatId, value)
      setText(value)
    }
    window.addEventListener('chatgram:draft', onDraft)
    return () => window.removeEventListener('chatgram:draft', onDraft)
  }, [chatId])
  const fileRef = useRef<HTMLInputElement>(null)
  const lastTypingRef = useRef(0)
  const draftRef = useRef('')
  const [commands, setCommands] = useState<BotCommand[]>([])
  const [commandsOpen, setCommandsOpen] = useState(false)
  const hasBots = useChatsStore((s) => {
    const c = s.chats.find((x) => x.id === chatId)
    return !!c && (c.type === 'private' ? !!c.peer?.is_bot : c.type === 'group' && c.members.some((m) => m.user.is_bot))
  })

  useEffect(() => {
    setCommands([])
    setCommandsOpen(false)
    if (!hasBots) return
    let alive = true
    botsApi.chatCommands(chatId).then((c) => alive && setCommands(c)).catch(() => {})
    return () => { alive = false }
  }, [chatId, hasBots])

  const sendCommand = async (command: string) => {
    setCommandsOpen(false)
    try {
      const msg = await messagesApi.send(chatId, command, replyTo?.id ?? null, false)
      applyNewMessage(msg)
      setText('')
      props.onClearReply()
      props.onSent()
    } catch (e) {
      setError(errorMessage(e, 'Message was not sent'))
    }
  }
  const sendCommandRef = useRef(sendCommand)
  sendCommandRef.current = sendCommand
  // "/command" links inside messages
  useEffect(() => {
    const onCommand = (e: Event) => void sendCommandRef.current((e as CustomEvent<string>).detail)
    window.addEventListener('chatgram:command', onCommand)
    return () => window.removeEventListener('chatgram:command', onCommand)
  }, [])
  const multiBot = new Set(commands.map((c) => c.bot_id)).size > 1
  const commandText = (c: BotCommand) => `/${c.command}${multiBot && c.bot_username ? `@${c.bot_username}` : ''}`
  const typedCommand = /^\/(\w*)$/.exec(text)
  const suggestions = commands.length && !editing && !file
    ? commandsOpen
      ? commands
      : typedCommand
        ? commands.filter((c) => c.command.startsWith(typedCommand[1].toLowerCase()))
        : []
    : []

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
      pickFiles(droppedFile)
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

  useEffect(() => {
    const urls = files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null))
    setThumbs(urls)
    return () => urls.forEach((u) => u && URL.revokeObjectURL(u))
  }, [files])

  // Auto-grow the textarea
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  function pickFiles(list: File[] | FileList | null | undefined) {
    const all = Array.from(list ?? [])
    if (all.length <= 1) {
      pickFile(all[0])
      return
    }
    if (editing) props.onClearEdit()
    const bad = all.find((f) => f.size > MAX_FILE_BYTES || f.size === 0)
    if (bad) {
      setError(bad.size ? `"${bad.name}" is too large. Maximum size is 20 MB.` : `"${bad.name}" is empty`)
      return
    }
    if (all.length > 30) {
      setError('You can send up to 30 files at once')
      return
    }
    setError('')
    setFile(null)
    setFiles(all)
    textRef.current?.focus()
  }

  const isMedia = (f: File) => f.type.startsWith('image/') || f.type.startsWith('video/')

  async function sendFiles(body: string, silent: boolean) {
    const media = files.filter(isMedia)
    const other = files.filter((f) => !isMedia(f))
    let caption = body
    const total = files.length
    let done = 0
    const step = (n: number) => (p: number) => setProgress(Math.round(((done + (p / 100) * n) / total) * 100))
    for (let i = 0; i < media.length; i += 10) {
      const chunk = media.slice(i, i + 10)
      const reply = done === 0 ? replyTo?.id ?? null : null
      if (chunk.length === 1) applyNewMessage(await messagesApi.sendFile(chatId, chunk[0], caption, reply, step(1)))
      else (await messagesApi.sendAlbum(chatId, chunk, caption, reply, silent, step(chunk.length))).forEach(applyNewMessage)
      caption = ''
      done += chunk.length
    }
    for (const f of other) {
      applyNewMessage(await messagesApi.sendFile(chatId, f, caption, done === 0 ? replyTo?.id ?? null : null, step(1)))
      caption = ''
      done += 1
    }
    setFiles([])
  }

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

  const send = async (opts: { silent?: boolean; at?: Date } = {}) => {
    if (sending) return
    if (opts.silent === undefined && isChannel) opts = { ...opts, silent: silentPosts }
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

      const sc = secretChat()
      if (sc) {
        const queue = files.length ? files : file ? [file] : []
        if (!queue.length && !body) return
        setSending(true)
        if (queue.length) setProgress(0)
        let caption = body
        for (let i = 0; i < queue.length; i++) {
          const f = queue[i]
          const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'file'
          applyNewMessage(await secretApi.sendFile(sc, f, caption, i === 0 ? replyTo?.id ?? null : null, kind,
            (p) => setProgress(Math.round(((i + p / 100) / queue.length) * 100))))
          caption = ''
        }
        if (!queue.length) applyNewMessage(await secretApi.send(sc, body, replyTo?.id ?? null))
        setFiles([])
        setFile(null)
        if (fileRef.current) fileRef.current.value = ''
      } else if (opts.at && !file) {
        if (!body) return
        setSending(true)
        await scheduledApi.create(chatId, { text: body, send_at: opts.at.toISOString(), reply_to_id: replyTo?.id ?? null, silent: !!opts.silent })
        useUiStore.getState().pushToast('Message scheduled', `It will be sent ${opts.at.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`, 3000)
      } else if (files.length) {
        setSending(true)
        setProgress(0)
        await sendFiles(body, !!opts.silent)
        if (fileRef.current) fileRef.current.value = ''
      } else if (file) {
        setSending(true)
        setProgress(0)
        const msg = await messagesApi.sendFile(chatId, file, body, replyTo?.id ?? null, setProgress)
        applyNewMessage(msg)
        setFile(null)
        if (fileRef.current) fileRef.current.value = ''
      } else {
        if (!body) return
        setSending(true)
        const msg = await messagesApi.send(chatId, body, replyTo?.id ?? null, !!opts.silent)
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

  const applyFormat = (kind: 'bold' | 'italic' | 'strike' | 'mono' | 'spoiler' | 'link') => {
    const el = textRef.current
    if (!el || el.selectionStart === el.selectionEnd) return
    if (kind === 'link') {
      const url = window.prompt('Link URL', 'https://')
      if (!url || !/^https?:\/\/\S+$/.test(url.trim())) return
      onChange(wrapSelection(el, '[', `](${url.trim()})`))
      return
    }
    const marks = { bold: '**', italic: '__', strike: '~~', mono: '`', spoiler: '||' } as const
    onChange(wrapSelection(el, marks[kind]))
  }

  const updateFormatBar = () => {
    const el = textRef.current
    if (!el || el.selectionStart === el.selectionEnd || document.activeElement !== el) return setFormatBar(null)
    const r = el.getBoundingClientRect()
    setFormatBar({ left: r.left + 8, bottom: window.innerHeight - r.top + 10 })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && textRef.current && textRef.current.selectionStart !== textRef.current.selectionEnd) {
      const k = e.key.toLowerCase()
      const kind = !e.shiftKey && k === 'b' ? 'bold' : !e.shiftKey && k === 'i' ? 'italic'
        : e.shiftKey && k === 'x' ? 'strike' : e.shiftKey && k === 'm' ? 'mono' : e.shiftKey && k === 'p' ? 'spoiler'
          : e.shiftKey && k === 'k' ? 'link' : null
      if (kind) {
        e.preventDefault()
        e.stopPropagation()
        applyFormat(kind)
        return
      }
    }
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

  const sendGif = async (g: { saved_gif_id?: number; tenor_url?: string }) => {
    if (editing) return
    setError('')
    setPanelOpen(false)
    try {
      applyNewMessage(await gifsApi.send(chatId, g, replyTo?.id ?? null))
      props.onClearReply()
      props.onSent()
    } catch (e) {
      setError(errorMessage(e, 'GIF was not sent'))
    }
  }

  // --- voice messages -----------------------------------------------------
  const MAX_VOICE_SECONDS = 5 * 60

  const stopTracks = () => recorderRef.current?.stream.getTracks().forEach((t) => t.stop())

  useEffect(
    () => () => {
      // leaving the chat while recording throws the recording away
      discardRef.current = true
      clearInterval(recTimerRef.current)
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
      stopTracks()
    },
    [],
  )

  const startRecording = async () => {
    setError('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice messages are not supported in this browser')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      )
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      chunksRef.current = []
      discardRef.current = false
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data)
      rec.onstop = () => void finishRecording(rec.mimeType || mime || 'audio/webm')
      recorderRef.current = rec
      rec.start(250)
      recStartRef.current = Date.now()
      setRecSeconds(0)
      setRecording(true)
      recTimerRef.current = setInterval(() => {
        const secs = (Date.now() - recStartRef.current) / 1000
        setRecSeconds(secs)
        if (secs >= MAX_VOICE_SECONDS) stopRecording(false)
      }, 200)
    } catch {
      setError('Microphone access was denied. Allow it in your browser to record voice messages.')
    }
  }

  const stopRecording = (discard: boolean) => {
    discardRef.current = discard
    clearInterval(recTimerRef.current)
    setRecording(false)
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    stopTracks()
  }

  const finishRecording = async (mimeType: string) => {
    const duration = (Date.now() - recStartRef.current) / 1000
    if (discardRef.current || duration < 0.7 || chunksRef.current.length === 0) return
    const type = mimeType.split(';')[0]
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
    const file = new File(chunksRef.current, `voice.${ext}`, { type })
    setSending(true)
    try {
      const sc = secretChat()
      const msg = sc
        ? await secretApi.sendFile(sc, file, '', replyTo?.id ?? null, 'voice', undefined, duration)
        : await messagesApi.sendFile(chatId, file, '', replyTo?.id ?? null, undefined, duration)
      applyNewMessage(msg)
      props.onClearReply()
      props.onSent()
    } catch (e) {
      setError(errorMessage(e, 'Voice message was not sent'))
    } finally {
      setSending(false)
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files)
    if (pasted.length) {
      e.preventDefault()
      pickFiles(pasted)
    }
  }

  const canSend = !!file || files.length > 0 || !!text.trim() || (!!editing && !!editing.file_url)

  return (
    <div className="mx-auto w-full max-w-3xl px-2 pb-2 sm:px-4 sm:pb-4">
      {error && (
        <div className="mb-2 flex items-center justify-between rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600 shadow dark:bg-red-950 dark:text-red-300">
          <span>{error}</span>
          <button onClick={() => setError('')} aria-label={tr("Dismiss")}><CloseIcon width={16} height={16} /></button>
        </div>
      )}
      <div className="relative">
      {suggestions.length > 0 && (
        <div className="scroll-thin mb-1 max-h-64 overflow-y-auto rounded-2xl bg-white py-1 shadow-md dark:bg-night-800" data-testid="bot-commands" role="listbox">
          {suggestions.map((c) => (
            <button key={`${c.bot_id}-${c.command}`} role="option" aria-selected={false}
              className="flex w-full items-baseline gap-3 px-4 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-700"
              onClick={() => void sendCommand(commandText(c))}>
              <span className="font-medium text-brand-500">{commandText(c)}</span>
              <span className="truncate text-sm text-slate-500 dark:text-slate-400">{c.description}</span>
            </button>
          ))}
        </div>
      )}
      {panelOpen && (isSecret
        ? <EmojiPanel onEmoji={insertEmoji} onClose={() => setPanelOpen(false)} />
        : <EmojiPanel onEmoji={insertEmoji} onSticker={sendSticker} onGif={(g) => void sendGif(g)} onClose={() => setPanelOpen(false)} />)}
      {locationOpen && (
        <LocationModal chatId={chatId} replyToId={replyTo?.id ?? null} onClose={() => setLocationOpen(false)}
          onSent={(m) => { applyNewMessage(m); props.onClearReply(); props.onSent() }} />
      )}
      {contactOpen && <ContactPickModal chatId={chatId} onClose={() => setContactOpen(false)} onSent={(m) => { applyNewMessage(m); props.onSent() }} />}
      <div className="overflow-hidden rounded-2xl bg-white shadow-md dark:bg-night-800">
        {(replyTo || editing) && (
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 dark:border-night-700">
            {editing ? <EditIcon width={20} height={20} className="shrink-0 text-brand-500" /> : <ReplyIcon width={20} height={20} className="shrink-0 text-brand-500" />}
            <div className="min-w-0 flex-1 border-l-2 border-brand-500 pl-2 text-sm">
              <p className="font-medium text-brand-500">
                {editing ? tr("Edit message") : `Reply to ${replyTo?.sender?.display_name ?? 'message'}`}
              </p>
              <p className="truncate text-slate-500 dark:text-slate-400">{messagePreview((editing || replyTo)!)}</p>
            </div>
            <button className="icon-btn h-8 w-8" onClick={editing ? cancelEdit : props.onClearReply} aria-label={tr("Cancel")}>
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        )}

        {files.length > 0 && (
          <div className="border-b border-slate-100 px-3 py-2 dark:border-night-700" data-testid="files-preview">
            <div className="mb-1.5 flex items-center justify-between text-sm">
              <span className="font-medium">
                {files.length} {tr("files")}
                {files.filter(isMedia).length > 1 && <span className="font-normal text-slate-500 dark:text-slate-400"> {tr("· photos and videos are sent as an album")}</span>}
              </span>
              {progress !== null ? <span className="text-slate-500">{tr("Uploading…")} {progress}%</span> : (
                <button className="icon-btn h-7 w-7" onClick={() => setFiles([])} aria-label={tr("Remove all files")}><CloseIcon width={16} height={16} /></button>
              )}
            </div>
            <div className="scroll-thin flex gap-2 overflow-x-auto pb-1">
              {files.map((f, i) => (
                <div key={`${f.name}-${i}`} className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-night-700" title={f.name}>
                  {thumbs[i] ? (
                    <button className="h-full w-full" onClick={() => !sending && setEditImage(i)} aria-label={`Edit ${f.name}`}>
                      <img src={thumbs[i]!} alt="" className="h-full w-full object-cover" />
                    </button>
                  ) : (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-0.5 p-1 text-[10px] text-slate-500">
                      {f.type.startsWith('video/') ? '🎬' : <FileIcon width={18} height={18} />}
                      <span className="w-full truncate text-center">{f.name}</span>
                    </span>
                  )}
                  {!sending && (
                    <button className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-white"
                      onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                      <CloseIcon width={12} height={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {file && (
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 dark:border-night-700">
            {preview ? (
              <button className="group relative shrink-0" onClick={() => !sending && setEditImage(-1)} aria-label={tr("Edit photo")} title={tr("Edit photo")}>
                <img src={preview} alt="" className="h-14 w-14 rounded-lg object-cover" />
                <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 text-white opacity-0 transition group-hover:opacity-100">
                  <EditIcon width={18} height={18} />
                </span>
              </button>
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
              <button className="icon-btn h-8 w-8" onClick={() => setFile(null)} aria-label={tr("Remove file")}>
                <CloseIcon width={18} height={18} />
              </button>
            )}
          </div>
        )}

        {recording ? (
          <div className="flex items-center gap-2 p-1.5">
            <button className="icon-btn text-red-500" onClick={() => stopRecording(true)} aria-label={tr("Cancel recording")}>
              <TrashIcon width={22} height={22} />
            </button>
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
            <span className="font-mono text-[15px] tabular-nums">{formatDuration(recSeconds)}</span>
            <span className="flex-1 truncate text-sm text-slate-500 dark:text-slate-400">{tr("Recording… press send when done")}</span>
            <button className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500 text-white hover:bg-brand-600"
              onClick={() => stopRecording(false)} aria-label={tr("Send voice message")}>
              <SendIcon width={22} height={22} />
            </button>
          </div>
        ) : (
        <div className="flex items-end gap-1 p-1.5">
          <button className="icon-btn" data-emoji-toggle onClick={() => setPanelOpen((v) => !v)} aria-label={tr("Emoji and stickers")}
            aria-expanded={panelOpen}>
            <SmileIcon width={24} height={24} className={panelOpen ? 'text-brand-500' : ''} />
          </button>
          <div className="relative">
            <button className="icon-btn" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setAttachMenu(attachMenu ? false : { left: r.left, bottom: window.innerHeight - r.top + 8 })
            }} disabled={!!editing || sending} aria-label={tr("Attach")}>
              <PaperclipIcon width={22} height={22} />
            </button>
            {attachMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setAttachMenu(false)} />
                <div className="fixed z-40 w-52 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
                  style={{ left: attachMenu.left, bottom: attachMenu.bottom }}>
                  <button className="menu-item text-sm" aria-label={tr("Attach file")} onClick={() => { setAttachMenu(false); fileRef.current?.click() }}>
                    <FileIcon width={18} height={18} /> {tr("Photo or File")}
                  </button>
                  {!isSecret && (
                    <>
                      <button className="menu-item text-sm" onClick={() => { setAttachMenu(false); setPollOpen(true) }}>
                        <PollIcon width={18} height={18} /> {tr("Poll")}
                      </button>
                      <button className="menu-item text-sm" onClick={() => { setAttachMenu(false); setLocationOpen(true) }}>
                        <span className="w-[18px] text-center" aria-hidden>📍</span> {tr("Location")}
                      </button>
                      <button className="menu-item text-sm" onClick={() => { setAttachMenu(false); setContactOpen(true) }}>
                        <span className="w-[18px] text-center" aria-hidden>👤</span> {tr("Contact")}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          {commands.length > 0 && !editing && (
            <button className={`mb-1 flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm font-semibold text-white transition ${commandsOpen ? 'bg-brand-600' : 'bg-brand-500 hover:bg-brand-600'}`}
              onClick={() => setCommandsOpen((v) => !v)} aria-label={tr("Bot menu")} aria-expanded={commandsOpen}>
              {commandsOpen ? <CloseIcon width={16} height={16} /> : <span aria-hidden>≡</span>} {tr("Menu")}
            </button>
          )}
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => pickFiles(e.target.files)} />
          <textarea
            ref={textRef}
            rows={1}
            value={text}
            maxLength={MAX_TEXT + 100}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onSelect={updateFormatBar}
            onBlur={() => setTimeout(updateFormatBar, 150)}
            onPaste={onPaste}
            placeholder={file || files.length ? tr("Add a caption…") : isChannel ? tr("Broadcast a message…") : isSecret ? tr("Encrypted message") : tr("Message")}
            className="scroll-thin max-h-[180px] flex-1 resize-none bg-transparent px-1 py-2 text-[15px] outline-none placeholder:text-slate-400"
          />
          {isChannel && !editing && (
            <button className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:bg-slate-100 dark:hover:bg-night-700 ${
              silentPosts ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}
              onClick={toggleSilent} aria-label={silentPosts ? tr("Silent posts on") : tr("Silent posts off")} aria-pressed={silentPosts}
              title={silentPosts ? tr("Posts are sent without sound") : tr("Posts are sent with sound")}>
              {silentPosts ? <BellOffIcon width={22} height={22} /> : <BellIcon width={22} height={22} />}
            </button>
          )}
          {!canSend && !editing && !sending && !isSecret && (
            <button
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-brand-500 dark:text-slate-400 dark:hover:bg-night-700"
              onClick={() => setVideoNoteOpen(true)}
              aria-label={tr("Record video message")}
              title={tr("Record video message")}
            >
              <VideoNoteIcon width={22} height={22} />
            </button>
          )}
          {!canSend && !editing && !sending ? (
            <button
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-brand-500 dark:text-slate-400 dark:hover:bg-night-700"
              onClick={() => void startRecording()}
              aria-label={tr("Record voice message")}
              title={tr("Record voice message")}
            >
              <MicIcon width={22} height={22} />
            </button>
          ) : (
            <button
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition ${
                canSend ? 'bg-brand-500 text-white hover:bg-brand-600' : 'text-slate-400'
              }`}
              onClick={() => void send()}
              onContextMenu={(e) => {
                if (editing || isSecret) return
                e.preventDefault()
                setSendMenu(true)
              }}
              disabled={!canSend || sending}
              aria-label={editing ? tr("Save") : tr("Send")}
              title={editing ? undefined : tr("Right-click for more options")}
            >
              {sending ? <Spinner className="h-5 w-5" /> : editing ? <EditIcon width={20} height={20} /> : <SendIcon width={22} height={22} />}
            </button>
          )}
        </div>
        )}
      </div>
      </div>
      {sendMenu && (
        <div className="fixed inset-0 z-40" onClick={() => setSendMenu(false)} onContextMenu={(e) => { e.preventDefault(); setSendMenu(false) }}>
          <div className="absolute bottom-20 right-6 w-60 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
            onClick={(e) => e.stopPropagation()}>
            <button className="menu-item text-sm" onClick={() => { setSendMenu(false); void send({ silent: true }) }}>
              <BellOffIcon width={18} height={18} /> {tr("Send without sound")}
            </button>
            {!file && (
              <button className="menu-item text-sm" onClick={() => { setSendMenu(false); setSchedulePick(true) }}>
                <ClockIcon width={18} height={18} /> {tr("Schedule message")}
              </button>
            )}
          </div>
        </div>
      )}
      {formatBar && (
        <div className="fixed z-40 flex gap-0.5 rounded-xl bg-white p-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
          style={{ left: formatBar.left, bottom: formatBar.bottom }} onMouseDown={(e) => e.preventDefault()} data-testid="format-bar">
          {([
            ['bold', 'Bold', BoldIcon], ['italic', 'Italic', ItalicIcon], ['strike', 'Strikethrough', StrikeIcon],
            ['mono', 'Monospace', CodeIcon], ['spoiler', 'Spoiler', SpoilerIcon], ['link', 'Link', LinkIcon],
          ] as const).map(([kind, label, Icon]) => (
            <button key={kind} className="icon-btn h-9 w-9" aria-label={label} title={label} onClick={() => applyFormat(kind)}>
              <Icon width={18} height={18} />
            </button>
          ))}
        </div>
      )}
      {videoNoteOpen && (
        <VideoNoteRecorder chatId={chatId} replyToId={replyTo?.id ?? null} onClose={() => setVideoNoteOpen(false)}
          onSent={(m) => { applyNewMessage(m); props.onClearReply(); props.onSent() }} />
      )}
      {editImage !== null && (editImage === -1 ? file : files[editImage]) && (
        <ImageEditor file={(editImage === -1 ? file : files[editImage])!} onCancel={() => setEditImage(null)}
          onDone={(edited) => {
            if (editImage === -1) setFile(edited)
            else setFiles((fs) => fs.map((f, j) => (j === editImage ? edited : f)))
            setEditImage(null)
          }} />
      )}
      {pollOpen && (
        <CreatePollModal chatId={chatId} isChannel={isChannel} onClose={() => setPollOpen(false)}
          onCreated={(m) => { applyNewMessage(m); props.onSent() }} />
      )}
      {schedulePick && (
        <ScheduleTimeModal onClose={() => setSchedulePick(false)} onPick={(at) => { setSchedulePick(false); void send({ at }) }} />
      )}
    </div>
  )
}
