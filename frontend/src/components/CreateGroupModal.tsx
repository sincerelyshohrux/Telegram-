import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { User } from '../types'
import Modal from './Modal'
import Spinner from './Spinner'
import UserPicker from './UserPicker'

export default function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [members, setMembers] = useState<User[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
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
      const chat = await chatsApi.createGroup(title.trim(), members.map((m) => m.id))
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
      title="New group"
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-slate-500 dark:text-slate-400">
            {members.length} member{members.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={create} disabled={busy}>
              {busy && <Spinner className="h-4 w-4" />} Create
            </button>
          </div>
        </div>
      }
    >
      <div className="px-4 pt-4">
        <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300">Group name</label>
        <input className="input" value={title} maxLength={128} autoFocus onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && create()} />
        {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      </div>
      <p className="px-4 pt-4 text-sm font-medium text-slate-600 dark:text-slate-300">Add members</p>
      <UserPicker selected={members} onChange={setMembers} />
    </Modal>
  )
}
