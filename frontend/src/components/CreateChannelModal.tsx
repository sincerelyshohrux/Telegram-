import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import type { User } from '../types'
import { BackIcon, CameraIcon, CloseIcon } from './Icons'
import Spinner from './Spinner'
import UserPicker from './UserPicker'
import { tr } from '../i18n'

type Step = 'intro' | 'info' | 'link' | 'members'

export function channelLink(username: string): string {
  return `${window.location.origin}/join/${username}`
}

/** Telegram's channel wizard: intro → name/photo/description → public link → subscribers. */
export default function CreateChannelModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>('intro')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [isPublic, setIsPublic] = useState(true)
  const [username, setUsername] = useState('')
  const [check, setCheck] = useState<{ ok: boolean; message: string } | null>(null)
  const [members, setMembers] = useState<User[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl)
  }, [photoUrl])

  // Live availability check of the public link
  useEffect(() => {
    if (!isPublic || !username.trim()) {
      setCheck(null)
      return
    }
    const t = setTimeout(() => {
      usersApi
        .checkUsername(username.trim())
        .then((r) => setCheck({ ok: r.available, message: r.message }))
        .catch(() => setCheck(null))
    }, 350)
    return () => clearTimeout(t)
  }, [username, isPublic])

  const back = () => {
    setError('')
    setStep(step === 'members' ? 'link' : step === 'link' ? 'info' : 'intro')
  }

  const next = () => {
    setError('')
    if (step === 'info') {
      if (!title.trim()) return setError('Enter a channel name')
      setStep('link')
    } else if (step === 'link') {
      if (isPublic && (!username.trim() || check?.ok === false)) return setError(check?.message || 'Choose a link for your channel')
      setStep('members')
    }
  }

  const create = async () => {
    setBusy(true)
    setError('')
    try {
      let chat = await chatsApi.createChannel({
        title: title.trim(),
        description: description.trim(),
        username: isPublic ? username.trim() : null,
        member_ids: members.map((m) => m.id),
      })
      if (photo) chat = await chatsApi.uploadAvatar(chat.id, photo).catch(() => chat)
      useChatsStore.getState().upsert(chat)
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not create the channel'))
      setBusy(false)
    }
  }

  const titles: Record<Step, string> = { intro: 'Channel', info: 'New Channel', link: 'Channel Type', members: 'Add Subscribers' }
  const action =
    step === 'intro' ? null : step === 'members' ? (
      <button className="rounded-full px-4 py-1.5 font-semibold text-brand-500 hover:bg-brand-500/10 disabled:opacity-50" onClick={() => void create()} disabled={busy}>
        {busy ? <Spinner className="h-4 w-4" /> : tr("Create")}
      </button>
    ) : (
      <button className="rounded-full px-4 py-1.5 font-semibold text-brand-500 hover:bg-brand-500/10" onClick={next}>{tr("Next")}</button>
    )

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={titles[step]}
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-night-800 sm:rounded-2xl">
        <header className="flex h-14 shrink-0 items-center gap-2 px-2">
          <button className="icon-btn" aria-label={step === 'intro' ? tr("Close") : tr("Back")} onClick={step === 'intro' ? onClose : back}>
            {step === 'intro' ? <CloseIcon width={22} height={22} /> : <BackIcon width={22} height={22} />}
          </button>
          <h2 className="flex-1 text-center text-[17px] font-semibold">{titles[step]}</h2>
          <div className="flex min-w-10 justify-end">{action}</div>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto">
          {step === 'intro' && (
            <div className="flex flex-col items-center px-8 pb-8 pt-4 text-center">
              <ChannelIllustration />
              <h3 className="mt-6 text-lg font-semibold">{tr("What is a Channel?")}</h3>
              <p className="mt-2 text-[15px] text-slate-500 dark:text-slate-400">
                {tr("Channels are a one-to-many tool for broadcasting your messages to unlimited audiences.")}
              </p>
              <button className="mt-6 font-semibold text-brand-500 hover:underline" onClick={() => setStep('info')}>{tr("Create Channel")}</button>
            </div>
          )}

          {step === 'info' && (
            <div className="space-y-5 p-4">
              <div>
                <p className="mb-1.5 px-2 text-xs font-semibold uppercase text-slate-500">{tr("Channel name")}</p>
                <div className="flex items-center gap-3 rounded-2xl bg-slate-100 p-3 dark:bg-night-900">
                  <button aria-label={tr("Channel photo")} onClick={() => fileRef.current?.click()}
                    className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-slate-300 text-slate-500 dark:border-night-500">
                    {photoUrl ? <img src={photoUrl} alt="" className="h-full w-full object-cover" /> : <CameraIcon width={26} height={26} />}
                  </button>
                  <input autoFocus value={title} maxLength={128} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Channel Name")}
                    onKeyDown={(e) => e.key === 'Enter' && next()}
                    className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
                </div>
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setPhoto(f)
                    setPhotoUrl(URL.createObjectURL(f))
                  }
                  e.target.value = ''
                }} />
              </div>
              <div>
                <p className="mb-1.5 px-2 text-xs font-semibold uppercase text-slate-500">{tr("Description")}</p>
                <textarea value={description} maxLength={255} rows={2} onChange={(e) => setDescription(e.target.value)} placeholder={tr("Description")}
                  className="w-full resize-none rounded-2xl bg-slate-100 px-4 py-3 outline-none dark:bg-night-900" />
                <p className="px-2 text-sm text-slate-500">{tr("You can provide an optional description for your channel.")}</p>
              </div>
            </div>
          )}

          {step === 'link' && (
            <div className="space-y-4 p-4">
              <div className="overflow-hidden rounded-2xl bg-slate-100 dark:bg-night-900">
                {[
                  { v: true, t: 'Public Channel', d: 'Anyone can find the channel in search and join.' },
                  { v: false, t: 'Private Channel', d: 'Only people you add can see it.' },
                ].map((o) => (
                  <label key={o.t} className="flex cursor-pointer items-start gap-3 px-4 py-3">
                    <input type="radio" name="ctype" checked={isPublic === o.v} onChange={() => setIsPublic(o.v)} className="mt-1 accent-brand-500" />
                    <span>
                      <span className="block font-medium">{o.t}</span>
                      <span className="text-sm text-slate-500">{o.d}</span>
                    </span>
                  </label>
                ))}
              </div>
              {isPublic && (
                <div>
                  <p className="mb-1.5 px-2 text-xs font-semibold uppercase text-slate-500">{tr("Public link")}</p>
                  <div className="flex items-center rounded-2xl bg-slate-100 px-4 py-3 dark:bg-night-900">
                    <span className="text-slate-500">{window.location.host}{tr("/join/")}</span>
                    <input autoFocus value={username} maxLength={32} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))}
                      placeholder={tr("link")} aria-label={tr("Public link")} onKeyDown={(e) => e.key === 'Enter' && next()}
                      className="min-w-0 flex-1 bg-transparent outline-none" />
                  </div>
                  {check && <p className={`px-2 pt-1 text-sm ${check.ok ? 'text-emerald-600' : 'text-red-500'}`}>{check.message}</p>}
                  <p className="px-2 pt-1 text-sm text-slate-500">{tr("People can share this link with others and find your channel using search.")}</p>
                </div>
              )}
            </div>
          )}

          {step === 'members' && (
            <div className="pb-4">
              <p className="px-4 pt-3 text-sm text-slate-500">
                {members.length ? `${members.length} selected` : tr("Add people to your channel (optional).")}
              </p>
              <UserPicker selected={members} onChange={setMembers} />
            </div>
          )}
          {error && <p className="px-6 pb-4 text-sm text-red-500">{error}</p>}
        </div>
      </div>
    </div>
  )
}

function ChannelIllustration() {
  return (
    <svg width="150" height="190" viewBox="0 0 150 190" aria-hidden className="drop-shadow">
      <rect x="20" y="8" width="110" height="174" rx="16" className="fill-slate-300 dark:fill-night-600" />
      <rect x="28" y="30" width="94" height="140" rx="4" className="fill-sky-100 dark:fill-slate-200" />
      {[48, 84, 128].map((y) => (
        <g key={y}>
          <rect x="36" y={y} width="62" height="26" rx="6" className="fill-white" />
          <rect x="42" y={y + 7} width="44" height="4" rx="2" className="fill-sky-200" />
          <rect x="42" y={y + 15} width="30" height="4" rx="2" className="fill-sky-200" />
        </g>
      ))}
      <circle cx="75" cy="30" r="26" className="fill-white" />
      <text x="75" y="30" textAnchor="middle" fontSize="11" fontWeight="600" className="fill-slate-800">{tr("Channel")}</text>
      <text x="75" y="42" textAnchor="middle" fontSize="7" className="fill-slate-500">{tr("57k members")}</text>
      <circle cx="118" cy="104" r="22" className="fill-white" />
      <text x="118" y="101" textAnchor="middle" fontSize="8" className="fill-slate-400">{tr("views")}</text>
      <text x="118" y="113" textAnchor="middle" fontSize="10" fontWeight="600" className="fill-slate-400">👁 9k</text>
    </svg>
  )
}
