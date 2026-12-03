import { useEffect, useState } from 'react'
import { api } from '../api/client'

interface Preview {
  url: string
  site_name: string | null
  title: string | null
  description: string | null
  image: string | null
}

const cache = new Map<string, Promise<Preview | null>>()

function load(url: string): Promise<Preview | null> {
  let p = cache.get(url)
  if (!p) {
    p = api.get<Preview | null>('/api/link-preview', { params: { url } }).then((r) => r.data).catch(() => null)
    cache.set(url, p)
  }
  return p
}

/** Site name / title / description / image card under a message with a link. */
export default function LinkPreviewCard({ url }: { url: string }) {
  const [p, setP] = useState<Preview | null>(null)
  useEffect(() => {
    let alive = true
    void load(url).then((r) => alive && setP(r))
    return () => {
      alive = false
    }
  }, [url])
  if (!p) return null
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} data-testid="link-preview"
      className="mt-1.5 block max-w-[360px] overflow-hidden rounded-lg border-l-[3px] border-brand-500 bg-brand-500/10 px-2.5 py-1.5 text-[14px] leading-snug hover:bg-brand-500/15">
      {p.site_name && <span className="block font-semibold text-brand-600 dark:text-brand-400">{p.site_name}</span>}
      {p.title && <span className="block font-medium">{p.title}</span>}
      {p.description && <span className="line-clamp-3 block text-slate-600 dark:text-slate-300">{p.description}</span>}
      {p.image && <img src={p.image} alt="" loading="lazy" referrerPolicy="no-referrer" className="mt-1.5 max-h-48 w-full rounded-md object-cover"
        onError={(e) => (e.currentTarget.style.display = 'none')} />}
    </a>
  )
}
