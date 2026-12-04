import { useRef, useState } from 'react'
import { CameraIcon } from './Icons'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { User } from '../types'
import Modal from './Modal'
import Spinner from './Spinner'
import UserPicker from './UserPicker'
import { tr } from '../i18n'

export default function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [members, setMembers] = useState<User[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const upsert = useChatsStore((s) => s.upsert)
  const navigate = useNavigate()

  const create = async () => {
    if (!title.trim()) {
      setError('Enter a group name')
      return
    }
    setBusy(true)
    setError('')
    try {
      let chat = await chatsApi.createGroup(title.trim(), members.map((m) => m.id))
      if (photo) chat = await chatsApi.uploadAvatar(chat.id, photo).catch(() => chat)
      upsert(chat)
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not create group'))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={tr("New group")}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-slate-500 dark:text-slate-400">
            {members.length} {tr("member")}{members.length === 1 ? '' : 's'} {tr("selected")}
          </span>
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={onClose}>{tr("Cancel")}</button>
            <button className="btn-primary" onClick={create} disabled={busy}>
              {busy && <Spinner className="h-4 w-4" />} {tr("Create")}
            </button>
          </div>
        </div>
      }
    >
      <div className="px-4 pt-4">
        <div className="flex items-center gap-3 rounded-2xl bg-slate-100 p-3 dark:bg-night-900">
          <button aria-label={tr("Group photo")} onClick={() => fileRef.current?.click()}
            className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-slate-300 text-slate-500 dark:border-night-500">
            {photo ? <img src={URL.createObjectURL(photo)} alt="" className="h-full w-full object-cover" /> : <CameraIcon width={26} height={26} />}
          </button>
          <input className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" placeholder={tr("Group Name")} aria-label={tr("Group name")}
            value={title} maxLength={128} autoFocus onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { setPhoto(e.target.files?.[0] ?? null); e.target.value = '' }} />
        </div>
        {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      </div>
      <p className="px-4 pt-4 text-sm font-medium text-slate-600 dark:text-slate-300">{tr("Add members")}</p>
      <UserPicker selected={members} onChange={setMembers} />
    </Modal>
  )
}
