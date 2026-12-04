import type { Message } from '../types'
import { tr } from '../i18n'

// Items per row for an album of n, like Telegram's mosaic
const ROWS: Record<number, number[]> = {
  2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [2, 2, 3], 8: [2, 3, 3], 9: [3, 3, 3], 10: [3, 3, 4],
}

/** Photos/videos sent together, drawn as one grid. */
export default function AlbumGrid({ items, onOpenImage }: { items: Message[]; onOpenImage: (url: string) => void }) {
  const layout = ROWS[items.length] ?? [items.length]
  const rows: Message[][] = []
  let i = 0
  for (const n of layout) {
    rows.push(items.slice(i, i + n))
    i += n
  }
  const height = (count: number, rowsTotal: number) => (rowsTotal === 1 ? 220 : count === 1 ? 240 : count === 2 ? 170 : 130)

  return (
    <div className="flex w-[min(420px,70vw)] flex-col gap-0.5" data-testid="album">
      {rows.map((row, r) => (
        <div key={r} className="flex gap-0.5" style={{ height: height(row.length, rows.length) }}>
          {row.map((m) =>
            m.deleted || !m.file_url ? (
              <div key={m.id} className="flex flex-1 items-center justify-center bg-black/10 text-xs text-slate-500">{tr("Deleted")}</div>
            ) : m.file_type === 'video' ? (
              <video key={m.id} src={m.file_url} controls preload="metadata" playsInline className="min-w-0 flex-1 bg-black object-cover" />
            ) : (
              <button key={m.id} className="min-w-0 flex-1 overflow-hidden" onClick={() => onOpenImage(m.file_url!)}>
                <img src={m.file_url} alt={m.file_name || tr("Photo")} loading="lazy" className="h-full w-full object-cover transition hover:scale-[1.02]" />
              </button>
            ),
          )}
        </div>
      ))}
    </div>
  )
}
