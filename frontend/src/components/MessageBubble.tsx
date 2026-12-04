import { memo, useEffect, useRef, useState } from 'react'
import { gifsApi, messagesApi } from '../api'
import { useSettings } from '../store/settings'
import type { Message } from '../types'
import { formatFileSize, formatTime, messagePreview } from '../utils/format'
import { nameColor } from '../utils/theme'
import PollView from './PollView'
import { VideoNotePlayer } from './VideoNote'
import LinkPreviewCard from './LinkPreviewCard'
import InlineKeyboard from './InlineKeyboard'
import AlbumGrid from './AlbumGrid'
import LocationBubble from './LocationMap'
import ContactCard from './ContactCard'
import { FormattedText, firstUrl, stripMarkup } from '../utils/markup'
import { defaultTranslateTarget, translateText } from '../utils/translate'
import { useUiStore } from '../store/ui'
import Avatar from './Avatar'
import { ChevronDownIcon, CopyIcon, FlagIcon, DownloadIcon, EditIcon, EyeIcon, FileIcon, ForwardIcon, PinIcon, ReplyIcon, Ticks, TranslateIcon, TrashIcon } from './Icons'
import { AudioPlayer, VoicePlayer } from './MediaPlayers'
import { tr } from '../i18n'

interface Props {
  message: Message
  mine: boolean
  isGroup: boolean
  showName: boolean
  showAvatar: boolean
  read: boolean
  highlighted: boolean
  onReply: (m: Message) => void
  onEdit: (m: Message) => void
  onDelete: (m: Message) => void
  onJump: (messageId: number) => void
  onOpenImage: (url: string) => void
  onOpenSticker: (stickerId: number) => void
  myId: number
  canPin: boolean
  isPinned: boolean
  onReact: (m: Message, emoji: string | null) => void
  onForward?: (m: Message) => void
  onPin: (m: Message, pin: boolean) => void
  onOpenUser: (userId: number) => void
  onOpenComments?: (m: Message) => void
  topicLabel?: string
  /** Channel posts: shown as from the channel, with a view counter */
  channelTitle?: string
  /** Can edit/delete (defaults to `mine`) */
  canManage?: boolean
  canReply?: boolean
  /** All items of an album (this message is its first item) */
  album?: Message[]
  /** Selection mode */
  selecting?: boolean
  selected?: boolean
  onToggleSelect?: (m: Message) => void
  onStartSelect?: (m: Message) => void
  /** Channel posts with signatures on: the author's name next to the time */
  signature?: string
  channelColor?: string
  /** Reactions allowed in this chat (null/undefined = all) */
  allowedReactions?: string[] | null
  onReport?: (m: Message) => void
  canEdit?: boolean
  canDelete?: boolean
}

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👎']

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s){1,12}$/u

function isBigEmoji(text: string): boolean {
  if (!text || !EMOJI_ONLY.test(text)) return false
  const count = [...text.replace(/\s|\u200d|\ufe0f|\p{Emoji_Modifier}/gu, '')].length
  return count >= 1 && count <= 3
}

function MessageBubble(props: Props) {
  const { message: lead, mine, isGroup, showName, showAvatar, read, highlighted, album } = props
  // An album shows its caption (kept on one item, normally the first) under the grid
  const captioned = album?.find((x) => x.text) ?? lead
  const m = album ? { ...lead, text: captioned.text, edited_at: captioned.edited_at ?? lead.edited_at } : lead
  const bubbleMode = useSettings((s) => s.bubbleMode)
  const [translated, setTranslated] = useState<string | null>(null)
  const previewUrl = !m.file_type && m.text ? firstUrl(m.text) : null
  const translate = async () => {
    try {
      setTranslated('…')
      setTranslated(await translateText(stripMarkup(m.text), useSettings.getState().translateTo || defaultTranslateTarget()))
    } catch (e) {
      setTranslated(null)
      useUiStore.getState().pushToast('Translation', (e as Error).message, 5000)
    }
  }
  const alignRight = mine && bubbleMode
  const largeEmoji = useSettings((s) => s.largeEmoji)
  const big = largeEmoji && !m.file_type && !m.reply_to && isBigEmoji(m.text)
  const [menuOpen, setMenuOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('touchstart', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('touchstart', close)
    }
  }, [menuOpen])

  const download = async () => {
    if (!m.file_name) return
    if (m.decrypted && m.file_url?.startsWith('blob:')) {
      // secret chats: the file is already decrypted in memory
      const a = document.createElement('a')
      a.href = m.file_url
      a.download = m.file_name
      a.click()
      return
    }
    setDownloading(true)
    try {
      await messagesApi.download(m.id, m.file_name)
    } catch {
      window.alert('Download failed')
    } finally {
      setDownloading(false)
    }
  }

  const copy = async () => {
    setMenuOpen(false)
    try {
      await navigator.clipboard.writeText(stripMarkup(m.text))
    } catch {
      /* clipboard may be unavailable over http */
    }
  }

  const bubbleColor = mine
    ? 'bg-bubble-out dark:bg-bubble-outdark'
    : 'bg-bubble-in dark:bg-bubble-indark'
  const metaColor = mine ? 'text-emerald-700/80 dark:text-sky-200/70' : 'text-slate-400 dark:text-slate-500'
  const isImage = !album && m.file_type === 'image' && m.file_url
  const imageOnly = (isImage || !!album) && !m.text && !m.reply_to
  const isSticker = m.file_type === 'sticker' && !!m.file_url
  const isVideo = !album && m.file_type === 'video' && !!m.file_url
  const myReaction = m.reactions.find((r) => r.user_ids.includes(props.myId))?.emoji ?? null
  const allowed = props.allowedReactions
  const quickReactions = allowed == null ? QUICK_REACTIONS : allowed.slice(0, 8)
  const canReact = (e: string) => allowed == null || allowed.includes(e)
  // Stickers and emoji-only messages are drawn without a bubble, like Telegram
  const isVideoNote = m.file_type === 'video_note' && !!m.file_url
  const bare = isSticker || big || isVideoNote
  const onDark = imageOnly || bare

  const meta = (
    <span className={`ml-2 inline-flex translate-y-1 items-center gap-1 whitespace-nowrap text-[11px] ${onDark ? 'text-white' : metaColor}`}>
      {m.views != null && (
        <span className="inline-flex items-center gap-0.5" title={`${m.views} views`}>
          <EyeIcon width={13} height={13} /> {m.views >= 1000 ? `${(m.views / 1000).toFixed(1)}K` : m.views}
        </span>
      )}
      {props.signature && <span className="max-w-[120px] truncate">{props.signature}</span>}
      {m.edited_at && <span>{tr("edited")}</span>}
      {formatTime(m.created_at)}
      {mine && <Ticks read={read} className={onDark ? 'text-white' : read ? 'text-brand-500 dark:text-sky-300' : ''} />}
    </span>
  )

  return (
    <div
      id={`msg-${m.id}`}
      className={`group flex items-end gap-2 px-2 sm:px-4 ${alignRight ? 'justify-end' : 'justify-start'} ${highlighted ? 'msg-highlight rounded-lg' : ''} ${
        props.selecting ? 'cursor-pointer' : ''} ${props.selected ? 'bg-brand-500/15' : ''}`}
      onClickCapture={props.selecting ? (e) => { e.preventDefault(); e.stopPropagation(); props.onToggleSelect?.(lead) } : undefined}
      data-selected={props.selected || undefined}
    >
      {props.selecting && (
        <span role="checkbox" aria-checked={!!props.selected} aria-label={tr("Select message")}
          className={`mb-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs text-white ${
            props.selected ? 'border-brand-500 bg-brand-500' : 'border-white/80 bg-black/10'} ${alignRight ? 'order-last' : ''}`}>
          {props.selected && '✓'}
        </span>
      )}
      {isGroup && !mine && (
        <div className="w-9 shrink-0">
          {showAvatar && m.sender && (
            <button onClick={() => props.onOpenUser(m.sender!.id)} aria-label={m.sender.display_name}>
              <Avatar id={m.sender.id} name={m.sender.display_name} url={m.sender.avatar_url} size={36} />
            </button>
          )}
        </div>
      )}
      <div ref={ref} className="relative max-w-[85%] sm:max-w-[70%]">
        <div
          className={
            bare
              ? 'relative'
              : `relative overflow-hidden rounded-2xl shadow-sm ${bubbleColor} ${
                  mine ? (showAvatar ? 'rounded-br-md' : '') : showAvatar ? 'rounded-bl-md' : ''
                } ${imageOnly ? '' : 'px-3 py-1.5'}`
          }
          onContextMenu={(e) => {
            e.preventDefault()
            setMenuOpen(true)
          }}
          onDoubleClick={(e) => {
            // Double-click = quick reaction, like Telegram Desktop
            if ((e.target as HTMLElement).closest('button, a, audio, video')) return
            window.getSelection()?.removeAllRanges()
            const quick = canReact('❤️') ? '❤️' : quickReactions[0]
            if (quick) props.onReact(m, myReaction === quick ? null : quick)
          }}
        >
          {props.channelTitle && showName && (
            <p className={`mb-0.5 block text-sm font-semibold text-brand-500 ${bare ? 'rounded-full bg-white/90 px-2 dark:bg-night-800/90' : ''}`}
              style={props.channelColor ? { color: props.channelColor } : undefined}>
              {props.channelTitle}
            </p>
          )}
          {props.topicLabel && (
            <p className="mb-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">#{props.topicLabel}</p>
          )}
          {showName && isGroup && !mine && m.sender && (
            <button className={`mb-0.5 block text-sm font-semibold ${bare ? 'rounded-full bg-white/90 px-2 dark:bg-night-800/90' : ''}`}
              style={{ color: nameColor(m.sender.id, m.sender.name_color) }} onClick={() => props.onOpenUser(m.sender!.id)}>
              {m.sender.display_name}
            </button>
          )}

          {m.forward_from_name && (
            <p className={`mb-0.5 text-[13px] text-brand-600 dark:text-brand-400 ${bare ? 'rounded-full bg-white/90 px-2 dark:bg-night-800/90' : ''} ${imageOnly ? 'px-3 pt-1.5' : ''}`}>
              {tr("Forwarded from")} <span className="font-semibold">{m.forward_from_name}</span>
            </p>
          )}

          {m.reply_to && (
            <button
              className={`mb-1 block w-full rounded-md border-l-[3px] border-brand-500 px-2 py-1 text-left text-sm ${
                bare ? 'bg-white/95 shadow-sm dark:bg-night-800/95' : 'bg-brand-500/10'
              } ${imageOnly ? 'm-2' : ''}`}
              onClick={() => !m.reply_to!.deleted && props.onJump(m.reply_to!.id)}
            >
              <span className="block truncate font-medium text-brand-600 dark:text-brand-400">
                {m.reply_to.deleted ? tr("Deleted message") : m.reply_to.sender_name}
              </span>
              {!m.reply_to.deleted && (
                <span className="block truncate text-slate-600 dark:text-slate-300">{messagePreview(m.reply_to)}</span>
              )}
            </button>
          )}

          {album && (
            <div className={imageOnly ? '' : '-mx-3 mb-1 mt-0.5'}>
              <AlbumGrid items={album} onOpenImage={props.onOpenImage} />
            </div>
          )}
          {isImage && (
            <button className={`block ${imageOnly ? '' : '-mx-3 mb-1 mt-0.5'}`} onClick={() => props.onOpenImage(m.file_url!)}>
              <img src={m.file_url!} alt={m.file_name || tr("Photo")} loading="lazy"
                className="max-h-[360px] w-full min-w-[160px] max-w-[420px] object-cover" />
            </button>
          )}
          {imageOnly && <div className="absolute bottom-1.5 right-2 rounded-full bg-black/40 px-1.5 py-0.5">{meta}</div>}

          {isVideoNote && <VideoNotePlayer url={m.file_url!} duration={m.duration} />}
          {isSticker && (
            <button className="block" onClick={() => m.sticker_id && props.onOpenSticker(m.sticker_id)} title={m.file_name ?? tr("Sticker")}>
              <img src={m.file_url!} alt={m.file_name || tr("Sticker")} loading="lazy" className="h-40 w-40 object-contain sm:h-44 sm:w-44" draggable={false} />
            </button>
          )}
          {big && (
            <div className="text-6xl leading-tight">{m.text}</div>
          )}
          {bare && (
            <div className={`mt-0.5 flex ${mine ? 'justify-end' : ''}`}>
              <span className="rounded-full bg-black/35 px-1.5 pb-1 pt-0.5">{meta}</span>
            </div>
          )}

          {m.location && <LocationBubble message={m} mine={mine} />}
          {m.contact && <ContactCard contact={m.contact} />}
          {m.file_type === 'gif' && m.file_url && (
            <div className="relative -mx-3 mb-1 mt-0.5" data-testid="gif">
              {/\.gif$/i.test(m.file_url)
                ? <img src={m.file_url} alt="GIF" className="max-h-[300px] w-full min-w-[160px] max-w-[320px] object-contain" />
                : <video src={m.file_url} autoPlay loop muted playsInline preload="auto" className="max-h-[300px] w-full min-w-[160px] max-w-[320px] bg-black/5" />}
              <span className="absolute left-2 top-2 rounded bg-black/45 px-1.5 text-[11px] font-bold text-white">{tr("GIF")}</span>
            </div>
          )}
          {isVideo && (
            <div className="-mx-3 mb-1 mt-0.5">
              <video src={m.file_url!} controls preload="metadata" playsInline className="max-h-[360px] w-full min-w-[220px] max-w-[420px] bg-black" />
            </div>
          )}
          {m.file_type === 'voice' && m.file_url && (
            <VoicePlayer url={m.file_url} duration={m.duration} seed={m.id} mine={mine} />
          )}
          {m.file_type === 'audio' && m.file_url && <AudioPlayer url={m.file_url} name={m.file_name} />}

          {m.file_type === 'poll' && m.poll && <PollView message={m} mine={props.canManage ?? mine} />}

          {m.file_type === 'file' && (
            <button onClick={download} className="my-1 flex max-w-full items-center gap-3 text-left" disabled={downloading}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-500 text-white">
                {downloading ? <DownloadIcon width={20} height={20} className="animate-pulse" /> : <FileIcon width={20} height={20} />}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{m.file_name}</span>
                <span className="block text-sm text-slate-500 dark:text-slate-400">
                  {formatFileSize(m.file_size)} · {downloading ? tr("Downloading…") : tr("Download")}
                </span>
              </span>
            </button>
          )}

          {!imageOnly && !bare && (
            <div className="text-msg whitespace-pre-wrap break-words leading-snug">
              {m.text && m.file_type !== 'poll' && <FormattedText text={m.text} />}
              <span className="float-right">{meta}</span>
              {translated && (
                <span className="mt-1 block border-t border-black/10 pt-1 text-[0.95em] dark:border-white/10">
                  <span className="mb-0.5 flex items-center gap-1 text-xs font-medium text-brand-500">
                    {tr("Translated ·")} <button className="hover:underline" onClick={(e) => { e.stopPropagation(); setTranslated(null) }}>{tr("Show original")}</button>
                  </span>
                  {translated}
                </span>
              )}
              {previewUrl && <LinkPreviewCard url={previewUrl} />}
            </div>
          )}
        </div>

        {m.reply_markup && !m.deleted && <InlineKeyboard message={m} />}
        {props.onOpenComments && m.comments_count != null && (
          <button onClick={() => props.onOpenComments!(m)} data-testid="comments-button"
            className="mt-1 flex w-full max-w-[420px] items-center justify-between rounded-xl bg-white/90 px-3 py-1.5 text-sm font-medium text-brand-500 shadow-sm hover:bg-white dark:bg-night-800/90">
            <span>💬 {m.comments_count ? `${m.comments_count} ${m.comments_count === 1 ? 'comment' : 'comments'}` : tr("Leave a comment")}</span>
            <span aria-hidden>›</span>
          </button>
        )}
        {m.reactions.length > 0 && (
          <div className={`mt-1 flex flex-wrap gap-1 ${mine ? 'justify-end' : ''}`}>
            {m.reactions.map((r) => {
              const mineR = r.user_ids.includes(props.myId)
              return (
                <button
                  key={r.emoji}
                  onClick={() => props.onReact(m, mineR ? null : r.emoji)}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-sm shadow-sm transition ${
                    mineR ? 'bg-brand-500 text-white' : 'bg-white/90 text-slate-700 hover:bg-white dark:bg-night-700/90 dark:text-slate-200'
                  }`}
                  aria-label={`${r.emoji} ${r.count}`}
                  aria-pressed={mineR}
                >
                  <span>{r.emoji}</span>
                  <span className="text-xs font-semibold">{r.count}</span>
                </button>
              )
            })}
          </div>
        )}

        <button
          className={`absolute top-1 ${mine ? '-left-8' : '-right-8'} flex h-7 w-7 items-center justify-center rounded-full bg-black/20 text-white opacity-0 transition group-hover:opacity-100 max-sm:opacity-60`}
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={tr("Message actions")}
        >
          <ChevronDownIcon width={16} height={16} />
        </button>

        {menuOpen && (
          <div className={`absolute z-20 mt-1 w-56 overflow-hidden rounded-xl bg-white py-1 text-slate-800 shadow-xl ring-1 ring-black/5 dark:bg-night-700 dark:text-slate-100 ${mine ? 'right-0' : 'left-0'}`}>
            {quickReactions.length > 0 && (
            <div className="flex justify-between border-b border-slate-100 px-2 pb-1.5 pt-0.5 dark:border-night-600">
              {quickReactions.map((e) => (
                <button key={e} onClick={() => { setMenuOpen(false); props.onReact(m, myReaction === e ? null : e) }}
                  className={`flex h-8 w-6 items-center justify-center rounded-full text-lg transition hover:scale-125 ${myReaction === e ? 'bg-brand-500/20' : ''}`}
                  aria-label={`React ${e}`}>
                  {e}
                </button>
              ))}
            </div>
            )}
            {props.canReply !== false && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onReply(m) }}>
                <ReplyIcon width={18} height={18} /> {tr("Reply")}
              </button>
            )}
            {props.onForward && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onForward!(lead) }}>
                <ForwardIcon width={18} height={18} /> {tr("Forward")}
              </button>
            )}
            {props.onStartSelect && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onStartSelect!(lead) }}>
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-current text-[10px]">✓</span> {tr("Select")}
              </button>
            )}
            {props.canPin && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onPin(m, !props.isPinned) }}>
                <PinIcon width={18} height={18} /> {props.isPinned ? tr("Unpin") : tr("Pin")}
              </button>
            )}
            {m.text && (
              <button className="menu-item text-sm" onClick={copy}>
                <CopyIcon width={18} height={18} /> {tr("Copy text")}
              </button>
            )}
            {m.text && m.file_type !== 'poll' && !translated && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); void translate() }}>
                <TranslateIcon width={18} height={18} /> {tr("Translate")}
              </button>
            )}
            {(m.file_type === 'gif' || (m.file_type === 'image' && /\.gif$/i.test(m.file_name ?? ''))) && (
              <button className="menu-item text-sm" onClick={() => {
                setMenuOpen(false)
                gifsApi.save(m.id).then(() => useUiStore.getState().pushToast('GIF saved', 'Find it in the GIF tab.', 2000))
                  .catch(() => useUiStore.getState().pushToast('GIF', 'Could not save this GIF', 2500))
              }}>
                <span className="w-[18px] text-center text-[10px] font-bold">{tr("GIF")}</span> {tr("Save GIF")}
              </button>
            )}
            {(m.file_type === 'image' || m.file_type === 'file' || m.file_type === 'video' || m.file_type === 'audio' || m.file_type === 'voice') && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); void download() }}>
                <DownloadIcon width={18} height={18} /> {tr("Download")}
              </button>
            )}
            {(props.canEdit ?? props.canManage ?? mine) && !isSticker && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onEdit(captioned) }}>
                <EditIcon width={18} height={18} /> {tr("Edit")}
              </button>
            )}
            {props.onReport && !mine && (
              <button className="menu-item text-sm" onClick={() => { setMenuOpen(false); props.onReport!(lead) }}>
                <FlagIcon width={18} height={18} /> {tr("Report")}
              </button>
            )}
            {(props.canDelete ?? props.canManage ?? mine) && (
              <button className="menu-item text-sm text-red-500" onClick={() => { setMenuOpen(false); props.onDelete(lead) }}>
                <TrashIcon width={18} height={18} /> {tr("Delete")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(MessageBubble)
