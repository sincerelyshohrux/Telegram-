import { useState } from 'react'
import { messagesApi } from '../api'
import { errorMessage } from '../api/client'
import type { Message, User } from '../types'
import Modal from './Modal'
import Spinner from './Spinner'
import UserPicker from './UserPicker'
import { tr } from '../i18n'

/** Share one or more contacts as contact cards. */
export default function ContactPickModal({ chatId, onSent, onClose }: {
  chatId: number
  onSent: (m: Message) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<User[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async () => {
    setBusy(true)
    setError('')
    try {
      for (const u of picked) onSent(await messagesApi.sendContact(chatId, u.id))
      onClose()
    } catch (e) {
      setError(errorMessage(e, 'Contact was not sent'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={tr("Share contact")} onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
          <button className="btn-primary" disabled={busy || !picked.length} onClick={() => void send()}>
            {busy && <Spinner className="h-4 w-4" />} {tr("Send")}{picked.length > 1 ? ` ${picked.length}` : ''}
          </button>
        </div>
      }>
      <UserPicker selected={picked} onChange={setPicked} />
      <p className="px-5 pb-3 text-[13px] text-slate-500">{tr("The card shows their name and username, never their phone number.")}</p>
    </Modal>
  )
}
