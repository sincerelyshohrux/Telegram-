import { useSettings } from '../store/settings'
import type { Chat, Message } from '../types'
import { messagePreview } from './format'

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

let audioCtx: AudioContext | null = null

/** Short two-note "ding" made with Web Audio (no sound file needed). */
export function playMessageSound() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    audioCtx = audioCtx ?? new Ctx()
    const ctx = audioCtx
    const now = ctx.currentTime
    ;[880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const start = now + i * 0.09
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25)
      osc.connect(gain).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.26)
    })
  } catch {
    /* audio may be blocked until the user interacts with the page */
  }
}

/** Notify about an incoming message according to the user's settings. */
export function notifyMessage(msg: Message, chat: Chat | undefined, onOpen: () => void) {
  const s = useSettings.getState()
  if (!s.notifications) return
  if (chat?.type === 'group' ? !s.notifyGroups : !s.notifyPrivate) return
  if (msg.silent || isMuted(chat)) return

  if (s.sound) playMessageSound()

  if (!notificationsSupported() || Notification.permission !== 'granted' || document.visibilityState === 'visible') return
  const sender = msg.sender?.display_name ?? 'New message'
  const title = chat?.type === 'group' ? `${sender} @ ${chat.title}` : sender
  const body = s.showMessageText ? messagePreview(msg) : 'New message'
  try {
    const n = new Notification(title, {
      body,
      tag: `chat-${msg.chat_id}`,
      icon: msg.sender?.avatar_url ?? '/favicon.svg',
    })
    n.onclick = () => {
      window.focus()
      onOpen()
      n.close()
    }
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

export function isMuted(chat: Chat | undefined | null): boolean {
  return !!chat?.muted_until && new Date(chat.muted_until).getTime() > Date.now()
}
