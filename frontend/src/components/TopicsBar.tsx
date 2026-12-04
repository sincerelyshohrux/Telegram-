import { useState } from 'react'
import { topicsApi } from '../api'
import { errorMessage } from '../api/client'
import { useAuthStore } from '../store/auth'
import { useUiStore } from '../store/ui'
import type { Chat, Topic } from '../types'
import { PlusIcon } from './Icons'
import Modal from './Modal'
import { tr } from '../i18n'

const TOPIC_ICONS = ['💬', '📢', '❓', '💡', '🐞', '🎉', '📚', '💼', '🎮', '🎵', '📸', '🍔', '⚽', '🚀', '🔧', '❤️']

/** Topic chips under a forum group's header: All · General · topics · New topic. */
export default function TopicsBar({ chat, topics, active, onSelect }: {
  chat: Chat
  topics: Topic[]
  active: number | 'all'
  onSelect: (t: number | 'all') => void
}) {
  const myId = useAuthStore((s) => s.user?.id)
  const [editing, setEditing] = useState<Topic | 'new' | null>(null)
  const [menu, setMenu] = useState<{ topic: Topic; x: number; y: number } | null>(null)
  const isAdmin = chat.my_role === 'admin'

  const chip = (key: string, label: string, on: boolean, onClick: () => void, extra?: Partial<React.ButtonHTMLAttributes<HTMLButtonElement>>) => (
    <button key={key} onClick={onClick} {...extra}
      className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium shadow-sm transition ${
        on ? 'bg-brand-500 text-white' : 'bg-white/90 text-slate-700 hover:bg-white dark:bg-night-800/90 dark:text-slate-200'}`}>
      {typeof label === 'string' ? tr(label) : label}
    </button>
  )

  const act = async (fn: () => Promise<unknown>) => {
    setMenu(null)
    try {
      await fn()
    } catch (e) {
      useUiStore.getState().pushToast('Topic', errorMessage(e), 3000)
    }
  }

  return (
    <div className="relative z-10 flex gap-1.5 overflow-x-auto px-3 pb-1 pt-1" data-testid="topics-bar">
      {chip('all', 'All', active === 'all', () => onSelect('all'))}
      {chip('general', '# General', active === 0, () => onSelect(0))}
      {topics.map((t) =>
        chip(String(t.id), `${t.icon || '#'} ${t.title}${t.closed ? ' 🔒' : ''}`, active === t.id, () => onSelect(t.id), {
          onContextMenu: (e) => {
            if (!isAdmin && t.created_by_id !== myId) return
            e.preventDefault()
            setMenu({ topic: t, x: e.clientX, y: e.clientY })
          },
        }),
      )}
      <button onClick={() => setEditing('new')} aria-label={tr("New topic")}
        className="flex shrink-0 items-center gap-1 rounded-full bg-white/90 px-3 py-1 text-sm font-medium text-brand-500 shadow-sm hover:bg-white dark:bg-night-800/90">
        <PlusIcon width={14} height={14} /> {tr("Topic")}
      </button>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-44 overflow-hidden rounded-xl bg-white py-1 shadow-xl ring-1 ring-black/5 dark:bg-night-700"
            style={{ left: menu.x, top: menu.y }}>
            <button className="menu-item text-sm" onClick={() => { setEditing(menu.topic); setMenu(null) }}>{tr("Edit topic")}</button>
            <button className="menu-item text-sm" onClick={() => void act(() => topicsApi.update(menu.topic.id, { closed: !menu.topic.closed }))}>
              {menu.topic.closed ? tr("Reopen topic") : tr("Close topic")}
            </button>
            <button className="menu-item text-sm text-red-500" onClick={() => {
              if (!window.confirm(`Delete "${menu.topic.title}" and all its messages?`)) return
              void act(async () => {
                await topicsApi.remove(menu.topic.id)
                if (active === menu.topic.id) onSelect('all')
              })
            }}>{tr("Delete topic")}</button>
          </div>
        </>
      )}
      {editing && (
        <TopicModal chatId={chat.id} topic={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={(t) => { setEditing(null); onSelect(t.id) }} />
      )}
    </div>
  )
}

function TopicModal({ chatId, topic, onClose, onSaved }: { chatId: number; topic: Topic | null; onClose: () => void; onSaved: (t: Topic) => void }) {
  const [title, setTitle] = useState(topic?.title ?? '')
  const [icon, setIcon] = useState(topic?.icon ?? '💬')
  const [error, setError] = useState('')
  const save = async () => {
    if (!title.trim()) return setError('Enter a topic name')
    try {
      onSaved(topic ? await topicsApi.update(topic.id, { title: title.trim(), icon }) : await topicsApi.create(chatId, title.trim(), icon))
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  return (
    <Modal title={topic ? tr("Edit Topic") : tr("New Topic")} onClose={onClose}>
      <div className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-2xl dark:bg-night-900">{icon}</span>
          <input className="input" autoFocus maxLength={128} placeholder={tr("Topic name")} value={title} aria-label={tr("Topic name")}
            onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
        </div>
        <div className="grid grid-cols-8 gap-1">
          {TOPIC_ICONS.map((i) => (
            <button key={i} onClick={() => setIcon(i)} className={`rounded-lg p-1 text-xl ${icon === i ? 'bg-brand-500/15' : 'hover:bg-slate-100 dark:hover:bg-night-600'}`}>{i}</button>
          ))}
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        <button className="btn-primary w-full justify-center" onClick={() => void save()}>{topic ? tr("Save") : tr("Create Topic")}</button>
      </div>
    </Modal>
  )
}
