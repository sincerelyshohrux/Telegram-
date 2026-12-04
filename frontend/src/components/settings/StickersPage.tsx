import { useEffect, useRef, useState } from 'react'
import { stickersApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useSettings } from '../../store/settings'
import { useStickersStore } from '../../store/stickers'
import type { StickerSet } from '../../types'
import FloatInput from '../FloatInput'
import { CloseIcon, PlusIcon } from '../Icons'
import Spinner from '../Spinner'
import { Row, Section, SettingsPage, ToggleRow } from './ui'
import { tr } from '../../i18n'

const QUICK_EMOJI = ['🙂', '😂', '😍', '😢', '😠', '👍', '👋', '🎉', '❤️', '🔥', '😎', '🤔']

function SetEditor({ set, onBack }: { set: StickerSet; onBack: () => void }) {
  const upsertSet = useStickersStore((s) => s.upsertSet)
  const removeSet = useStickersStore((s) => s.removeSet)
  const [current, setCurrent] = useState(set)
  const [emoji, setEmoji] = useState('🙂')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const apply = (s: StickerSet) => {
    setCurrent(s)
    upsertSet(s)
  }

  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    setError('')
    try {
      for (const f of Array.from(files)) {
        if (f.size > 1024 * 1024) throw new Error(`"${f.name}" is larger than 1 MB`)
        apply(await stickersApi.addSticker(current.id, f, emoji))
      }
    } catch (e) {
      setError(errorMessage(e, 'Upload failed'))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const del = async (id: number) => {
    setBusy(true)
    try {
      apply(await stickersApi.deleteSticker(id))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteSet = async () => {
    if (!window.confirm(`Delete "${current.title}" for everyone? Stickers already sent stay visible.`)) return
    setBusy(true)
    try {
      await stickersApi.remove(current.id)
      removeSet(current.id)
      onBack()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <SettingsPage title={current.title} onBack={onBack} action={busy ? <Spinner className="h-5 w-5 text-brand-500" /> : undefined}>
      <Section title={`${current.stickers.length} stickers`}>
        <div className="grid grid-cols-4 gap-2 p-3 sm:grid-cols-6">
          {current.stickers.map((s) => (
            <div key={s.id} className="group relative">
              <img src={s.url} alt={s.emoji} className="aspect-square w-full rounded-xl object-contain" />
              <span className="absolute bottom-0 left-0 text-lg">{s.emoji}</span>
              <button onClick={() => del(s.id)} disabled={busy} aria-label={tr("Delete sticker")}
                className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-white opacity-0 shadow transition group-hover:opacity-100 max-sm:opacity-100">
                <CloseIcon width={14} height={14} />
              </button>
            </div>
          ))}
          <button onClick={() => fileRef.current?.click()} disabled={busy}
            className="flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-slate-500 hover:border-brand-500 hover:text-brand-500 dark:border-night-500">
            <PlusIcon width={26} height={26} />
            <span className="text-xs">{tr("Add")}</span>
          </button>
        </div>
      </Section>
      <Section title={tr("Emoji for new stickers")} footer={tr("Pick the emoji that describes the sticker, then add PNG, WEBP or GIF images (up to 1 MB, square works best).")}>
        <div className="flex flex-wrap gap-1 p-3">
          {QUICK_EMOJI.map((e) => (
            <button key={e} onClick={() => setEmoji(e)} className={`h-10 w-10 rounded-lg text-2xl ${emoji === e ? 'bg-brand-500/15 ring-2 ring-brand-500' : 'hover:bg-slate-100 dark:hover:bg-night-600'}`}>
              {e}
            </button>
          ))}
        </div>
      </Section>
      <input ref={fileRef} type="file" multiple accept="image/png,image/webp,image/gif" hidden onChange={(e) => upload(e.target.files)} />
      <Section>
        <Row label={tr("Delete Sticker Set")} danger chevron={false} onClick={deleteSet} />
      </Section>
      {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
    </SettingsPage>
  )
}

export function StickersPage({ onBack }: { onBack: () => void }) {
  const { sets, loaded, fetch, upsertSet, removeSet } = useStickersStore()
  const largeEmoji = useSettings((s) => s.largeEmoji)
  const setSetting = useSettings((s) => s.set)
  const [editing, setEditing] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!loaded) fetch().catch((e) => setError(errorMessage(e)))
  }, [loaded, fetch])

  const editingSet = sets.find((s) => s.id === editing)
  if (editingSet) return <SetEditor key={editingSet.id} set={editingSet} onBack={() => setEditing(null)} />

  const create = async () => {
    if (!title.trim()) return setError('Enter a title')
    setBusy(true)
    setError('')
    try {
      const s = await stickersApi.createSet(title.trim())
      upsertSet(s)
      setCreating(false)
      setTitle('')
      setEditing(s.id)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (s: StickerSet) => {
    if (!window.confirm(`Remove "${s.title}" from your stickers?`)) return
    try {
      await stickersApi.remove(s.id)
      removeSet(s.id)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <SettingsPage title={tr("Stickers and Emoji")} onBack={onBack}>
      <Section>
        <ToggleRow label={tr("Large Emoji")} sub={tr("Show messages with only a few emoji in a big size")} checked={largeEmoji} onChange={(v) => setSetting('largeEmoji', v)} />
      </Section>

      <Section title={tr("Sticker sets")} footer={tr("Tap a sticker in any chat to add its set. Your own sets can be shared just by sending a sticker from them.")}>
        {!loaded ? (
          <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>
        ) : (
          sets.map((s) => (
            <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
              {s.stickers[0] ? <img src={s.stickers[0].url} alt="" className="h-11 w-11 object-contain" /> : <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 dark:bg-night-600">?</span>}
              <button className="min-w-0 flex-1 text-left" onClick={() => s.is_mine && setEditing(s.id)} disabled={!s.is_mine}>
                <p className="truncate text-[15px]">{s.title}</p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">
                  {s.stickers.length} {tr("stickers")}{s.is_default ? tr(" · built-in") : s.is_mine ? tr(" · yours, tap to edit") : ''}
                </p>
              </button>
              {!s.is_default && !s.is_mine && (
                <button className="rounded-full px-3 py-1 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(s)}>{tr("Remove")}</button>
              )}
            </div>
          ))
        )}
        {creating ? (
          <div className="flex gap-2 p-3">
            <FloatInput label={tr("Set title")} value={title} maxLength={64} autoFocus className="flex-1" onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()} />
            <button className="btn-primary" onClick={create} disabled={busy}>{tr("Create")}</button>
          </div>
        ) : (
          <Row icon={<PlusIcon width={22} height={22} className="text-brand-500" />} label={<span className="text-brand-500">{tr("Create New Sticker Set")}</span>} onClick={() => setCreating(true)} chevron={false} />
        )}
      </Section>
      {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
    </SettingsPage>
  )
}
