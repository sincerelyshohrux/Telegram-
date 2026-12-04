import { useAuthStore } from '../../store/auth'
import { useStoriesStore } from '../../store/stories'
import { PlusIcon } from '../Icons'
import StoryAvatar from './StoryAvatar'
import { tr } from '../../i18n'

/** Horizontal strip of story circles above the chat list. */
export default function StoriesBar() {
  const me = useAuthStore((s) => s.user)
  const groups = useStoriesStore((s) => s.groups)
  const open = useStoriesStore((s) => s.open)
  const setCamera = useStoriesStore((s) => s.setCamera)
  if (!me) return null
  const mine = groups.find((g) => g.user.id === me.id)
  const others = groups.filter((g) => g.user.id !== me.id)

  return (
    <div className="scroll-thin flex shrink-0 gap-3 overflow-x-auto px-3 pb-2 pt-1" data-testid="stories-bar">
      <div className="flex w-16 shrink-0 flex-col items-center gap-1">
        <div className="relative">
          <button aria-label={mine ? tr("Open my story") : tr("Add story")}
            onClick={() => (mine ? open(me.id, false) : setCamera(true))}>
            <StoryAvatar id={me.id} name={me.display_name} url={me.avatar_url} size={58} state={mine ? 'seen' : 'none'} />
          </button>
          <button aria-label={tr("New story")} onClick={() => setCamera(true)}
            className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-brand-500 text-white dark:border-night-800">
            <PlusIcon width={14} height={14} strokeWidth={3} />
          </button>
        </div>
        <span className="w-full truncate text-center text-xs text-slate-500 dark:text-slate-400">{tr("My Story")}</span>
      </div>
      {others.map((g) => (
        <button key={g.user.id} className="flex w-16 shrink-0 flex-col items-center gap-1" onClick={() => open(g.user.id)}
          aria-label={`${g.user.display_name} story`}>
          <StoryAvatar id={g.user.id} name={g.user.display_name} url={g.user.avatar_url} size={58}
            state={g.has_unseen ? 'unseen' : 'seen'} />
          <span className={`w-full truncate text-center text-xs ${g.has_unseen ? 'font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
            {g.user.first_name || g.user.display_name}
          </span>
        </button>
      ))}
    </div>
  )
}
