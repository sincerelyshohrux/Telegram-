import { locale, tr } from '../i18n'
import { stripMarkup } from './markup'
const pad = (n: number) => String(n).padStart(2, '0')

export function formatTime(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function isSameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b))
}

const DAY = 24 * 60 * 60 * 1000

/** Label for the date separator between messages. */
export function formatDateSeparator(iso: string): string {
  const d = new Date(iso)
  const diff = (startOfDay(new Date()) - startOfDay(d)) / DAY
  if (diff === 0) return tr('Today')
  if (diff === 1) return tr('Yesterday')
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(locale(), {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

/** Short timestamp for the chat list: time today, weekday this week, date otherwise. */
export function formatChatListTime(iso: string): string {
  const d = new Date(iso)
  const diff = (startOfDay(new Date()) - startOfDay(d)) / DAY
  if (diff === 0) return formatTime(iso)
  if (diff < 7) return d.toLocaleDateString(locale(), { weekday: 'short' })
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`
}

export function formatLastSeen(iso: string | null): string {
  if (!iso) return tr('last seen recently')
  const d = new Date(iso)
  const mins = Math.floor((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return tr('last seen just now')
  if (mins < 60) return mins === 1 ? tr('last seen 1 minute ago') : tr('last seen {n} minutes ago', { n: mins })
  const diff = (startOfDay(new Date()) - startOfDay(d)) / DAY
  if (diff === 0) return tr('last seen today at {time}', { time: formatTime(iso) })
  if (diff === 1) return tr('last seen yesterday at {time}', { time: formatTime(iso) })
  return tr('last seen {date}', { date: `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` })
}

export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(seconds || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

const COLORS = [
  'from-rose-400 to-red-500',
  'from-orange-400 to-amber-500',
  'from-violet-400 to-purple-500',
  'from-emerald-400 to-green-500',
  'from-cyan-400 to-sky-500',
  'from-blue-400 to-indigo-500',
  'from-pink-400 to-fuchsia-500',
]

export function avatarColor(id: number): string {
  return COLORS[Math.abs(id) % COLORS.length]
}

export function messagePreview(m: {
  text: string
  file_type: 'image' | 'video' | 'audio' | 'voice' | 'file' | 'sticker' | 'poll' | 'video_note' | 'gif' | null
  file_name?: string | null
  deleted?: boolean
  album_id?: string | null
  location?: { live_until?: string } | null
  contact?: { name: string } | null
  service?: string | null
  sender?: { display_name: string } | null
  encrypted?: string | null
  decrypted?: boolean
}): string {
  if (m.deleted) return tr('Deleted message')
  if (m.encrypted && !m.decrypted) return `🔒 ${tr('Encrypted message')}`
  if (m.service) return serviceText(m.service, m.sender?.display_name ?? tr('Someone'))
  if (m.location) return m.location.live_until ? `📍 ${tr('Live location')}` : `📍 ${tr('Location')}`
  if (m.contact) return `👤 ${m.contact.name}`
  if (m.file_type === 'gif') return m.text ? `GIF, ${m.text}` : 'GIF'
  if (m.album_id && !m.text && (m.file_type === 'image' || m.file_type === 'video')) return `🖼 ${tr('Album')}`
  if (m.file_type === 'sticker') return `${m.file_name || ''} ${tr('Sticker')}`.trim()
  if (m.file_type === 'voice') return `🎤 ${tr('Voice message')}`
  if (m.file_type === 'poll') return `📊 ${m.text}`
  if (m.file_type === 'video_note') return `📹 ${tr('Video message')}`
  if (m.file_type === 'video') return m.text ? `🎬 ${m.text}` : `🎬 ${tr('Video')}`
  if (m.file_type === 'audio') return `🎵 ${m.file_name || tr('Audio')}`
  if (m.file_type === 'image') return m.text ? `🖼 ${m.text}` : `🖼 ${tr('Photo')}`
  if (m.file_type === 'file') return m.text ? `📎 ${stripMarkup(m.text)}` : `📎 ${m.file_name || tr('File')}`
  return stripMarkup(m.text)
}

/** "just now", "5m ago", "3h ago" (stories). */
export function formatAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return tr('just now')
  if (s < 3600) return tr('{n}m ago', { n: Math.floor(s / 60) })
  if (s < 86400) return tr('{n}h ago', { n: Math.floor(s / 3600) })
  return tr('{n}d ago', { n: Math.floor(s / 86400) })
}

/** "17 May 1999" (+ 🎂 on the day). */
export function formatBirthday(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const text = date.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })
  return isBirthdayToday(iso) ? `${text} 🎂 ${tr('today!')}` : text
}

export function isBirthdayToday(iso: string | null | undefined): boolean {
  if (!iso) return false
  const [, m, d] = iso.split('-').map(Number)
  const now = new Date()
  return now.getMonth() + 1 === m && now.getDate() === d
}

const TTL_NAMES: Record<string, string> = { '86400': '1 day', '604800': '1 week', '2592000': '1 month' }

/** Text of a service message ("Ava set messages to auto-delete in 1 day"). */
export function serviceText(code: string, who: string): string {
  const [kind, value] = code.split(':')
  if (kind === 'ttl') {
    return value === '0'
      ? tr('{who} disabled the auto-delete timer', { who })
      : tr('{who} set messages to auto-delete in {time}', { who, time: tr(TTL_NAMES[value] ?? `${value} s`) })
  }
  return code
}
