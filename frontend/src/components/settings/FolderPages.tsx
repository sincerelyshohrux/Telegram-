import { useState } from 'react'
import { foldersApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useChatsStore } from '../../store/chats'
import { chatInFolder, useFoldersStore } from '../../store/folders'
import { useUiStore } from '../../store/ui'
import type { Chat, ChatFolder, FolderInput } from '../../types'
import { NAME_COLORS } from '../../utils/theme'
import Avatar from '../Avatar'
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, CloseIcon, FolderFilledIcon, MegaphoneIcon, PersonCircleIcon, PlusIcon, SearchIcon, SmileIcon, UsersIcon } from '../Icons'
import Spinner from '../Spinner'
import { IconTile, Row, Section, SettingsPage, ToggleRow } from './ui'
import { tr } from '../../i18n'

const RECOMMENDED: { name: string; description: string; input: FolderInput }[] = [
  {
    name: 'Unread',
    description: 'New messages from all chats.',
    input: { name: 'Unread', include_private: true, include_groups: true, exclude_read: true, chat_ids: [], include_channels: false, emoji: '', color: null, excluded_chat_ids: [] },
  },
  {
    name: 'Personal',
    description: 'Only messages from personal chats.',
    input: { name: 'Personal', include_private: true, include_groups: false, exclude_read: false, chat_ids: [], include_channels: false, emoji: '', color: null, excluded_chat_ids: [] },
  },
  {
    name: 'Groups',
    description: 'Only messages from group chats.',
    input: { name: 'Groups', include_private: false, include_groups: true, exclude_read: false, chat_ids: [], include_channels: false, emoji: '', color: null, excluded_chat_ids: [] },
  },
]

export function FoldersPage({ onBack }: { onBack: () => void }) {
  const folders = useFoldersStore((s) => s.folders)
  const setAll = useFoldersStore((s) => s.setAll)
  const chats = useChatsStore((s) => s.chats)
  const openSettings = useUiStore((s) => s.openSettings)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const move = (index: number, delta: number) => {
    const ids = folders.map((f) => f.id)
    const target = index + delta
    if (target < 0 || target >= ids.length) return
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    void run(async () => setAll(await foldersApi.reorder(ids)))
  }

  const count = (f: ChatFolder) => chats.filter((c) => chatInFolder({ ...c, unread_count: f.exclude_read ? c.unread_count : 1 }, f)).length
  const recommended = RECOMMENDED.filter((r) => !folders.some((f) => f.name.toLowerCase() === r.name.toLowerCase()))

  return (
    <SettingsPage title={tr("Chat Folders")} onBack={onBack} action={busy ? <Spinner className="h-5 w-5 text-brand-500" /> : undefined}>
      <div className="flex flex-col items-center pt-2 text-center">
        <span className="text-[72px] leading-none" aria-hidden>📂</span>
        <p className="mt-3 max-w-md text-[15px] text-slate-500 dark:text-slate-400">
          {tr("Create folders for different groups of chats and quickly switch between them.")}
        </p>
      </div>

      <Section title={tr("Folders")} footer={tr("Use the arrows to change the order.")}>
        {folders.map((f, i) => (
          <div key={f.id} className="flex items-center">
            <div className="min-w-0 flex-1">
              <Row
                icon={f.emoji ? <span className="w-[26px] text-center text-xl">{f.emoji}</span> : <FolderFilledIcon width={26} height={26} className="text-slate-400" />}
                label={f.color !== null && f.color !== undefined ? <span className="flex items-center gap-2">{f.name}<span className="h-2.5 w-2.5 rounded-full" style={{ background: NAME_COLORS[f.color].hex }} /></span> : f.name}
                value={count(f)}
                onClick={() => openSettings(`folder-${f.id}`)}
              />
            </div>
            <div className="flex flex-col pr-2">
              <button className="text-slate-400 hover:text-brand-500 disabled:opacity-30" disabled={i === 0 || busy} onClick={() => move(i, -1)} aria-label={`Move ${f.name} up`}>
                <ArrowUpIcon width={18} height={18} />
              </button>
              <button className="text-slate-400 hover:text-brand-500 disabled:opacity-30" disabled={i === folders.length - 1 || busy} onClick={() => move(i, 1)} aria-label={`Move ${f.name} down`}>
                <ArrowDownIcon width={18} height={18} />
              </button>
            </div>
          </div>
        ))}
        {folders.length < 10 && (
          <Row
            icon={<PlusIcon width={22} height={22} className="text-brand-500" />}
            label={<span className="text-brand-500">{tr("Add a Custom Folder")}</span>}
            onClick={() => openSettings('folder-new')}
          />
        )}
      </Section>

      {recommended.length > 0 && (
        <Section title={tr("Recommended")}>
          {recommended.map((r) => (
            <div key={r.name} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[15px]">{r.name}</p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{r.description}</p>
              </div>
              <button
                className="rounded-full bg-brand-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
                disabled={busy || folders.length >= 10}
                onClick={() => run(async () => {
                  const created = await foldersApi.create(r.input)
                  setAll([...useFoldersStore.getState().folders.filter((f) => f.id !== created.id), created])
                })}
              >
                {tr("Add")}
              </button>
            </div>
          ))}
        </Section>
      )}
      {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
    </SettingsPage>
  )
}

export function FolderEditPage({ folderId, onBack }: { folderId: number | null; onBack: () => void }) {
  const existing = useFoldersStore((s) => s.folders.find((f) => f.id === folderId))
  const setAll = useFoldersStore((s) => s.setAll)
  const chats = useChatsStore((s) => s.chats)
  const [name, setName] = useState(existing?.name ?? '')
  const [includePrivate, setIncludePrivate] = useState(existing?.include_private ?? false)
  const [includeGroups, setIncludeGroups] = useState(existing?.include_groups ?? false)
  const [excludeRead, setExcludeRead] = useState(existing?.exclude_read ?? false)
  const [chatIds, setChatIds] = useState<number[]>(existing?.chat_ids ?? [])
  const [excludedIds, setExcludedIds] = useState<number[]>(existing?.excluded_chat_ids ?? [])
  const [includeChannels, setIncludeChannels] = useState(existing?.include_channels ?? false)
  const [emoji, setEmoji] = useState(existing?.emoji ?? '')
  const [color, setColor] = useState<number | null>(existing?.color ?? null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (folderId !== null && !existing) {
    return (
      <SettingsPage title={tr("Folder")} onBack={onBack}>
        <p className="py-12 text-center text-slate-500">{tr("This folder no longer exists.")}</p>
      </SettingsPage>
    )
  }


  const save = async () => {
    if (!name.trim()) return setError('Enter a folder name')
    if (!includePrivate && !includeGroups && !includeChannels && chatIds.length === 0) return setError('Add at least one chat or chat type')
    setBusy(true)
    setError('')
    const input: FolderInput = {
      name: name.trim(),
      include_private: includePrivate,
      include_groups: includeGroups,
      exclude_read: excludeRead,
      chat_ids: chatIds,
      include_channels: includeChannels,
      emoji,
      color,
      excluded_chat_ids: excludedIds.filter((id) => !chatIds.includes(id)),
    }
    try {
      const saved = existing ? await foldersApi.update(existing.id, input) : await foldersApi.create(input)
      setAll([...useFoldersStore.getState().folders.filter((f) => f.id !== saved.id), saved])
      onBack()
    } catch (e) {
      setError(errorMessage(e, 'Could not save the folder'))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!existing || !window.confirm(`Delete folder "${existing.name}"? Chats stay where they are.`)) return
    setBusy(true)
    try {
      await foldersApi.remove(existing.id)
      setAll(useFoldersStore.getState().folders.filter((f) => f.id !== existing.id))
      onBack()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <SettingsPage
      title={existing ? tr("Edit Folder") : tr("New Folder")}
      onBack={onBack}
      action={
        <button className="btn-primary rounded-full px-5 py-2" onClick={save} disabled={busy}>
          {busy && <Spinner className="h-4 w-4" />} {existing ? tr("Save") : tr("Create")}
        </button>
      }
    >
      <div className="flex justify-center pt-4">
        <span className="flex h-24 w-24 items-center justify-center rounded-3xl bg-white text-5xl shadow-sm dark:bg-night-700"
          style={color !== null ? { color: NAME_COLORS[color].hex } : undefined}>
          {emoji || <FolderFilledIcon width={56} height={56} className="text-brand-500" style={color !== null ? { color: NAME_COLORS[color].hex } : undefined} />}
        </span>
      </div>
      <h3 className="section-title">{tr("Folder name")}</h3>
      <div className="card relative flex items-center gap-2 p-3">
        <input value={name} maxLength={24} autoFocus={!existing} onChange={(e) => setName(e.target.value)} placeholder={tr("Folder Name")}
          aria-label={tr("Folder name")} className="min-w-0 flex-1 bg-transparent px-1 text-[16px] outline-none" />
        <button className="icon-btn h-9 w-9 text-xl" aria-label={tr("Folder icon")} onClick={() => setEmojiOpen((v) => !v)}>
          {emoji || <SmileIcon width={22} height={22} />}
        </button>
        {emojiOpen && (
          <div className="absolute right-2 top-14 z-20 grid w-64 grid-cols-8 gap-1 rounded-xl bg-white p-2 shadow-xl ring-1 ring-black/5 dark:bg-night-700">
            {FOLDER_EMOJI.map((e) => (
              <button key={e} className="rounded-lg p-1 text-xl hover:bg-slate-100 dark:hover:bg-night-600" onClick={() => { setEmoji(e); setEmojiOpen(false) }}>{e}</button>
            ))}
            <button className="col-span-8 mt-1 rounded-lg py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-night-600" onClick={() => { setEmoji(''); setEmojiOpen(false) }}>
              {tr("Default icon")}
            </button>
          </div>
        )}
      </div>

      <Section title={tr("Included chats")} footer={tr("Choose chats or types of chats that will appear in this folder.")}>
        <ToggleRow icon={<IconTile bg="bg-blue-500"><PersonCircleIcon width={20} height={20} /></IconTile>} label={tr("Private chats")} checked={includePrivate} onChange={setIncludePrivate} />
        <ToggleRow icon={<IconTile bg="bg-emerald-500"><UsersIcon width={18} height={18} /></IconTile>} label={tr("Groups")} checked={includeGroups} onChange={setIncludeGroups} />
        <ToggleRow icon={<IconTile bg="bg-orange-500"><MegaphoneIcon width={18} height={18} /></IconTile>} label={tr("Channels")} checked={includeChannels} onChange={setIncludeChannels} />
        <ChatPicker chats={chats} selected={chatIds} onChange={setChatIds} label={tr("Add Chats")} />
      </Section>

      <Section title={tr("Excluded chats")} footer={tr("Choose chats that will not appear in this folder.")}>
        <ChatPicker chats={chats} selected={excludedIds} onChange={setExcludedIds} label={tr("Add Chats")} />
      </Section>

      <Section title={tr("Folder color")} footer={tr("This color will be used for the folder's tag in the chat list.")}>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          {NAME_COLORS.map((c, i) => (
            <button key={c.name} aria-label={`Folder color ${c.name}`} onClick={() => setColor(color === i ? null : i)}
              className={`h-10 w-10 rounded-full transition ${color === i ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-night-700' : ''}`}
              style={{ background: c.hex, ['--tw-ring-color' as string]: c.hex }} />
          ))}
          {color !== null && <button className="text-sm text-slate-500 hover:underline" onClick={() => setColor(null)}>{tr("No tag")}</button>}
        </div>
      </Section>

      <Section footer={tr("Hide chats without unread messages from this folder.")}>
        <ToggleRow label={tr("Only unread chats")} checked={excludeRead} onChange={setExcludeRead} />
      </Section>

      {existing && (
        <Section>
          <Row label={tr("Delete Folder")} danger chevron={false} onClick={remove} />
        </Section>
      )}
      {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
    </SettingsPage>
  )
}

const FOLDER_EMOJI = ['💬', '👥', '👤', '📢', '🤖', '⭐', '❤️', '💼', '🎓', '🏠', '🎮', '🎵', '✈️', '💰', '📚', '🛒', '⚽', '🍔', '🐱', '🔥', '✅', '📌', '🎉', '💡']

/** Selected chats with remove buttons + an expandable search list to add more. */
function ChatPicker({ chats, selected, onChange, label }: { chats: Chat[]; selected: number[]; onChange: (ids: number[]) => void; label: string }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const picked = chats.filter((c) => selected.includes(c.id))
  const query = q.trim().toLowerCase()
  const pickable = chats.filter((c) => !query || c.title.toLowerCase().includes(query))
  return (
    <>
      {picked.map((c) => (
        <div key={c.id} className="flex items-center gap-3 px-4 py-2">
          <Avatar id={c.id} name={c.title} url={c.avatar_url} size={36} group={c.type === 'group'} saved={c.is_saved} />
          <span className="min-w-0 flex-1 truncate">{c.title}</span>
          <button className="icon-btn h-8 w-8" onClick={() => toggle(c.id)} aria-label={`Remove ${c.title}`}>
            <CloseIcon width={16} height={16} />
          </button>
        </div>
      ))}
      <Row icon={<PlusIcon width={22} height={22} className="text-brand-500" />} label={<span className="text-brand-500">{label}</span>} onClick={() => setOpen((v) => !v)} chevron={false} />
      {open && (
        <div className="px-2 pb-2">
          <div className="relative px-2 py-2">
            <SearchIcon width={16} height={16} className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search chats")}
              className="w-full rounded-lg bg-slate-100 py-2 pl-9 pr-3 outline-none dark:bg-night-900" />
          </div>
          <div className="scroll-thin max-h-72 overflow-y-auto">
            {pickable.map((c) => (
              <button key={c.id} onClick={() => toggle(c.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-slate-100 dark:hover:bg-night-600">
                <Avatar id={c.id} name={c.title} url={c.avatar_url} size={36} group={c.type === 'group'} saved={c.is_saved} />
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${selected.includes(c.id) ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-300 dark:border-night-500'}`}>
                  {selected.includes(c.id) && <CheckIcon width={14} height={14} />}
                </span>
              </button>
            ))}
            {pickable.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">{tr("No chats found")}</p>}
          </div>
        </div>
      )}
    </>
  )
}
