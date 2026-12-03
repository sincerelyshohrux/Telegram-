import { useState } from 'react'
import { avatarColor, initials } from '../utils/format'
import { BookmarkIcon } from './Icons'

interface Props {
  id: number
  name: string
  url?: string | null
  size?: number
  online?: boolean
  group?: boolean
  saved?: boolean
}

export default function Avatar({ id, name, url, size = 48, online = false, group = false, saved = false }: Props) {
  const [broken, setBroken] = useState(false)
  if (saved) {
    return (
      <div className="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-white" style={{ width: size, height: size }}>
        <BookmarkIcon width={size * 0.45} height={size * 0.45} />
      </div>
    )
  }
  const showImage = url && !broken
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {showImage ? (
        <img
          src={url}
          alt={name}
          onError={() => setBroken(true)}
          className="h-full w-full rounded-full object-cover"
          draggable={false}
        />
      ) : (
        <div
          className={`flex h-full w-full select-none items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white ${avatarColor(
            id + (group ? 3 : 0),
          )}`}
          style={{ fontSize: Math.max(11, size * 0.38) }}
        >
          {initials(name)}
        </div>
      )}
      {online && (
        <span
          className="absolute bottom-0 right-0 block rounded-full border-2 border-white bg-emerald-500 dark:border-night-800"
          style={{ width: Math.max(10, size * 0.27), height: Math.max(10, size * 0.27) }}
        />
      )}
    </div>
  )
}
