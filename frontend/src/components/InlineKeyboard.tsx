import { useEffect, useState } from 'react'
import { botsApi } from '../api'
import { errorMessage } from '../api/client'
import { useUiStore } from '../store/ui'
import type { InlineButton, Message } from '../types'
import Spinner from './Spinner'

/** Buttons a bot attached under its message (callback buttons and links). */
export default function InlineKeyboard({ message }: { message: Message }) {
  const rows = message.reply_markup?.inline_keyboard ?? []
  const [pending, setPending] = useState<string | null>(null)

  // The spinner stops when the bot answers (or after a while, like Telegram)
  useEffect(() => {
    if (pending === null) return
    const stop = () => setPending(null)
    const t = window.setTimeout(stop, 8000)
    window.addEventListener('chatgram:callback-answer', stop)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('chatgram:callback-answer', stop)
    }
  }, [pending])

  if (!rows.length) return null

  const press = async (b: InlineButton, key: string) => {
    if (b.url) {
      window.open(b.url, '_blank', 'noopener,noreferrer')
      return
    }
    if (!b.callback_data || pending) return
    setPending(key)
    try {
      await botsApi.press(message.id, b.callback_data)
    } catch (e) {
      setPending(null)
      useUiStore.getState().pushToast('Bot', errorMessage(e), 4000)
    }
  }

  return (
    <div className="mt-1 flex w-full max-w-[420px] flex-col gap-1" data-testid="inline-keyboard">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-1">
          {row.map((b, j) => {
            const key = `${i}-${j}`
            return (
              <button
                key={key}
                onClick={() => void press(b, key)}
                className="relative flex min-h-[36px] min-w-0 flex-1 items-center justify-center rounded-xl bg-black/25 px-2 text-sm font-medium text-white backdrop-blur-sm transition hover:bg-black/35"
              >
                {pending === key ? <Spinner className="h-4 w-4" /> : <span className="truncate">{b.text}</span>}
                {b.url && <span className="absolute right-1.5 top-1 text-[10px] opacity-80" aria-hidden>↗</span>}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
