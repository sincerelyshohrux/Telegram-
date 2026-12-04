import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { blocksApi, chatsApi, secretApi, usersApi } from '../api'
import { secretSupported } from '../utils/secret'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import { useUiStore } from '../store/ui'
import type { User } from '../types'
import { prettyPhone } from '../utils/countries'
import { formatBirthday, formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import Modal from './Modal'
import Spinner from './Spinner'
import ContactModal from './ContactModal'
import SharedMedia from './SharedMedia'
import { contactName, useContactsStore } from '../store/contacts'
import { tr } from '../i18n'

/** Another user's profile (your own lives in Settings → My Profile). */
export default function ProfileModal({ userId, onClose }: { userId: number; onClose: () => void }) {
  const presence = useChatsStore((s) => s.presence[userId])
  const [user, setUser] = useState<User | null>(null)
  const [error, setError] = useState('')
  const [editContact, setEditContact] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const privateChatId = useChatsStore((s) => s.chats.find((c) => c.type === 'private' && c.peer?.id === userId)?.id)
  useEffect(() => {
    blocksApi.list().then((l) => setBlocked(l.some((u) => u.id === userId))).catch(() => undefined)
  }, [userId])
  const toggleBlock = async () => {
    if (!blocked && !window.confirm('Block this user? They won\'t be able to message or call you.')) return
    try {
      if (blocked) await blocksApi.unblock(userId)
      else await blocksApi.block(userId)
      setBlocked(!blocked)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  const contact = useContactsStore((s) => s.contacts.find((c) => c.user.id === userId))
  const navigate = useNavigate()

  useEffect(() => {
    usersApi
      .get(userId)
      .then(setUser)
      .catch((e) => setError(errorMessage(e, 'Could not load profile')))
  }, [userId])

  const startSecret = async () => {
    try {
      const chat = await secretApi.start(userId)
      useChatsStore.getState().upsert(chat)
      useUiStore.getState().setLeftTab('chats')
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not start a secret chat'))
    }
  }

  const message = async () => {
    try {
      const chat = await chatsApi.openPrivate(userId)
      useChatsStore.getState().upsert(chat)
      useUiStore.getState().setLeftTab('chats')
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not open chat'))
    }
  }

  const online = presence?.is_online ?? user?.is_online
  const lastSeen = presence?.last_seen_at ?? user?.last_seen_at ?? null

  return (
    <Modal title={tr("User Info")} onClose={onClose}>
      {!user ? (
        <div className="flex justify-center py-12">
          {error ? <p className="text-red-500">{error}</p> : <Spinner className="h-6 w-6 text-brand-500" />}
        </div>
      ) : (
        <div className="p-5">
          <div className="flex flex-col items-center">
            <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={120} />
            <h3 className="mt-3 text-xl font-semibold">{contact ? contactName(contact) : user.display_name}</h3>
            <p className={`text-sm ${online ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
              {online ? 'online' : formatLastSeen(lastSeen)}
            </p>
          </div>
          <div className="card mt-5 divide-y divide-slate-100 !bg-slate-50 dark:divide-night-600/70 dark:!bg-night-700/60">
            {user.phone && (
              <div className="px-4 py-3">
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("phone")}</p>
                <p className="text-[15px]">{prettyPhone(user.phone)}</p>
              </div>
            )}
            {user.username && (
              <div className="px-4 py-3">
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("username")}</p>
                <p className="text-[15px] text-brand-500">@{user.username}</p>
              </div>
            )}
            {contact?.note && (
              <div className="px-4 py-3">
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("notes (only you see this)")}</p>
                <p className="whitespace-pre-wrap break-words text-[15px]">{contact.note}</p>
              </div>
            )}
            {user.birthday && (
              <div className="px-4 py-3">
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("birthday")}</p>
                <p className="text-[15px]">{formatBirthday(user.birthday)}</p>
              </div>
            )}
            {user.bio && (
              <div className="px-4 py-3">
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("bio")}</p>
                <p className="whitespace-pre-wrap break-words text-[15px]">{user.bio}</p>
              </div>
            )}
          </div>
          {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
          <button className="btn-primary mt-5 h-12 w-full rounded-xl" onClick={message}>{tr("Send Message")}</button>
          {!user.is_bot && secretSupported() && (
            <button className="mt-2 h-11 w-full rounded-xl font-medium text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"
              onClick={() => void startSecret()} data-testid="start-secret">
              🔒 {tr("Start Secret Chat")}
            </button>
          )}
          <button className="mt-2 h-11 w-full rounded-xl font-medium text-brand-500 hover:bg-brand-500/10" onClick={() => setEditContact(true)}>
            {contact ? tr("Edit Contact") : tr("Add to Contacts")}
          </button>
          <button className="h-11 w-full rounded-xl font-medium text-red-500 hover:bg-red-500/10" onClick={() => void toggleBlock()}>
            {blocked ? tr("Unblock User") : tr("Block User")}
          </button>
        </div>
      )}
      {privateChatId && <SharedMedia chatId={privateChatId} onNavigate={onClose} />}
      {editContact && user && <ContactModal user={contact ? undefined : user} contact={contact} onClose={() => setEditContact(false)} />}
    </Modal>
  )
}
