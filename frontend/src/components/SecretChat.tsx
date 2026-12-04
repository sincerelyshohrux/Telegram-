import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { secretApi } from '../api'
import { errorMessage } from '../api/client'
import { tr } from '../i18n'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import type { Chat } from '../types'
import { fingerprint, secretSupported } from '../utils/secret'
import { LockIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'

const peerName = (chat: Chat) => chat.peer?.first_name || chat.title

/** The card shown in an empty secret chat, like Telegram's. */
export function SecretIntro({ chat }: { chat: Chat }) {
  const s = chat.secret
  const head = s?.is_initiator
    ? tr('You have invited {name} to join a secret chat.', { name: peerName(chat) })
    : tr('{name} invited you to join a secret chat.', { name: peerName(chat) })
  return (
    <div className="flex justify-center py-12" data-testid="secret-intro">
      <div className="max-w-xs rounded-2xl bg-black/30 px-5 py-4 text-sm text-white backdrop-blur">
        <p className="mb-2 text-center font-semibold">{head}</p>
        <p className="mb-1.5 font-semibold">{tr('Secret chats:')}</p>
        <ul className="space-y-1">
          {[tr('Use end-to-end encryption'), tr('Leave no trace on our servers'), tr('Live only on this device'), tr('Do not allow forwarding')].map((t) => (
            <li key={t} className="flex items-center gap-2"><LockIcon width={14} height={14} className="shrink-0" /> {t}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Bottom bar while a secret chat isn't usable (invitation, waiting, closed). */
export function SecretBar({ chat }: { chat: Chat }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const s = chat.secret
  if (!s) return null

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const remove = () => run(async () => {
    await secretApi.remove(chat.id)
    navigate('/')
    useChatsStore.getState().remove(chat.id)
    useMessagesStore.getState().dropChat(chat.id)
  })
  const accept = () => run(async () => {
    const c = await secretApi.accept(chat.id)
    useChatsStore.getState().upsert(c)
  })

  let body
  if (s.state === 'pending' && !s.is_initiator) {
    body = secretSupported() ? (
      <div className="flex gap-2">
        <button onClick={() => void remove()} disabled={busy}
          className="flex-1 rounded-full bg-white/95 px-6 py-2.5 font-semibold text-red-500 shadow-sm hover:bg-white dark:bg-night-800/95">
          {tr('Decline')}
        </button>
        <button onClick={() => void accept()} disabled={busy} data-testid="secret-accept"
          className="flex-1 rounded-full bg-emerald-500 px-6 py-2.5 font-semibold text-white shadow-sm hover:bg-emerald-600">
          {busy ? <Spinner className="mx-auto h-5 w-5" /> : tr('Accept')}
        </button>
      </div>
    ) : (
      <span className="rounded-full bg-white/95 px-6 py-2.5 text-sm text-slate-500 shadow-sm dark:bg-night-800/95">
        {tr('This browser can\'t open secret chats')}
      </span>
    )
  } else if (s.state === 'pending') {
    body = (
      <div className="flex flex-col items-center gap-2">
        <span className="rounded-full bg-white/95 px-6 py-2.5 text-sm text-slate-500 shadow-sm dark:bg-night-800/95" data-testid="secret-waiting">
          {tr('Waiting for {name} to accept…', { name: peerName(chat) })}
        </span>
        <button onClick={() => void remove()} disabled={busy} className="text-sm font-semibold text-white drop-shadow">{tr('Cancel')}</button>
      </div>
    )
  } else {
    body = (
      <div className="flex flex-col items-center gap-2">
        <span className="rounded-full bg-white/95 px-6 py-2.5 text-sm text-slate-500 shadow-sm dark:bg-night-800/95">
          {tr('This secret chat was closed on another device')}
        </span>
        <button onClick={() => void remove()} disabled={busy}
          className="rounded-full bg-white/95 px-6 py-2 font-semibold text-red-500 shadow-sm dark:bg-night-800/95">
          {tr('Delete secret chat')}
        </button>
      </div>
    )
  }
  return (
    <div className="relative z-10 flex flex-col items-center p-3">
      <div className="w-full max-w-md">{body}</div>
      {error && <p className="mt-1 text-sm text-red-500">{error}</p>}
    </div>
  )
}

/** Compare this picture with your friend's: if they match, nobody is listening in. */
export function EncryptionKeyModal({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [fp, setFp] = useState<{ emoji: string[]; hex: string[] } | null | undefined>(undefined)
  useEffect(() => {
    let cancelled = false
    fingerprint(chat).then((f) => !cancelled && setFp(f)).catch(() => !cancelled && setFp(null))
    return () => { cancelled = true }
  }, [chat])
  return (
    <Modal title={tr('Encryption key')} onClose={onClose}>
      <div className="flex flex-col items-center gap-4 p-5 text-center" data-testid="encryption-key">
        {fp === undefined ? <Spinner className="h-7 w-7" /> : fp === null ? (
          <p className="text-slate-500">{tr('The key is not ready yet: {name} hasn\'t accepted.', { name: peerName(chat) })}</p>
        ) : (
          <>
            <div className="text-5xl tracking-widest">{fp.emoji.join(' ')}</div>
            <div className="grid grid-cols-4 gap-x-4 gap-y-1 font-mono text-lg">
              {fp.hex.map((h, i) => <span key={i}>{h}</span>)}
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {tr('This image and text were derived from the encryption key for this secret chat with {name}. If they look the same on {name}\'s device, end-to-end encryption is guaranteed.', { name: peerName(chat) })}
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
