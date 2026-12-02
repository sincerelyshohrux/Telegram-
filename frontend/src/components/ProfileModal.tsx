import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import type { User } from '../types'
import { formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import { CameraIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'

interface Props {
  userId: number
  onClose: () => void
}

export default function ProfileModal({ userId, onClose }: Props) {
  const me = useAuthStore((s) => s.user)
  const setMe = useAuthStore((s) => s.setUser)
  const updateUser = useChatsStore((s) => s.updateUser)
  const presence = useChatsStore((s) => s.presence[userId])
  const isMe = me?.id === userId

  const [user, setUser] = useState<User | null>(isMe ? me : null)
  const [displayName, setDisplayName] = useState(me && isMe ? me.display_name : '')
  const [bio, setBio] = useState(me && isMe ? me.bio : '')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (isMe) return
    usersApi
      .get(userId)
      .then(setUser)
      .catch((e) => setError(errorMessage(e, 'Could not load profile')))
  }, [userId, isMe])

  const applyMe = (u: User) => {
    setMe(u)
    setUser(u)
    updateUser(u)
  }

  const save = async () => {
    if (!displayName.trim()) {
      setError('Name cannot be empty')
      return
    }
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      applyMe(await usersApi.updateMe({ display_name: displayName.trim(), bio: bio.trim() }))
      setSaved(true)
    } catch (e) {
      setError(errorMessage(e, 'Could not save profile'))
    } finally {
      setBusy(false)
    }
  }

  const onAvatar = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Avatar must be smaller than 5 MB')
      return
    }
    setUploading(true)
    setError('')
    try {
      applyMe(await usersApi.uploadAvatar(file))
    } catch (e) {
      setError(errorMessage(e, 'Upload failed'))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removeAvatar = async () => {
    setUploading(true)
    try {
      applyMe(await usersApi.deleteAvatar())
    } catch (e) {
      setError(errorMessage(e, 'Could not remove photo'))
    } finally {
      setUploading(false)
    }
  }

  const message = async () => {
    try {
      const chat = await chatsApi.openPrivate(userId)
      useChatsStore.getState().upsert(chat)
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not open chat'))
    }
  }

  const online = presence?.is_online ?? user?.is_online
  const lastSeen = presence?.last_seen_at ?? user?.last_seen_at ?? null

  return (
    <Modal title={isMe ? 'My profile' : 'User info'} onClose={onClose}>
      {!user ? (
        <div className="flex justify-center py-12">
          {error ? <p className="text-red-500">{error}</p> : <Spinner className="h-6 w-6 text-brand-500" />}
        </div>
      ) : (
        <div className="p-5">
          <div className="flex flex-col items-center">
            <div className="relative">
              <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={112} />
              {isMe && (
                <button
                  className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-brand-500 text-white shadow-lg hover:bg-brand-600"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  aria-label="Change photo"
                >
                  {uploading ? <Spinner className="h-4 w-4" /> : <CameraIcon width={18} height={18} />}
                </button>
              )}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
                onChange={(e) => onAvatar(e.target.files?.[0])} />
            </div>
            {isMe && user.avatar_url && (
              <button className="mt-2 text-sm text-red-500 hover:underline" onClick={removeAvatar} disabled={uploading}>
                Remove photo
              </button>
            )}
            {!isMe && (
              <>
                <h3 className="mt-3 text-xl font-semibold">{user.display_name}</h3>
                <p className={`text-sm ${online ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
                  {online ? 'online' : formatLastSeen(lastSeen)}
                </p>
              </>
            )}
          </div>

          {isMe ? (
            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300">Name</label>
                <input className="input" value={displayName} maxLength={64} onChange={(e) => setDisplayName(e.target.value)} />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300">Bio</label>
                <textarea className="input resize-none" rows={3} maxLength={300} value={bio}
                  placeholder="A few words about yourself" onChange={(e) => setBio(e.target.value)} />
                <p className="mt-1 text-right text-xs text-slate-400">{bio.length}/300</p>
              </div>
              <div>
                <p className="text-sm text-slate-500 dark:text-slate-400">Username</p>
                <p className="font-medium text-brand-500">@{user.username}</p>
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}
              {saved && !error && <p className="text-sm text-emerald-600">Saved</p>}
              <button className="btn-primary w-full" onClick={save} disabled={busy}>
                {busy && <Spinner className="h-4 w-4" />} Save
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              <div>
                <p className="font-medium text-brand-500">@{user.username}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Username</p>
              </div>
              {user.bio && (
                <div>
                  <p className="whitespace-pre-wrap break-words">{user.bio}</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">Bio</p>
                </div>
              )}
              {error && <p className="text-sm text-red-500">{error}</p>}
              <button className="btn-primary w-full" onClick={message}>Send message</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
