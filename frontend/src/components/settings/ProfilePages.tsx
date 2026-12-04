import { useEffect, useRef, useState } from 'react'
import { usersApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useAuthStore } from '../../store/auth'
import { useChatsStore } from '../../store/chats'
import { useUiStore } from '../../store/ui'
import type { User, UsernameCheck } from '../../types'
import { prettyPhone } from '../../utils/countries'
import { formatBirthday } from '../../utils/format'
import { nameColor } from '../../utils/theme'
import Avatar from '../Avatar'
import FloatInput from '../FloatInput'
import { CameraIcon, CopyIcon } from '../Icons'
import Spinner from '../Spinner'
import { SettingsPage } from './ui'
import { tr } from '../../i18n'
import { ChangePhoneModal } from './AccountTools'

const BIO_MAX = 70

function useApplyMe() {
  const setMe = useAuthStore((s) => s.setUser)
  const updateUser = useChatsStore((s) => s.updateUser)
  return (u: User) => {
    setMe(u)
    updateUser(u)
  }
}

function InfoRow({ label, value, accent, onCopy }: { label: string; value: string; accent?: boolean; onCopy?: () => void }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] text-slate-500 dark:text-slate-400">{label}</p>
        <p className={`break-words text-[15px] ${accent ? 'text-brand-500' : ''}`}>{value}</p>
      </div>
      {onCopy && (
        <button className="icon-btn h-9 w-9 text-brand-500" onClick={onCopy} aria-label={`Copy ${label}`}>
          <CopyIcon width={18} height={18} />
        </button>
      )}
    </div>
  )
}

export function ProfilePage({ onBack }: { onBack: () => void }) {
  const user = useAuthStore((s) => s.user)
  const openSettings = useUiStore((s) => s.openSettings)
  const pushToast = useUiStore((s) => s.pushToast)
  if (!user) return null

  const copy = (label: string, text: string) => {
    navigator.clipboard?.writeText(text).then(
      () => pushToast('Copied', `${label} copied to clipboard`, 2500),
      () => undefined,
    )
  }

  return (
    <SettingsPage
      title={tr("My Profile")}
      onBack={onBack}
      action={
        <button className="rounded-full border border-slate-200 bg-white px-4 py-2 text-[15px] font-medium hover:bg-slate-50 dark:border-night-600 dark:bg-night-800 dark:hover:bg-night-700"
          onClick={() => openSettings('profile-edit')}>
          {tr("Edit")}
        </button>
      }
    >
      <div className="flex flex-col items-center pt-4">
        <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={140} />
        <h3 className="mt-4 text-2xl font-semibold">{user.display_name}</h3>
        <p className="text-brand-500">{tr("online")}</p>
      </div>
      <div className="card mt-6 divide-y divide-slate-100 dark:divide-night-600/70">
        <InfoRow label={tr("phone")} value={prettyPhone(user.phone)} onCopy={() => copy('Phone', user.phone ?? '')} />
        {user.username ? (
          <InfoRow label={tr("username")} value={`@${user.username}`} accent onCopy={() => copy('Username', `@${user.username}`)} />
        ) : (
          <button className="block w-full px-4 py-3 text-left" onClick={() => openSettings('profile-edit')}>
            <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("username")}</p>
            <p className="text-[15px] text-brand-500">{tr("Set a username")}</p>
          </button>
        )}
        {user.bio && <InfoRow label={tr("bio")} value={user.bio} />}
        {user.birthday && <InfoRow label={tr("birthday")} value={formatBirthday(user.birthday)} />}
      </div>
    </SettingsPage>
  )
}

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
        label={bad ? check.message : tr("Username")}
        error={!!bad}
        value={value}
        maxLength={33}
        autoCapitalize="none"
        onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
      />
      <p className="mt-2 px-1 text-sm">
        {checking ? (
          <span className="text-slate-500">{tr("Checking…")}</span>
        ) : check?.available ? (
          <span className="text-emerald-600">{check.message}</span>
        ) : null}
      </p>
      <p className="mt-1 px-1 text-[13px] text-slate-500 dark:text-slate-400">
        {tr("You can choose a username on Chatgram. If you do, people will be able to find you by this username and contact you without needing your phone number. You can use a–z, 0–9 and underscores. Minimum length is 5 characters.")}
      </p>
    </div>
  )
}

export function ProfileEditPage({ onBack }: { onBack: () => void }) {
  const me = useAuthStore((s) => s.user)
  const applyMe = useApplyMe()
  const [firstName, setFirstName] = useState(me?.first_name ?? '')
  const [lastName, setLastName] = useState(me?.last_name ?? '')
  const [bio, setBio] = useState(me?.bio ?? '')
  const [changingPhone, setChangingPhone] = useState(false)
  const [username, setUsername] = useState(me?.username ?? '')
  const [birthday, setBirthday] = useState(me?.birthday ?? '')
  const [usernameOk, setUsernameOk] = useState(true)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  if (!me) return null

  const save = async () => {
    if (!firstName.trim()) return setError('First name is required')
    if (!usernameOk) return setError('Choose an available username or leave it empty')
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
          birthday: birthday || null,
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

  return (
    <SettingsPage
      title={tr("Edit Profile")}
      onBack={onBack}
      action={
        <button className="btn-primary rounded-full px-5 py-2" onClick={save} disabled={busy || !usernameOk}>
          {busy && <Spinner className="h-4 w-4" />} {tr("Save")}
        </button>
      }
    >
      <div className="flex flex-col items-center pt-4">
        <div className="relative">
          <Avatar id={me.id} name={me.display_name} url={me.avatar_url} size={120} />
          <button
            className="absolute inset-0 flex items-center justify-center rounded-full bg-black/30 text-white opacity-0 transition hover:opacity-100"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            aria-label={tr("Change photo")}
          >
            {uploading ? <Spinner className="h-8 w-8" /> : <CameraIcon width={40} height={40} />}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
            onChange={(e) => onAvatar(e.target.files?.[0])} />
        </div>
        <div className="mt-2 flex gap-4 text-sm">
          <button className="text-brand-500 hover:underline" onClick={() => fileRef.current?.click()} disabled={uploading}>
            {tr("Set New Photo")}
          </button>
          {me.avatar_url && (
            <button className="text-red-500 hover:underline" onClick={removeAvatar} disabled={uploading}>{tr("Remove")}</button>
          )}
        </div>
      </div>

      <div className="card mt-6 space-y-5 p-4">
        <FloatInput label={tr("First name (required)")} value={firstName} maxLength={64} onChange={(e) => setFirstName(e.target.value)} />
        <FloatInput label={tr("Last name (optional)")} value={lastName} maxLength={64} onChange={(e) => setLastName(e.target.value)} />
        <div>
          <FloatInput label={tr("Bio (optional)")} value={bio} maxLength={BIO_MAX} onChange={(e) => setBio(e.target.value)} />
          <p className="mt-1 flex justify-between px-1 text-[13px] text-slate-500 dark:text-slate-400">
            <span>{tr("Any details such as age, occupation or city.")}</span>
            <span>{BIO_MAX - bio.length}</span>
          </p>
        </div>
      </div>

      <div className="card mt-4 divide-y divide-slate-100 dark:divide-night-600/70">
        <label className="flex items-center gap-3 px-4 py-3">
          <span className="text-xl">🎂</span>
          <span className="flex-1 text-[15px]">{tr("Birthday")}</span>
          <input type="date" value={birthday} max={new Date().toISOString().slice(0, 10)} min="1900-01-01" aria-label={tr("Birthday")}
            onChange={(e) => setBirthday(e.target.value)} className="rounded-lg bg-transparent text-right text-brand-500 outline-none" />
          {birthday && <button className="text-sm text-slate-500 hover:underline" onClick={() => setBirthday('')}>{tr("Remove")}</button>}
        </label>
        <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => useUiStore.getState().openSettings('appearance')}>
          <span className="inline-block h-6 w-6 rounded-full" style={{ background: nameColor(me.id, me.name_color) }} />
          <span className="flex-1 text-[15px]">{tr("Your Name Color")}</span>
          <span className="text-sm text-slate-500">{tr("in Appearance")}</span>
        </button>
      </div>
      <p className="px-4 pt-1 text-[13px] text-slate-500 dark:text-slate-400">{tr("Your birthday is shown on your profile; people see a 🎂 on that day.")}</p>

      <div className="card mt-4 p-4">
        <UsernameField value={username} original={me.username ?? ''} onChange={setUsername} onStatus={setUsernameOk} />
      </div>

      <div className="card mt-4 flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px]">{prettyPhone(me.phone)}</p>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">{tr("Phone number · change who can see it in Privacy and Security")}</p>
        </div>
        <button className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand-500 hover:bg-brand-500/10" onClick={() => setChangingPhone(true)}>
          {tr('Change Number')}
        </button>
      </div>
      {changingPhone && <ChangePhoneModal onClose={() => setChangingPhone(false)} />}

      {error && <p className="mt-4 px-1 text-sm text-red-500">{error}</p>}
      {saved && !error && <p className="mt-4 px-1 text-sm text-emerald-600">{tr("Saved")}</p>}
    </SettingsPage>
  )
}
