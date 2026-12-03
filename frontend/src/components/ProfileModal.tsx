import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import type { User, UsernameCheck } from '../types'
import { prettyPhone } from '../utils/countries'
import { formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import FloatInput from './FloatInput'
import { CameraIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'

interface Props {
  userId: number
  onClose: () => void
}

const BIO_MAX = 70

function UsernameField({ value, original, onChange, onStatus }: {
  value: string
  original: string
  onChange: (v: string) => void
  onStatus: (ok: boolean) => void
}) {
  const [check, setCheck] = useState<UsernameCheck | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    const v = value.trim().replace(/^@/, '').toLowerCase()
    if (!v || v === original) {
      setCheck(null)
      setChecking(false)
      onStatus(true)
      return
    }
    let cancelled = false
    setChecking(true)
    onStatus(false)
    const t = setTimeout(() => {
      usersApi
        .checkUsername(v)
        .then((r) => {
          if (cancelled) return
          setCheck(r)
          onStatus(r.available)
        })
        .catch(() => !cancelled && setCheck(null))
        .finally(() => !cancelled && setChecking(false))
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, original])

  const bad = check && !check.available
  return (
    <div>
      <FloatInput
        label={bad ? check.message : 'Username'}
        error={!!bad}
        value={value}
        maxLength={33}
        autoCapitalize="none"
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
      />
      <p className="mt-2 px-1 text-sm">
        {checking ? (
          <span className="text-slate-500">Checking…</span>
        ) : check?.available ? (
          <span className="text-emerald-600">{check.message}</span>
        ) : null}
      </p>
      <p className="mt-1 px-1 text-sm text-slate-500 dark:text-slate-400">
        You can choose a username on Chatgram. If you do, people will be able to find you by this username and
        contact you without needing your phone number.
        <br />
        You can use a–z, 0–9 and underscores. Minimum length is 5 characters.
      </p>
    </div>
  )
}

export default function ProfileModal({ userId, onClose }: Props) {
  const me = useAuthStore((s) => s.user)
  const setMe = useAuthStore((s) => s.setUser)
  const updateUser = useChatsStore((s) => s.updateUser)
  const presence = useChatsStore((s) => s.presence[userId])
  const isMe = me?.id === userId

  const [user, setUser] = useState<User | null>(isMe ? me : null)
  const [firstName, setFirstName] = useState(isMe && me ? me.first_name : '')
  const [lastName, setLastName] = useState(isMe && me ? me.last_name : '')
  const [bio, setBio] = useState(isMe && me ? me.bio : '')
  const [username, setUsername] = useState(isMe && me ? me.username ?? '' : '')
  const [usernameOk, setUsernameOk] = useState(true)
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
    if (!firstName.trim()) {
      setError('First name is required')
      return
    }
    if (!usernameOk) {
      setError('Choose an available username or leave it empty')
      return
    }
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      applyMe(
        await usersApi.updateMe({
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          bio: bio.trim(),
          username: username.trim().replace(/^@/, ''),
        }),
      )
      setSaved(true)
    } catch (e) {
      setError(errorMessage(e, 'Could not save profile'))
    } finally {
      setBusy(false)
    }
  }

  const onAvatar = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Please choose an image file')
    if (file.size > 5 * 1024 * 1024) return setError('Photo must be smaller than 5 MB')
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
    <Modal title={isMe ? 'Edit Profile' : 'User Info'} onClose={onClose}>
      {!user ? (
        <div className="flex justify-center py-12">
          {error ? <p className="text-red-500">{error}</p> : <Spinner className="h-6 w-6 text-brand-500" />}
        </div>
      ) : (
        <div className="p-5">
          <div className="flex flex-col items-center">
            <div className="relative">
              <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={120} />
              {isMe && (
                <button
                  className="absolute inset-0 flex items-center justify-center rounded-full bg-black/30 text-white opacity-0 transition hover:opacity-100"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  aria-label="Change photo"
                >
                  {uploading ? <Spinner className="h-8 w-8" /> : <CameraIcon width={40} height={40} />}
                </button>
              )}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
                onChange={(e) => onAvatar(e.target.files?.[0])} />
            </div>
            {isMe && (
              <div className="mt-2 flex gap-4 text-sm">
                <button className="text-brand-500 hover:underline" onClick={() => fileRef.current?.click()} disabled={uploading}>
                  Set new photo
                </button>
                {user.avatar_url && (
                  <button className="text-red-500 hover:underline" onClick={removeAvatar} disabled={uploading}>
                    Remove
                  </button>
                )}
              </div>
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
            <div className="mt-6 space-y-5">
              <FloatInput label="First name (required)" value={firstName} maxLength={64} onChange={(e) => setFirstName(e.target.value)} />
              <FloatInput label="Last name (optional)" value={lastName} maxLength={64} onChange={(e) => setLastName(e.target.value)} />
              <div>
                <FloatInput label="Bio (optional)" value={bio} maxLength={BIO_MAX} onChange={(e) => setBio(e.target.value)} />
                <p className="mt-1 flex justify-between px-1 text-sm text-slate-500 dark:text-slate-400">
                  <span>Any details such as age, occupation or city.</span>
                  <span>{BIO_MAX - bio.length}</span>
                </p>
              </div>

              <div className="border-t border-slate-100 pt-5 dark:border-night-700">
                <UsernameField value={username} original={me?.username ?? ''} onChange={setUsername} onStatus={setUsernameOk} />
              </div>

              <div className="border-t border-slate-100 pt-4 dark:border-night-700">
                <p className="text-[15px]">{prettyPhone(user.phone)}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Phone · only you can see it</p>
              </div>

              {error && <p className="text-sm text-red-500">{error}</p>}
              {saved && !error && <p className="text-sm text-emerald-600">Saved</p>}
              <button className="btn-primary h-12 w-full rounded-xl" onClick={save} disabled={busy || !usernameOk}>
                {busy && <Spinner className="h-4 w-4" />} Save
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {user.username && (
                <div>
                  <p className="text-[15px] text-brand-500">@{user.username}</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">Username</p>
                </div>
              )}
              {user.bio && (
                <div>
                  <p className="whitespace-pre-wrap break-words text-[15px]">{user.bio}</p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">Bio</p>
                </div>
              )}
              {error && <p className="text-sm text-red-500">{error}</p>}
              <button className="btn-primary h-12 w-full rounded-xl" onClick={message}>Send Message</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
