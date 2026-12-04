import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, invitesApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { PublicChat } from '../types'
import Avatar from './Avatar'
import Modal from './Modal'
import Spinner from './Spinner'
import { tr } from '../i18n'

/** Opened from a /join/<link> URL or channel search: shows the channel and a Join button. */
export default function ChannelPreviewModal({ username, invite }: { username?: string; invite?: string }) {
  const navigate = useNavigate()
  const [info, setInfo] = useState<PublicChat | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => navigate('/', { replace: true })

  useEffect(() => {
    const load: Promise<PublicChat> = invite
      ? invitesApi.preview(invite).then((p) => ({ ...p, id: p.chat_id, username: null }))
      : chatsApi.getPublic(username ?? '')
    load
      .then((c) => (c.joined ? navigate(`/c/${c.id}`, { replace: true }) : setInfo(c)))
      .catch((e) => setError(errorMessage(e, invite ? 'This invite link is invalid or has expired' : 'Channel not found')))
  }, [username, invite, navigate])

  const join = async () => {
    if (!info) return
    setBusy(true)
    try {
      const chat = invite ? await invitesApi.join(invite) : await chatsApi.join(info.id)
      useChatsStore.getState().upsert(chat)
      navigate(`/c/${chat.id}`, { replace: true })
    } catch (e) {
      setError(errorMessage(e, 'Could not join'))
      setBusy(false)
    }
  }

  return (
    <Modal title={info?.type === 'group' ? tr("Group") : tr("Channel")} onClose={close}>
      <div className="flex flex-col items-center px-6 py-6 text-center">
        {!info && !error && <Spinner className="h-6 w-6 text-brand-500" />}
        {error && <p className="text-red-500">{error}</p>}
        {info && (
          <>
            <Avatar id={info.id} name={info.title} url={info.avatar_url} size={96} />
            <h3 className="mt-3 text-xl font-semibold">{info.title}</h3>
            <p className="text-sm text-slate-500">{info.members_count} {info.type === 'group' ? 'members' : 'subscribers'}</p>
            {info.description && <p className="mt-3 whitespace-pre-wrap">{info.description}</p>}
            <button className="btn-primary mt-5 w-full justify-center" onClick={() => void join()} disabled={busy}>
              {busy && <Spinner className="h-4 w-4" />} {info.type === 'group' ? tr("Join Group") : tr("Join Channel")}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
