import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../api'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import type { MessageContact } from '../types'
import Avatar from './Avatar'
import ProfileModal from './ProfileModal'
import { tr } from '../i18n'

/** A shared contact: who it is, and buttons to message them or open their profile. */
export default function ContactCard({ contact }: { contact: MessageContact }) {
  const navigate = useNavigate()
  const myId = useAuthStore((s) => s.user?.id)
  const [profile, setProfile] = useState(false)
  const open = async () => {
    const chat = await chatsApi.openPrivate(contact.user_id)
    useChatsStore.getState().upsert(chat)
    navigate(`/c/${chat.id}`)
  }
  return (
    <div className="w-60" data-testid="contact-card">
      <button className="flex w-full items-center gap-3 py-1 text-left" onClick={() => setProfile(true)}>
        <Avatar id={contact.user_id} name={contact.name} url={contact.avatar_url} size={44} />
        <span className="min-w-0">
          <span className="block truncate font-semibold">{contact.name}</span>
          {contact.username && <span className="block truncate text-sm opacity-70">@{contact.username}</span>}
        </span>
      </button>
      {contact.user_id !== myId && (
        <div className="mt-1 flex border-t border-current/10 pt-1">
          <button className="flex-1 rounded-lg py-1.5 text-sm font-semibold text-brand-500 hover:bg-brand-500/10" onClick={() => void open()}>{tr("Message")}</button>
          <button className="flex-1 rounded-lg py-1.5 text-sm font-semibold text-brand-500 hover:bg-brand-500/10" onClick={() => setProfile(true)}>{tr("View")}</button>
        </div>
      )}
      {profile && <ProfileModal userId={contact.user_id} onClose={() => setProfile(false)} />}
    </div>
  )
}
