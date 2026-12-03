import Avatar from '../Avatar'

/** Avatar with Telegram's story ring: gradient = unseen stories, grey = all seen. */
export default function StoryAvatar({ id, name, url, size, state }: {
  id: number
  name: string
  url: string | null
  size: number
  state: 'unseen' | 'seen' | 'none'
}) {
  if (state === 'none') return <Avatar id={id} name={name} url={url} size={size} />
  return (
    <span
      className={`inline-flex shrink-0 rounded-full p-[2px] ${
        state === 'unseen' ? 'bg-gradient-to-tr from-emerald-400 via-sky-500 to-brand-500' : 'bg-slate-300 dark:bg-night-500'
      }`}
    >
      <span className="rounded-full bg-white p-[2px] dark:bg-night-800">
        <Avatar id={id} name={name} url={url} size={size - 8} />
      </span>
    </span>
  )
}
