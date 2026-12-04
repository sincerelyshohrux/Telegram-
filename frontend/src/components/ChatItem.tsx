import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { typingNames, useChatsStore } from '../store/chats'
import type { Chat } from '../types'
import { formatChatListTime, messagePreview } from '../utils/format'
import { stripMarkup } from '../utils/markup'
import Avatar from './Avatar'
import StoryAvatar from './stories/StoryAvatar'
import { useStoriesStore } from '../store/stories'
import { chatInFolder, useFoldersStore } from '../store/folders'
import { useUiStore } from '../store/ui'
import { NAME_COLORS } from '../utils/theme'
import { BellOffIcon, LockIcon, MegaphoneIcon, Ticks, UsersIcon } from './Icons'
import { isMuted } from '../utils/notify'
import { tr } from '../i18n'

interface Props {
  chat: Chat
  myId: number
  active: boolean
  onClick: () => void
}

function ChatItem({ chat, myId, active, onClick }: Props) {
  const typing = useChatsStore(useShallow((s) => typingNames(s.typing, chat.id)))
  const peerOnline = useChatsStore((s) => (chat.peer ? s.presence[chat.peer.id]?.is_online : false))
  const storyGroup = useStoriesStore((s) =>
    chat.peer && !chat.is_saved ? s.groups.find((g) => g.user.id === chat.peer!.id) : undefined,
  )
  const tags = useFoldersStore(useShallow((s) =>
    s.folders.filter((f) => f.color !== null && f.color !== undefined && chatInFolder({ ...chat, unread_count: 1 }, f)),
  ))
  const showTags = useUiStore((s) => s.activeFolder === null) && tags.length > 0
  const muted = isMuted(chat)
  const last = chat.last_message
  const mine = last && last.sender_id === myId
  const read = !!(last && chat.others_read_up_to && chat.others_read_up_to >= last.id)

  let prefix = ''
  if (last && chat.type === 'group') {
    prefix = mine ? 'You: ' : last.sender ? `${last.sender.display_name.split(' ')[0]}: ` : ''
  }

  const sub = active ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition ${
        active ? 'bg-brand-500 text-white' : 'text-slate-900 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-night-700'
      }`}
    >
      {storyGroup ? (
        <span role="button" tabIndex={-1} aria-label={`${chat.title} story`} className="shrink-0"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            useStoriesStore.getState().open(storyGroup.user.id)
          }}>
          <StoryAvatar id={chat.id} name={chat.title} url={chat.avatar_url} size={54} state={storyGroup.has_unseen ? 'unseen' : 'seen'} />
        </span>
      ) : (
        <Avatar id={chat.id} name={chat.title} url={chat.avatar_url} size={54} online={!!peerOnline} group={chat.type === 'group'} saved={chat.is_saved} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {chat.type === 'group' && <UsersIcon width={15} height={15} className={`shrink-0 ${sub}`} />}
          {chat.type === 'channel' && <MegaphoneIcon width={16} height={16} className={`shrink-0 ${sub}`} />}
          {chat.type === 'secret' && <LockIcon width={14} height={14} className={`shrink-0 ${active ? '' : 'text-emerald-600 dark:text-emerald-400'}`} aria-label={tr("Secret chat")} />}
          <span className={`truncate font-semibold ${chat.type === 'secret' && !active ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{chat.title}</span>
          {muted && <BellOffIcon width={14} height={14} className={`shrink-0 ${sub}`} aria-label={tr("Muted")} />}
          <span className={`ml-auto flex shrink-0 items-center gap-1 text-xs ${sub}`}>
            {mine && !chat.is_saved && <Ticks read={read} className={active ? 'text-white' : 'text-brand-500'} />}
            {last ? formatChatListTime(last.created_at) : ''}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span className={`truncate text-[15px] ${sub}`}>
            {typing.length > 0 ? (
              <span className={active ? 'text-white' : 'text-brand-500'}>
                {chat.type === 'group' ? tr('{name} is typing…', { name: typing[0] }) : tr('typing…')}
              </span>
            ) : chat.draft && !active ? (
              <>
                <span className="text-red-500">{tr("Draft:")} </span>
                {stripMarkup(chat.draft.text)}
              </>
            ) : last ? (
              <>
                {prefix && <span className={active ? 'text-white' : 'text-slate-700 dark:text-slate-200'}>{prefix}</span>}
                {messagePreview(last)}
              </>
            ) : (
              <span className="italic">{chat.type === 'group' ? tr('Group created')
                : chat.type === 'secret' ? (chat.secret?.state === 'pending'
                  ? (chat.secret.is_initiator ? tr('Waiting for {name} to accept…', { name: chat.peer?.first_name || chat.title }) : tr('Invited you to a secret chat'))
                  : chat.secret?.state === 'closed' ? tr('Secret chat closed') : tr('Secret chat started'))
                : tr('No messages yet')}</span>
            )}
          </span>
          {chat.unread_count > 0 && (
            <span
              className={`ml-auto flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${
                active ? 'bg-white text-brand-500' : muted ? 'bg-slate-400 text-white dark:bg-night-500' : 'bg-brand-500 text-white'
              }`}
            >
              {chat.unread_count > 999 ? '999+' : chat.unread_count}
            </span>
          )}
        </div>
        {showTags && (
          <div className="mt-1 flex gap-1 overflow-hidden">
            {tags.map((f) => (
              <span key={f.id} className="shrink-0 rounded px-1.5 text-[11px] font-semibold"
                style={{ color: active ? '#fff' : NAME_COLORS[f.color!].hex, background: active ? 'rgba(255,255,255,.2)' : `${NAME_COLORS[f.color!].hex}22` }}>
                {f.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </button>
  )
}

export default memo(ChatItem)
