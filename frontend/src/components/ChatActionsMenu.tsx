import { useState } from 'react'
import { blocksApi, chatsApi } from '../api'
import { errorMessage } from '../api/client'
import { useChatsStore } from '../store/chats'
import { useUiStore } from '../store/ui'
import type { Chat } from '../types'
import { isMuted } from '../utils/notify'
import { ArchiveIcon, BellIcon, BellOffIcon, BlockIcon, ClockIcon } from './Icons'

const MUTE_OPTIONS = [
  { label: 'For 1 hour', seconds: 3600 },
  { label: 'For 8 hours', seconds: 8 * 3600 },
  { label: 'For 2 days', seconds: 2 * 86400 },
  { label: 'Forever', seconds: 0 },
]

/** Menu items shared by the chat header "⋮" menu and the chat list right-click menu. */
export default function ChatActionsMenu({ chat, onClose, onScheduled }: { chat: Chat; onClose: () => void; onScheduled?: () => void }) {
  const [muteOpen, setMuteOpen] = useState(false)
  const muted = isMuted(chat)
  const upsert = useChatsStore((s) => s.upsert)

  const run = async (fn: () => Promise<unknown>) => {
    onClose()
    try {
      await fn()
    } catch (e) {
      useUiStore.getState().pushToast('Something went wrong', errorMessage(e), 4000)
    }
  }

  if (muteOpen) {
    return (
      <>
        {MUTE_OPTIONS.map((o) => (
          <button key={o.label} className="menu-item text-sm" onClick={() => void run(async () => upsert(await chatsApi.mute(chat.id, o.seconds)))}>
            <BellOffIcon width={18} height={18} /> {o.label}
          </button>
        ))}
      </>
    )
  }

  return (
    <>
      {muted ? (
        <button className="menu-item text-sm" onClick={() => void run(async () => upsert(await chatsApi.mute(chat.id, null)))}>
          <BellIcon width={18} height={18} /> Unmute
        </button>
      ) : (
        <button className="menu-item text-sm" onClick={(e) => { e.stopPropagation(); setMuteOpen(true) }}>
          <BellOffIcon width={18} height={18} /> Mute…
        </button>
      )}
      {onScheduled && (
        <button className="menu-item text-sm" onClick={() => { onClose(); onScheduled() }}>
          <ClockIcon width={18} height={18} /> Scheduled messages
        </button>
      )}
      <button className="menu-item text-sm" onClick={() => void run(async () => upsert(await chatsApi.archive(chat.id, !chat.archived)))}>
        <ArchiveIcon width={18} height={18} /> {chat.archived ? 'Unarchive' : 'Archive'}
      </button>
      {chat.type === 'private' && !chat.is_saved && chat.peer && (
        <button className={`menu-item text-sm ${chat.blocked ? '' : 'text-red-500'}`}
          onClick={() => void run(async () => {
            if (chat.blocked) await blocksApi.unblock(chat.peer!.id)
            else if (window.confirm(`Block ${chat.title}? They won't be able to message or call you.`)) await blocksApi.block(chat.peer!.id)
          })}>
          <BlockIcon width={18} height={18} /> {chat.blocked ? 'Unblock user' : 'Block user'}
        </button>
      )}
    </>
  )
}
