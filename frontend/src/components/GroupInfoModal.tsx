import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chatsApi, invitesApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useMessagesStore } from '../store/messages'
import type { Chat, InviteLink, User } from '../types'
import { formatLastSeen } from '../utils/format'
import Avatar from './Avatar'
import { CameraIcon, EditIcon, LinkIcon, LogoutIcon } from './Icons'
import { channelLink } from './CreateChannelModal'
import Modal from './Modal'
import ProfileModal from './ProfileModal'
import Spinner from './Spinner'
import UserPicker from './UserPicker'
import SharedMedia from './SharedMedia'
import { ToggleRow } from './settings/ui'

export default function GroupInfoModal({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const myId = useAuthStore((s) => s.user?.id)
  const presence = useChatsStore((s) => s.presence)
  const upsert = useChatsStore((s) => s.upsert)
  const navigate = useNavigate()
  const isAdmin = chat.my_role === 'admin'
  const isChannel = chat.type === 'channel'
  const word = isChannel ? 'channel' : 'group'
  const [editingInfo, setEditingInfo] = useState(false)
  const [description, setDescription] = useState(chat.description)
  const [link, setLink] = useState(chat.username ?? '')
  const [copied, setCopied] = useState(false)

  const [editingTitle, setEditingTitle] = useState(false)
  const [title, setTitle] = useState(chat.title)
  const [adding, setAdding] = useState(false)
  const [toAdd, setToAdd] = useState<User[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [viewUser, setViewUser] = useState<number | null>(null)
  const [memberMenu, setMemberMenu] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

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

  const saveTitle = async () => {
    if (!title.trim()) return setError(`${isChannel ? 'Channel' : 'Group'} name cannot be empty`)
    if (await run(() => chatsApi.rename(chat.id, title.trim()))) setEditingTitle(false)
  }

  const onAvatar = (file?: File) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Please choose an image file')
    void run(() => chatsApi.uploadAvatar(chat.id, file)).finally(() => {
      if (fileRef.current) fileRef.current.value = ''
    })
  }

  const saveInfo = async () => {
    if (await run(() => chatsApi.update(chat.id, { description: description.trim(), ...(isChannel ? { username: link.trim() } : {}) })))
      setEditingInfo(false)
  }

  const copyLink = async () => {
    if (!chat.username) return
    try {
      await navigator.clipboard.writeText(channelLink(chat.username))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }

  const addMembers = async () => {
    if (toAdd.length === 0) return
    if (await run(() => chatsApi.addMembers(chat.id, toAdd.map((u) => u.id)))) {
      setAdding(false)
      setToAdd([])
    }
  }

  const leave = async () => {
    if (!window.confirm(`Leave "${chat.title}"?`)) return
    if (await run(() => chatsApi.leave(chat.id).then(() => undefined))) {
      useChatsStore.getState().remove(chat.id)
      useMessagesStore.getState().dropChat(chat.id)
      onClose()
      navigate('/')
    }
  }

  const sortedMembers = [...chat.members].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1
    return a.user.display_name.localeCompare(b.user.display_name)
  })

  if (viewUser !== null) return <ProfileModal userId={viewUser} onClose={() => setViewUser(null)} />

  if (adding) {
    return (
      <Modal
        title={isChannel ? 'Add subscribers' : 'Add members'}
        onClose={() => setAdding(false)}
        footer={
          <div className="flex justify-end gap-2">
            {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
            <button className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
            <button className="btn-primary" onClick={addMembers} disabled={busy || toAdd.length === 0}>
              {busy && <Spinner className="h-4 w-4" />} Add {toAdd.length || ''}
            </button>
          </div>
        }
      >
        <UserPicker selected={toAdd} onChange={setToAdd} excludeIds={chat.members.map((m) => m.user.id)} />
      </Modal>
    )
  }

  return (
    <Modal title={isChannel ? 'Channel info' : 'Group info'} onClose={onClose}>
      <div className="flex flex-col items-center px-5 pt-5">
        <div className="relative">
          <Avatar id={chat.id} name={chat.title} url={chat.avatar_url} size={104} group={!isChannel} />
          {isAdmin && (
            <button className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-brand-500 text-white shadow-lg hover:bg-brand-600"
              onClick={() => fileRef.current?.click()} disabled={busy} aria-label={`Change ${word} photo`}>
              <CameraIcon width={18} height={18} />
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
            onChange={(e) => onAvatar(e.target.files?.[0])} />
        </div>
        {isAdmin && chat.avatar_url && (
          <button className="mt-2 text-sm text-red-500 hover:underline" disabled={busy}
            onClick={() => run(() => chatsApi.deleteAvatar(chat.id))}>Remove photo</button>
        )}
        {editingTitle ? (
          <div className="mt-3 flex w-full gap-2">
            <input className="input" value={title} maxLength={128} autoFocus onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && saveTitle()} />
            <button className="btn-primary" onClick={saveTitle} disabled={busy}>Save</button>
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <h3 className="text-xl font-semibold">{chat.title}</h3>
            {isAdmin && (
              <button className="icon-btn h-8 w-8" onClick={() => setEditingTitle(true)} aria-label={`Rename ${word}`}>
                <EditIcon width={16} height={16} />
              </button>
            )}
          </div>
        )}
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {chat.members_count} {isChannel ? (chat.members_count === 1 ? 'subscriber' : 'subscribers') : 'members'}
        </p>
        {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      </div>

      <div className="mt-4 space-y-1 border-t border-slate-100 px-5 pt-3 dark:border-night-700">
        {editingInfo ? (
          <div className="space-y-2">
            <textarea className="input resize-none" rows={2} maxLength={255} placeholder="Description" value={description}
              onChange={(e) => setDescription(e.target.value)} />
            {isChannel && (
              <div className="flex items-center rounded-lg border border-slate-200 px-3 dark:border-night-600">
                <span className="text-sm text-slate-500">/join/</span>
                <input className="min-w-0 flex-1 bg-transparent py-2 outline-none" placeholder="public link (empty = private)" value={link}
                  aria-label="Public link" onChange={(e) => setLink(e.target.value.replace(/\s/g, ''))} />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setEditingInfo(false)}>Cancel</button>
              <button className="btn-primary" onClick={() => void saveInfo()} disabled={busy}>Save</button>
            </div>
          </div>
        ) : (
          <>
            {chat.description && (
              <div>
                <p className="whitespace-pre-wrap">{chat.description}</p>
                <p className="text-xs text-slate-500">Description</p>
              </div>
            )}
            {chat.username && (
              <button className="flex w-full items-center gap-2 text-left" onClick={() => void copyLink()}>
                <LinkIcon width={18} height={18} className="shrink-0 text-slate-500" />
                <span className="min-w-0">
                  <span className="block truncate text-brand-500">{channelLink(chat.username)}</span>
                  <span className="text-xs text-slate-500">{copied ? 'Copied!' : 'Link — click to copy'}</span>
                </span>
              </button>
            )}
            {isAdmin && (
              <button className="text-sm font-medium text-brand-500 hover:underline" onClick={() => setEditingInfo(true)}>
                {isChannel ? 'Edit description and link' : 'Edit description'}
              </button>
            )}
          </>
        )}
      </div>

      {isAdmin && <InviteLinkSection chatId={chat.id} />}
      {isAdmin && (
        <div className="mt-3 border-t border-slate-100 px-5 pt-2 dark:border-night-700">
          {isChannel ? (
            <ToggleRow label="Comments" sub="Subscribers can comment on posts" checked={chat.comments}
              onChange={(v) => void run(() => chatsApi.update(chat.id, { comments: v }))} />
          ) : (
            <ToggleRow label="Topics" sub="Split the group into topics, like a forum" checked={chat.forum}
              onChange={(v) => void run(() => chatsApi.update(chat.id, { forum: v }))} />
          )}
        </div>
      )}

      {(!isChannel || isAdmin) && (
      <div className="mt-4 border-t border-slate-100 px-2 py-2 dark:border-night-700">
        <div className="flex items-center justify-between px-3 py-1">
          <p className="text-sm font-medium text-brand-500">{isChannel ? 'Subscribers' : 'Members'}</p>
          {isAdmin && <button className="text-sm font-medium text-brand-500 hover:underline" onClick={() => setAdding(true)}>+ Add</button>}
        </div>
        {sortedMembers.map((m) => {
          const p = presence[m.user.id]
          const online = p?.is_online ?? m.user.is_online
          const isMe = m.user.id === myId
          return (
            <div key={m.user.id} className="relative flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-night-700">
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => !isMe && setViewUser(m.user.id)}>
                <Avatar id={m.user.id} name={m.user.display_name} url={m.user.avatar_url} size={42} online={online} />
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.user.display_name}{isMe && ' (you)'}</p>
                  <p className={`truncate text-sm ${online ? 'text-brand-500' : 'text-slate-500 dark:text-slate-400'}`}>
                    {online ? 'online' : formatLastSeen(p?.last_seen_at ?? m.user.last_seen_at)}
                  </p>
                </div>
              </button>
              {m.role === 'admin' && <span className="text-xs font-medium text-brand-500">admin</span>}
              {isAdmin && !isMe && (
                <div className="relative">
                  <button className="icon-btn h-8 w-8" onClick={() => setMemberMenu(memberMenu === m.user.id ? null : m.user.id)}
                    aria-label="Member actions">⋮</button>
                  {memberMenu === m.user.id && (
                    <div className="absolute right-0 top-9 z-10 w-48 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-600">
                      <button className="menu-item text-sm" disabled={busy}
                        onClick={() => { setMemberMenu(null); void run(() => chatsApi.setRole(chat.id, m.user.id, m.role === 'admin' ? 'member' : 'admin')) }}>
                        {m.role === 'admin' ? 'Dismiss admin' : 'Make admin'}
                      </button>
                      <button className="menu-item text-sm text-red-500" disabled={busy}
                        onClick={() => {
                          setMemberMenu(null)
                          if (window.confirm(`Remove ${m.user.display_name} from the ${word}?`))
                            void run(() => chatsApi.removeMember(chat.id, m.user.id))
                        }}>
                        Remove from {word}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      )}

      <SharedMedia chatId={chat.id} onNavigate={onClose} />

      <div className="border-t border-slate-100 p-2 dark:border-night-700">
        <button className="menu-item rounded-xl text-red-500" onClick={leave} disabled={busy}>
          <LogoutIcon width={20} height={20} /> Leave {word}
        </button>
      </div>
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
  if (link === undefined) return null
  return (
    <div className="mt-4 border-t border-slate-100 px-5 pt-3 dark:border-night-700">
      <p className="text-sm font-medium text-brand-500">Invite link</p>
      {link ? (
        <>
          <button className="mt-1 flex w-full items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-left dark:bg-night-900" onClick={() => void copy()}>
            <LinkIcon width={16} height={16} className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1 truncate text-sm" data-testid="invite-link">{url}</span>
            <span className="text-xs text-brand-500">{copied ? 'Copied!' : 'Copy'}</span>
          </button>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{link.uses} {link.uses === 1 ? 'person' : 'people'} joined</span>
            <button className="text-red-500 hover:underline" onClick={() => void revoke()}>Revoke link</button>
          </div>
        </>
      ) : (
        <button className="mt-1 text-sm font-medium text-brand-500 hover:underline" onClick={() => void create()}>Create invite link</button>
      )}
    </div>
  )
}
