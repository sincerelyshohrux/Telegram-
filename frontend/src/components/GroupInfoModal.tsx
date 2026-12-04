import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, invitesApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import { useUiStore } from '../store/ui'
import type { AdminRight, Chat, ChatMember, InviteLink, User } from '../types'
import { formatLastSeen } from '../utils/format'
import { NAME_COLORS } from '../utils/theme'
import Avatar from './Avatar'
import {
  BellIcon, BellOffIcon, BlockIcon, CameraIcon, ChatBubbleIcon, FlagIcon, LinkIcon, LogoutIcon, MoreHorizontalIcon,
  PaletteIcon, SearchIcon, ShieldIcon, SignatureIcon, SmileIcon, UsersIcon,
} from './Icons'
import { channelLink } from './CreateChannelModal'
import Modal from './Modal'
import ProfileModal from './ProfileModal'
import Spinner from './Spinner'
import UserPicker from './UserPicker'
import ReportModal from './ReportModal'
import SharedMedia from './SharedMedia'
import { IconTile, RadioRow, Row, Section, ToggleRow } from './settings/ui'
import { tr } from '../i18n'

type View =
  | 'main' | 'edit' | 'invites' | 'color' | 'reactions' | 'discussion' | 'admins' | 'admin-edit'
  | 'members' | 'banned' | 'report' | 'add'

const RIGHT_LABELS: Record<AdminRight, string> = {
  change_info: 'Change info',
  post_messages: 'Post messages',
  edit_messages: 'Edit messages of others',
  delete_messages: 'Delete messages of others',
  ban_users: 'Ban users',
  invite_users: 'Add subscribers / members',
  pin_messages: 'Pin messages',
  manage_calls: 'Manage video chats',
  add_admins: 'Add new admins',
}
const CHANNEL_ONLY: AdminRight[] = ['post_messages', 'edit_messages']
const DEFAULT_RIGHTS: AdminRight[] = ['change_info', 'post_messages', 'edit_messages', 'delete_messages', 'ban_users',
  'invite_users', 'pin_messages', 'manage_calls']

export const REACTION_CHOICES = ['👍', '❤️', '🔥', '🎉', '😂', '😮', '😢', '👎', '👏', '🙏', '🤔', '😍', '🤩', '💯', '⚡', '🏆',
  '🤝', '👀', '😁', '🥰', '😱', '🤯', '🥲', '💔']


/** A round action button under the avatar, like Telegram's profile ("mute", "search", "leave"...) */
function Action({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} aria-label={label}
      className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl bg-slate-100 px-1 py-2 text-xs font-medium transition hover:bg-slate-200 dark:bg-night-700 dark:hover:bg-night-600 ${
        danger ? 'text-red-500' : 'text-brand-500'}`}>
      {icon}
      <span className="w-full truncate text-center">{tr(label)}</span>
    </button>
  )
}

export default function GroupInfoModal({ chat, onClose, onSearch }: { chat: Chat; onClose: () => void; onSearch?: () => void }) {
  const myId = useAuthStore((s) => s.user?.id)
  const presence = useChatsStore((s) => s.presence)
  const allChats = useChatsStore((s) => s.chats)
  const upsert = useChatsStore((s) => s.upsert)
  const navigate = useNavigate()
  const isChannel = chat.type === 'channel'
  const word = isChannel ? 'channel' : 'group'
  const rights = new Set<AdminRight>(chat.my_rights ?? (chat.my_role === 'admin' ? DEFAULT_RIGHTS : []))
  const can = (r: AdminRight) => rights.has(r)
  const isAdmin = chat.my_role === 'admin'

  const [view, setView] = useState<View>('main')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [viewUser, setViewUser] = useState<number | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  // edit form
  const [title, setTitle] = useState(chat.title)
  const [description, setDescription] = useState(chat.description)
  const [link, setLink] = useState(chat.username ?? '')
  const fileRef = useRef<HTMLInputElement>(null)

  // admin editor
  const [adminTarget, setAdminTarget] = useState<ChatMember | null>(null)
  const [adminRights, setAdminRights] = useState<AdminRight[]>([])
  const [adminTitle, setAdminTitle] = useState('')
  const [pickingAdmin, setPickingAdmin] = useState(false)

  const [memberQuery, setMemberQuery] = useState('')
  const [toAdd, setToAdd] = useState<User[]>([])
  const [banned, setBanned] = useState<User[] | null>(null)
  const [reactionPick, setReactionPick] = useState<string[]>(chat.allowed_reactions ?? REACTION_CHOICES.slice(0, 8))

  useEffect(() => setError(''), [view])
  useEffect(() => {
    if (view === 'banned') chatsApi.banned(chat.id).then(setBanned).catch((e) => setError(errorMessage(e)))
  }, [view, chat.id])

  const run = async (fn: () => Promise<Chat | void>) => {
    setBusy(true)
    setError('')
    try {
      const res = await fn()
      if (res) upsert(res)
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const toast = (title: string, text: string) => useUiStore.getState().pushToast(title, text, 2500)

  const muted = !!chat.muted_until
  const leave = async () => {
    if (!window.confirm(`Leave "${chat.title}"?`)) return
    if (await run(() => chatsApi.leave(chat.id).then(() => undefined))) {
      useChatsStore.getState().remove(chat.id)
      useMessagesStore.getState().dropChat(chat.id)
      onClose()
      navigate('/')
    }
  }
  const discuss = () => {
    const id = chat.discussion_chat_id
    if (!id) return
    if (allChats.some((c) => c.id === id)) {
      onClose()
      navigate(`/c/${id}`)
    } else toast('Discussion', `Ask an admin for an invite link to "${chat.discussion_title}".`)
  }
  const copyLink = async () => {
    setMoreOpen(false)
    if (!chat.username) return
    try {
      await navigator.clipboard.writeText(channelLink(chat.username))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }
  const saveEdit = async () => {
    if (!title.trim()) return setError(`${isChannel ? 'Channel' : 'Group'} name cannot be empty`)
    const ok = await run(() => chatsApi.update(chat.id, {
      ...(title.trim() !== chat.title ? { title: title.trim() } : {}),
      description: description.trim(),
      ...(isChannel ? { username: link.trim() } : {}),
    }))
    if (ok) setView('main')
  }
  const onAvatar = (file?: File) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Please choose an image file')
    void run(() => chatsApi.uploadAvatar(chat.id, file)).finally(() => {
      if (fileRef.current) fileRef.current.value = ''
    })
  }
  const openAdminEditor = (m: ChatMember) => {
    setAdminTarget(m)
    setAdminRights(m.role === 'admin' ? (m.rights ?? DEFAULT_RIGHTS) : DEFAULT_RIGHTS.filter((r) => rights.has(r) || chat.is_owner))
    setAdminTitle(m.title ?? '')
    setPickingAdmin(false)
    setView('admin-edit')
  }
  const applicableRights = (Object.keys(RIGHT_LABELS) as AdminRight[]).filter((r) => isChannel || !CHANNEL_ONLY.includes(r))

  const admins = chat.members.filter((m) => m.role === 'admin').sort((a, b) => Number(!!b.is_owner) - Number(!!a.is_owner))
  const members = [...chat.members]
    .sort((a, b) => (a.role !== b.role ? (a.role === 'admin' ? -1 : 1) : a.user.display_name.localeCompare(b.user.display_name)))
    .filter((m) => !memberQuery || m.user.display_name.toLowerCase().includes(memberQuery.toLowerCase())
      || (m.user.username ?? '').includes(memberQuery.toLowerCase()))
  const myGroups = allChats.filter((c) => c.type === 'group' && c.my_role === 'admin')

  if (viewUser !== null) return <ProfileModal userId={viewUser} onClose={() => setViewUser(null)} />

  const memberRow = (m: ChatMember, right?: ReactNode, onClick?: () => void) => {
    const p = presence[m.user.id]
    const online = p?.is_online ?? m.user.is_online
    const isMe = m.user.id === myId
    return (
      <div key={m.user.id} className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-night-700">
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onClick ?? (() => !isMe && setViewUser(m.user.id))}>
          <Avatar id={m.user.id} name={m.user.display_name} url={m.user.avatar_url} size={42} online={online} />
          <div className="min-w-0">
            <p className="truncate font-medium">{m.user.display_name}{isMe && ' (you)'}</p>
            <p className={`truncate text-sm ${online ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
              {online ? 'online' : formatLastSeen(p?.last_seen_at ?? m.user.last_seen_at)}
            </p>
          </div>
        </button>
        {right ?? (m.role === 'admin' && (
          <span className="text-xs font-medium text-slate-500">{m.is_owner ? tr("Owner") : m.title || tr("Admin")}</span>
        ))}
      </div>
    )
  }
  const errorLine = error && <p className="px-5 pt-2 text-sm text-red-500">{error}</p>

  // ---------------------------------------------------------------- sub pages
  if (view === 'add') {
    return (
      <Modal title={isChannel ? tr("Add subscribers") : tr("Add members")} onClose={onClose} onBack={() => setView(isChannel ? 'members' : 'main')}
        footer={
          <div className="flex justify-end gap-2">
            {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
            <button className="btn-primary" disabled={busy || toAdd.length === 0}
              onClick={async () => {
                if (await run(() => chatsApi.addMembers(chat.id, toAdd.map((u) => u.id)))) {
                  setToAdd([])
                  setView(isChannel ? 'members' : 'main')
                }
              }}>
              {busy && <Spinner className="h-4 w-4" />} {tr("Add")} {toAdd.length || ''}
            </button>
          </div>
        }>
        <UserPicker selected={toAdd} onChange={setToAdd} excludeIds={chat.members.map((m) => m.user.id)} />
      </Modal>
    )
  }

  if (view === 'invites') {
    return (
      <Modal title={tr("Invite Links")} onClose={onClose} onBack={() => setView('edit')}>
        <InviteLinkSection chatId={chat.id} />
        <p className="px-5 pb-4 pt-2 text-[13px] text-slate-500">{isChannel ? tr('Anyone with this link can join the channel. Revoke it to stop that.') : tr('Anyone with this link can join the group. Revoke it to stop that.')}</p>
      </Modal>
    )
  }

  if (view === 'color') {
    return (
      <Modal title={tr("Appearance")} onClose={onClose} onBack={() => setView('edit')}>
        <div className="p-5">
          <p className="mb-3 text-sm text-slate-500">{isChannel ? tr('The colour of the channel name in posts and the chat list.') : tr('The colour of the group name in the chat list.')}</p>
          <div className="flex flex-wrap gap-3">
            {NAME_COLORS.map((c, i) => (
              <button key={c.name} aria-label={c.name} title={c.name} disabled={busy}
                onClick={() => void run(() => chatsApi.update(chat.id, { color: i }))}
                className={`h-10 w-10 rounded-full ring-offset-2 dark:ring-offset-night-800 ${chat.color === i ? 'ring-2 ring-brand-500' : ''}`}
                style={{ background: c.hex }} />
            ))}
            <button className="rounded-full px-3 text-sm font-medium text-brand-500 hover:bg-brand-500/10" disabled={busy}
              onClick={() => void run(() => chatsApi.update(chat.id, { color: -1 }))}>{tr("Default")}</button>
          </div>
          <p className="mt-4 text-lg font-semibold" style={{ color: chat.color != null ? NAME_COLORS[chat.color]?.hex : undefined }}>{chat.title}</p>
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'reactions') {
    const mode = chat.allowed_reactions == null ? 'all' : chat.allowed_reactions.length ? 'some' : 'none'
    const saveSome = (list: string[]) => {
      setReactionPick(list)
      void run(() => chatsApi.update(chat.id, { reactions_mode: list.length ? 'some' : 'none', reactions: list }))
    }
    return (
      <Modal title={tr("Reactions")} onClose={onClose} onBack={() => setView('edit')}>
        <div className="p-4">
          <Section title={tr("Available reactions")}>
            <RadioRow label={tr("All reactions")} checked={mode === 'all'} onSelect={() => void run(() => chatsApi.update(chat.id, { reactions_mode: 'all' }))} />
            <RadioRow label={tr("Some reactions")} checked={mode === 'some'} onSelect={() => saveSome(reactionPick.length ? reactionPick : REACTION_CHOICES.slice(0, 8))} />
            <RadioRow label={tr("No reactions")} checked={mode === 'none'} onSelect={() => void run(() => chatsApi.update(chat.id, { reactions_mode: 'none' }))} />
          </Section>
          {mode === 'some' && (
            <div className="mt-4 grid grid-cols-8 gap-1" data-testid="reaction-choices">
              {REACTION_CHOICES.map((e) => {
                const on = chat.allowed_reactions?.includes(e)
                return (
                  <button key={e} aria-pressed={!!on} aria-label={`Allow ${e}`}
                    onClick={() => saveSome(on ? (chat.allowed_reactions ?? []).filter((x) => x !== e) : [...(chat.allowed_reactions ?? []), e])}
                    className={`flex h-10 items-center justify-center rounded-lg text-2xl transition ${on ? 'bg-brand-500/15' : 'opacity-40 grayscale hover:opacity-70'}`}>
                    {e}
                  </button>
                )
              })}
            </div>
          )}
          <p className="mt-3 text-[13px] text-slate-500">
            {mode === 'none' ? `Members can't react to messages in this ${word}.` : `Choose which reactions people can leave on ${isChannel ? 'posts' : 'messages'}.`}
          </p>
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'discussion') {
    return (
      <Modal title={tr("Discussion")} onClose={onClose} onBack={() => setView('edit')}>
        <div className="p-4">
          {chat.discussion_chat_id ? (
            <Section footer={tr("Subscribers open this group with the discuss button on the channel page.")}>
              <Row icon={<IconTile bg="bg-emerald-500"><ChatBubbleIcon width={18} height={18} /></IconTile>} label={chat.discussion_title ?? tr("Group")}
                value="Linked" />
              <Row label={tr("Unlink group")} danger chevron={false} onClick={() => void run(() => chatsApi.update(chat.id, { discussion_chat_id: 0 }))} />
            </Section>
          ) : (
            <Section title={tr("Link a group for discussions")} footer={tr("Only groups where you are an admin are listed.")}>
              {myGroups.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">{tr("You have no groups yet. Create a group first.")}</p>}
              {myGroups.map((g) => (
                <Row key={g.id} icon={<Avatar id={g.id} name={g.title} url={g.avatar_url} size={32} group />} label={g.title}
                  sub={`${g.members_count} members`} onClick={() => void run(() => chatsApi.update(chat.id, { discussion_chat_id: g.id }))} />
              ))}
            </Section>
          )}
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'admin-edit' && adminTarget) {
    const wasAdmin = adminTarget.role === 'admin'
    return (
      <Modal title={wasAdmin ? tr("Admin rights") : tr("New admin")} onClose={onClose} onBack={() => setView('admins')}
        footer={
          <div className="flex items-center justify-end gap-2">
            {error && <p className="mr-auto text-sm text-red-500">{error}</p>}
            <button className="btn-primary" disabled={busy}
              onClick={async () => {
                if (await run(() => chatsApi.setRole(chat.id, adminTarget.user.id, 'admin', adminRights, adminTitle))) setView('admins')
              }}>{busy && <Spinner className="h-4 w-4" />} {tr("Save")}</button>
          </div>
        }>
        <div className="flex items-center gap-3 px-5 py-4">
          <Avatar id={adminTarget.user.id} name={adminTarget.user.display_name} url={adminTarget.user.avatar_url} size={48} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{adminTarget.user.display_name}</p>
            <p className="text-sm text-slate-500">{wasAdmin ? tr("Admin") : tr("Member")}</p>
          </div>
        </div>
        <div className="px-4">
          <Section title={tr("What can this admin do?")}>
            {applicableRights.map((r) => {
              const mayGive = chat.is_owner || rights.has(r)
              return (
                <ToggleRow key={r} label={RIGHT_LABELS[r]} sub={mayGive ? undefined : tr("You don't have this right")}
                  checked={adminRights.includes(r)}
                  onChange={(v) => mayGive && setAdminRights((cur) => (v ? [...cur, r] : cur.filter((x) => x !== r)))} />
              )
            })}
          </Section>
          <Section title={tr("Custom title")} footer={`Shown instead of "Admin" in the ${word}.`}>
            <input className="w-full bg-transparent px-4 py-3 outline-none" maxLength={16} placeholder={tr("Admin")} value={adminTitle}
              aria-label={tr("Custom title")} onChange={(e) => setAdminTitle(e.target.value)} />
          </Section>
          {wasAdmin && (
            <div className="py-3">
              <button className="w-full rounded-xl px-4 py-3 text-left font-medium text-red-500 hover:bg-red-500/10" disabled={busy}
                onClick={async () => {
                  if (await run(() => chatsApi.setRole(chat.id, adminTarget.user.id, 'member'))) setView('admins')
                }}>{tr("Dismiss admin")}</button>
            </div>
          )}
        </div>
      </Modal>
    )
  }

  if (view === 'admins') {
    const candidates = chat.members.filter((m) => m.role !== 'admin')
    return (
      <Modal title={pickingAdmin ? tr("Add admin") : tr("Administrators")} onClose={onClose}
        onBack={() => (pickingAdmin ? setPickingAdmin(false) : setView('edit'))}>
        <div className="p-2">
          {pickingAdmin ? (
            candidates.length ? candidates.map((m) => memberRow(m, <span />, () => openAdminEditor(m)))
              : <p className="px-3 py-4 text-sm text-slate-500">{isChannel ? tr('Everyone here is already an admin. Add subscribers first.') : tr('Everyone here is already an admin. Add members first.')}</p>
          ) : (
            <>
              {admins.map((m) => memberRow(m, undefined,
                can('add_admins') && !m.is_owner && m.user.id !== myId ? () => openAdminEditor(m) : undefined))}
              {can('add_admins') && (
                <button className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 font-medium text-brand-500 hover:bg-brand-500/10"
                  onClick={() => setPickingAdmin(true)}>
                  <ShieldIcon width={22} height={22} /> {tr("Add Admin")}
                </button>
              )}
            </>
          )}
          <p className="px-3 pt-2 text-[13px] text-slate-500">{isChannel ? tr('Admins can help you manage the channel. You decide what each of them can do.') : tr('Admins can help you manage the group. You decide what each of them can do.')}</p>
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'members') {
    return (
      <Modal title={isChannel ? tr("Subscribers") : tr("Members")} onClose={onClose} onBack={() => setView('edit')}>
        <div className="p-2">
          <div className="flex items-center gap-2 px-2 pb-2">
            <div className="relative flex-1">
              <SearchIcon width={16} height={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" placeholder={tr("Search")} value={memberQuery} onChange={(e) => setMemberQuery(e.target.value)} />
            </div>
            {can('invite_users') && <button className="btn-primary" onClick={() => setView('add')}>{tr("Add")}</button>}
          </div>
          {members.map((m) => {
            const canRemove = can('ban_users') && m.user.id !== myId && !m.is_owner && (m.role !== 'admin' || can('add_admins'))
            return memberRow(m, (
              <span className="flex items-center gap-1">
                {m.role === 'admin' && <span className="text-xs font-medium text-slate-500">{m.is_owner ? tr("Owner") : m.title || tr("Admin")}</span>}
                {canRemove && (
                  <button className="rounded-full px-2 py-1 text-xs font-semibold text-red-500 hover:bg-red-500/10" disabled={busy}
                    aria-label={`Remove ${m.user.display_name}`}
                    onClick={() => {
                      if (window.confirm(`Remove ${m.user.display_name} from the ${word}? They won't be able to join again by link.`))
                        void run(() => chatsApi.removeMember(chat.id, m.user.id))
                    }}>{tr("Remove")}</button>
                )}
              </span>
            ))
          })}
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'banned') {
    return (
      <Modal title={tr("Removed users")} onClose={onClose} onBack={() => setView('edit')}>
        <div className="p-2">
          {banned === null ? <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>
            : banned.length === 0 ? <p className="px-3 py-4 text-sm text-slate-500">{tr("Nobody has been removed.")}</p>
              : banned.map((u) => (
                <div key={u.id} className="flex items-center gap-3 rounded-xl px-2.5 py-2">
                  <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={42} />
                  <p className="min-w-0 flex-1 truncate font-medium">{u.display_name}</p>
                  <button className="rounded-full px-3 py-1 text-sm font-semibold text-brand-500 hover:bg-brand-500/10" disabled={busy}
                    onClick={async () => {
                      if (await run(() => chatsApi.unban(chat.id, u.id).then(() => undefined))) setBanned((b) => (b ?? []).filter((x) => x.id !== u.id))
                    }}>{tr("Unban")}</button>
                </div>
              ))}
          <p className="px-3 pt-2 text-[13px] text-slate-500">
            {tr("Removed users can't come back by invite link or public link. Adding them again also lifts this.")}
          </p>
        </div>
        {errorLine}
      </Modal>
    )
  }

  if (view === 'report') {
    return <ReportModal chatId={chat.id} what={word} onClose={onClose} onBack={() => setView('main')} />
  }

  if (view === 'edit') {
    const reactionsValue = chat.allowed_reactions == null ? 'All' : chat.allowed_reactions.length ? chat.allowed_reactions.slice(0, 4).join('') : 'Off'
    return (
      <Modal title={tr("Edit")} onClose={onClose} onBack={() => setView('main')}
        action={<button className="rounded-full px-3 py-1.5 font-semibold text-brand-500 hover:bg-brand-500/10" disabled={busy} onClick={() => void saveEdit()}>{tr("Done")}</button>}>
        <div className="flex flex-col items-center px-5 pt-5">
          <button className="group relative" onClick={() => can('change_info') && fileRef.current?.click()} disabled={busy || !can('change_info')}
            aria-label={`Change ${word} photo`}>
            <Avatar id={chat.id} name={chat.title} url={chat.avatar_url} size={104} group={!isChannel} />
            {can('change_info') && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/35 text-white opacity-90 group-hover:opacity-100">
                <CameraIcon width={30} height={30} />
              </span>
            )}
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => onAvatar(e.target.files?.[0])} />
          {can('change_info') && chat.avatar_url && (
            <button className="mt-2 text-sm text-red-500 hover:underline" disabled={busy} onClick={() => run(() => chatsApi.deleteAvatar(chat.id))}>{tr("Remove photo")}</button>
          )}
        </div>
        <div className="space-y-4 p-4">
          {can('change_info') && (
            <Section footer={`You can provide an optional description for your ${word}.`}>
              <input className="w-full bg-transparent px-4 py-3 outline-none" aria-label={`${word} name`} maxLength={128} value={title}
                onChange={(e) => setTitle(e.target.value)} />
              <textarea className="w-full resize-none bg-transparent px-4 py-3 outline-none" rows={2} maxLength={255} placeholder={tr("Description")}
                aria-label={tr("Description")} value={description} onChange={(e) => setDescription(e.target.value)} />
              {isChannel && (
                <div className="flex items-center px-4">
                  <span className="text-sm text-slate-500">{tr("/join/")}</span>
                  <input className="min-w-0 flex-1 bg-transparent py-3 outline-none" placeholder={tr("public link (empty = private)")} value={link}
                    aria-label={tr("Public link")} onChange={(e) => setLink(e.target.value.replace(/\s/g, ''))} />
                </div>
              )}
            </Section>
          )}
          <Section>
            {can('invite_users') && (
              <Row icon={<IconTile bg="bg-violet-500"><LinkIcon width={18} height={18} /></IconTile>} label={tr("Invite Links")} onClick={() => setView('invites')} />
            )}
            {can('change_info') && (
              <>
                <Row icon={<IconTile bg="bg-orange-500"><PaletteIcon width={18} height={18} /></IconTile>} label={tr("Appearance")}
                  value={<span className="inline-block h-5 w-5 rounded-full" style={{ background: chat.color != null ? NAME_COLORS[chat.color]?.hex : '#94a3b8' }} />}
                  onClick={() => setView('color')} />
                <Row icon={<IconTile bg="bg-rose-500"><SmileIcon width={18} height={18} /></IconTile>} label={tr("Reactions")} value={reactionsValue}
                  onClick={() => setView('reactions')} />
                {isChannel && (
                  <Row icon={<IconTile bg="bg-emerald-500"><ChatBubbleIcon width={18} height={18} /></IconTile>} label={tr("Discussion")}
                    value={chat.discussion_title ?? tr("Add")} onClick={() => setView('discussion')} />
                )}
              </>
            )}
          </Section>
          {can('change_info') && (
            <Section footer={isChannel ? tr("Signatures show the admin who wrote each post.") : undefined}>
              {isChannel ? (
                <>
                  <ToggleRow icon={<IconTile bg="bg-sky-500"><SignatureIcon width={18} height={18} /></IconTile>} label={tr("Sign messages")}
                    checked={!!chat.signatures} onChange={(v) => void run(() => chatsApi.update(chat.id, { signatures: v }))} />
                  <ToggleRow icon={<IconTile bg="bg-teal-500"><ChatBubbleIcon width={18} height={18} /></IconTile>} label={tr("Comments")}
                    sub={tr("Subscribers can comment on posts")} checked={chat.comments}
                    onChange={(v) => void run(() => chatsApi.update(chat.id, { comments: v }))} />
                </>
              ) : (
                <ToggleRow label={tr("Topics")} sub={tr("Split the group into topics, like a forum")} checked={chat.forum}
                  onChange={(v) => void run(() => chatsApi.update(chat.id, { forum: v }))} />
              )}
            </Section>
          )}
          <Section>
            <Row icon={<IconTile bg="bg-green-600"><ShieldIcon width={18} height={18} /></IconTile>} label={tr("Administrators")} value={admins.length}
              onClick={() => setView('admins')} />
            <Row icon={<IconTile bg="bg-blue-500"><UsersIcon width={18} height={18} /></IconTile>} label={isChannel ? tr("Subscribers") : tr("Members")}
              value={chat.members_count} onClick={() => setView('members')} />
            {can('ban_users') && (
              <Row icon={<IconTile bg="bg-red-500"><BlockIcon width={18} height={18} /></IconTile>} label={tr("Removed Users")} onClick={() => setView('banned')} />
            )}
          </Section>
        </div>
        {errorLine}
      </Modal>
    )
  }

  // ---------------------------------------------------------------- main page
  return (
    <Modal title={isChannel ? tr("Channel info") : tr("Group info")} onClose={onClose}
      action={isAdmin ? <button className="rounded-full px-3 py-1.5 font-semibold text-brand-500 hover:bg-brand-500/10" onClick={() => setView('edit')}>{tr("Edit")}</button> : undefined}>
      <div className="flex flex-col items-center px-5 pt-5">
        <Avatar id={chat.id} name={chat.title} url={chat.avatar_url} size={104} group={!isChannel} />
        <h3 className="mt-3 text-center text-xl font-semibold" style={{ color: chat.color != null ? NAME_COLORS[chat.color]?.hex : undefined }}>{chat.title}</h3>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {chat.members_count} {isChannel ? (chat.members_count === 1 ? 'subscriber' : 'subscribers') : chat.members_count === 1 ? 'member' : 'members'}
        </p>
      </div>

      <div className="relative mt-4 flex gap-2 px-4" data-testid="profile-actions">
        <Action icon={muted ? <BellOffIcon width={22} height={22} /> : <BellIcon width={22} height={22} />} label={muted ? 'unmute' : 'mute'}
          onClick={() => void run(() => chatsApi.mute(chat.id, muted ? null : 0))} />
        {isChannel && chat.discussion_chat_id && <Action icon={<ChatBubbleIcon width={22} height={22} />} label={tr("discuss")} onClick={discuss} />}
        {onSearch && <Action icon={<SearchIcon width={22} height={22} />} label={tr("search")} onClick={() => { onClose(); onSearch() }} />}
        <Action icon={<LogoutIcon width={22} height={22} />} label={tr("leave")} danger onClick={() => void leave()} />
        <Action icon={<MoreHorizontalIcon width={22} height={22} />} label={tr("more")} onClick={() => setMoreOpen((v) => !v)} />
        {moreOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
            <div className="absolute right-4 top-full z-20 mt-1 w-52 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-600">
              {chat.username && (
                <button className="menu-item text-sm" onClick={() => void copyLink()}><LinkIcon width={18} height={18} /> {tr("Copy link")}</button>
              )}
              {isAdmin && (
                <button className="menu-item text-sm" onClick={() => { setMoreOpen(false); setView('edit') }}><ShieldIcon width={18} height={18} /> {tr("Manage")} {word}</button>
              )}
              {!chat.is_owner && (
                <button className="menu-item text-sm text-red-500" onClick={() => { setMoreOpen(false); setView('report') }}>
                  <FlagIcon width={18} height={18} /> {tr("Report")}
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {copied && <p className="pt-2 text-center text-sm text-brand-500">{tr("Link copied")}</p>}
      {errorLine}

      {(chat.description || chat.username) && (
        <div className="mx-4 mt-4 space-y-2 rounded-xl bg-slate-50 px-4 py-3 dark:bg-night-700">
          {chat.description && (
            <div>
              <p className="whitespace-pre-wrap">{chat.description}</p>
              <p className="text-xs text-slate-500">{tr("Description")}</p>
            </div>
          )}
          {chat.username && (
            <button className="flex w-full items-center gap-2 text-left" onClick={() => void copyLink()}>
              <span className="min-w-0">
                <span className="block truncate text-brand-500">{channelLink(chat.username)}</span>
                <span className="text-xs text-slate-500">{tr("Link — click to copy")}</span>
              </span>
            </button>
          )}
        </div>
      )}

      {!isChannel && (
        <div className="mt-4 border-t border-slate-100 px-2 py-2 dark:border-night-700">
          <div className="flex items-center justify-between px-3 py-1">
            <p className="text-sm font-medium text-brand-500">{chat.members_count} {tr("members")}</p>
            {can('invite_users') && <button className="text-sm font-medium text-brand-500 hover:underline" onClick={() => setView('add')}>{tr("+ Add")}</button>}
          </div>
          {members.map((m) => memberRow(m))}
        </div>
      )}

      <SharedMedia chatId={chat.id} onNavigate={onClose} />
    </Modal>
  )
}

/** Admins: the chat's invite link (created on demand), copy and revoke. */
function InviteLinkSection({ chatId }: { chatId: number }) {
  const [link, setLink] = useState<InviteLink | null | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    invitesApi.list(chatId).then((l) => setLink(l[0] ?? null)).catch(() => setLink(null))
  }, [chatId])
  const url = link ? `${window.location.origin}/invite/${link.token}` : ''
  const create = async () => setLink(await invitesApi.create(chatId))
  const revoke = async () => {
    if (!link || !window.confirm('Revoke this link? It will stop working and a new one will be created.')) return
    await invitesApi.revoke(chatId, link.token)
    await create()
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }
  if (link === undefined) return <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>
  return (
    <div className="px-5 pt-4">
      <p className="text-sm font-medium text-brand-500">{tr("Invite link")}</p>
      {link ? (
        <>
          <button className="mt-1 flex w-full items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-left dark:bg-night-900" onClick={() => void copy()}>
            <LinkIcon width={16} height={16} className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1 truncate text-sm" data-testid="invite-link">{url}</span>
            <span className="text-xs text-brand-500">{copied ? tr("Copied!") : tr("Copy")}</span>
          </button>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{link.uses} {link.uses === 1 ? 'person' : 'people'} {tr("joined")}</span>
            <button className="text-red-500 hover:underline" onClick={() => void revoke()}>{tr("Revoke link")}</button>
          </div>
        </>
      ) : (
        <button className="mt-1 text-sm font-medium text-brand-500 hover:underline" onClick={() => void create()}>{tr("Create invite link")}</button>
      )}
    </div>
  )
}
