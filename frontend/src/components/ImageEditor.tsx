import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { CheckIcon, CloseIcon, EditIcon, FlipIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

type Tool = 'crop' | 'draw'
type Rect = { x: number; y: number; w: number; h: number } // fractions of the image
type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

const COLORS = ['#ffffff', '#000000', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7']
const ASPECTS: [string, number | null][] = [['Free', null], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]]
const MAX_SIDE = 4096
const MIN_CROP = 0.05

function canvasFrom(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  c.getContext('2d')!.drawImage(src, 0, 0, w, h)
  return c
}

/**
 * Edit a photo before sending: crop (with aspect presets), rotate, flip and draw.
 * Every finished step is "baked" into the image, so undo is simply going back a step.
 */
export default function ImageEditor({ file, onDone, onCancel }: {
  file: File
  onDone: (edited: File) => void
  onCancel: () => void
}) {
  const [history, setHistory] = useState<HTMLCanvasElement[]>([])
  const base = history[history.length - 1] ?? null
  const [tool, setTool] = useState<Tool>('crop')
  const [crop, setCrop] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 })
  const [aspect, setAspect] = useState<number | null>(null)
  const [color, setColor] = useState(COLORS[2])
  const [size, setSize] = useState(6)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const viewRef = useRef<HTMLCanvasElement>(null)
  const drawRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ handle: Handle; x: number; y: number; start: Rect } | null>(null)
  const drawing = useRef<{ x: number; y: number } | null>(null)
  const [dirtyDrawing, setDirtyDrawing] = useState(false)

  // Load the photo (downscaled if huge)
  useEffect(() => {
    let cancelled = false
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
      setHistory([canvasFrom(img, Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale))])
      setError('')
    }
    // A load cancelled by the cleanup below isn't a broken image
    img.onerror = () => !cancelled && setError("This image can't be edited")
    img.src = url
    return () => {
      cancelled = true
      URL.revokeObjectURL(url)
    }
  }, [file])

  // Show the current step
  useEffect(() => {
    const v = viewRef.current
    const d = drawRef.current
    if (!base || !v || !d) return
    v.width = base.width
    v.height = base.height
    v.getContext('2d')!.drawImage(base, 0, 0)
    d.width = base.width
    d.height = base.height
    setDirtyDrawing(false)
    setCrop({ x: 0, y: 0, w: 1, h: 1 })
  }, [base])

  const push = (c: HTMLCanvasElement) => setHistory((h) => [...h.slice(-11), c])

  const bakeDrawing = useCallback((): HTMLCanvasElement | null => {
    if (!base || !dirtyDrawing || !drawRef.current) return null
    const c = canvasFrom(base, base.width, base.height)
    c.getContext('2d')!.drawImage(drawRef.current, 0, 0)
    return c
  }, [base, dirtyDrawing])

  const cropChanged = crop.x > 0.001 || crop.y > 0.001 || crop.w < 0.999 || crop.h < 0.999
  const bakeCrop = (): HTMLCanvasElement | null => {
    if (!base || !cropChanged) return null
    const sx = Math.round(crop.x * base.width)
    const sy = Math.round(crop.y * base.height)
    const sw = Math.max(1, Math.round(crop.w * base.width))
    const sh = Math.max(1, Math.round(crop.h * base.height))
    const c = document.createElement('canvas')
    c.width = sw
    c.height = sh
    c.getContext('2d')!.drawImage(base, sx, sy, sw, sh, 0, 0, sw, sh)
    return c
  }

  /** Finish the current tool's pending work (so the next operation starts from it). */
  const commitPending = (): HTMLCanvasElement | null => {
    const next = tool === 'draw' ? bakeDrawing() : bakeCrop()
    if (next) push(next)
    return next ?? base
  }

  const switchTool = (t: Tool) => {
    if (t === tool) return
    commitPending()
    setTool(t)
  }

  const transform = (kind: 'rotate' | 'flip') => {
    const src = commitPending()
    if (!src) return
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')!
    if (kind === 'rotate') {
      c.width = src.height
      c.height = src.width
      ctx.translate(c.width, 0)
      ctx.rotate(Math.PI / 2)
    } else {
      c.width = src.width
      c.height = src.height
      ctx.translate(c.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(src, 0, 0)
    push(c)
  }

  const applyAspect = (a: number | null) => {
    setAspect(a)
    if (!a || !base) return setCrop({ x: 0, y: 0, w: 1, h: 1 })
    const imgRatio = base.width / base.height
    // largest centred rect of ratio a (in pixels) -> fractions
    let w = 1
    let h = imgRatio / a
    if (h > 1) {
      h = 1
      w = a / imgRatio
    }
    setCrop({ x: (1 - w) / 2, y: (1 - h) / 2, w, h })
  }

  // --- crop dragging -------------------------------------------------------------
  const frac = (e: { clientX: number; clientY: number }) => {
    const r = viewRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const startDrag = (handle: Handle) => (e: RPointerEvent) => {
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    const p = frac(e)
    drag.current = { handle, x: p.x, y: p.y, start: crop }
  }
  const onDragMove = (e: RPointerEvent) => {
    const d = drag.current
    if (!d || !base) return
    const p = frac(e)
    const dx = p.x - d.x
    const dy = p.y - d.y
    const s = d.start
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    if (d.handle === 'move') {
      setCrop({ ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) })
      return
    }
    let { x, y, w, h } = s
    if (d.handle.includes('w')) {
      x = clamp(s.x + dx, 0, s.x + s.w - MIN_CROP)
      w = s.x + s.w - x
    }
    if (d.handle.includes('e')) w = clamp(s.w + dx, MIN_CROP, 1 - s.x)
    if (d.handle.includes('n')) {
      y = clamp(s.y + dy, 0, s.y + s.h - MIN_CROP)
      h = s.y + s.h - y
    }
    if (d.handle.includes('s')) h = clamp(s.h + dy, MIN_CROP, 1 - s.y)
    if (aspect) {
      // keep the ratio: follow the width, fit the height (pixels -> fractions)
      const ratio = (aspect * base.height) / base.width
      h = w / ratio
      if (d.handle.includes('n')) y = s.y + s.h - h
      if (y < 0 || y + h > 1) {
        h = d.handle.includes('n') ? s.y + s.h : 1 - y
        w = h * ratio
        if (d.handle.includes('w')) x = s.x + s.w - w
        if (d.handle.includes('n')) y = s.y + s.h - h
      }
    }
    setCrop({ x, y, w, h })
  }
  const endDrag = () => {
    drag.current = null
  }

  // --- drawing -----------------------------------------------------------------
  const pixel = (e: { clientX: number; clientY: number }) => {
    const c = drawRef.current!
    const r = c.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, scale: c.width / r.width }
  }
  const drawStart = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (tool !== 'draw') return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = pixel(e)
    drawing.current = p
    const ctx = drawRef.current!.getContext('2d')!
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(p.x, p.y, (size * p.scale) / 2, 0, Math.PI * 2)
    ctx.fill()
    setDirtyDrawing(true)
  }
  const drawMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const last = drawing.current
    if (!last) return
    const p = pixel(e)
    const ctx = drawRef.current!.getContext('2d')!
    ctx.strokeStyle = color
    ctx.lineWidth = size * p.scale
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(last.x, last.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    drawing.current = p
  }
  const drawEnd = () => {
    drawing.current = null
  }

  const undo = () => {
    if (dirtyDrawing && drawRef.current) {
      drawRef.current.getContext('2d')!.clearRect(0, 0, drawRef.current.width, drawRef.current.height)
      setDirtyDrawing(false)
      return
    }
    if (cropChanged) {
      setCrop({ x: 0, y: 0, w: 1, h: 1 })
      return
    }
    setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h))
  }

  const done = async () => {
    const out = commitPending()
    if (!out) return
    setSaving(true)
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    out.toBlob((blob) => {
      setSaving(false)
      if (!blob) return setError('Could not save the image')
      const name = file.name.replace(/\.[^.]+$/, '') + (type === 'image/png' ? '.png' : '.jpg')
      onDone(new File([blob], name, { type }))
    }, type, 0.92)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const canUndo = history.length > 1 || dirtyDrawing || cropChanged
  const btn = (active: boolean) =>
    `flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition ${active ? 'bg-white text-slate-900' : 'text-white hover:bg-white/10'}`

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/95 text-white" role="dialog" aria-label={tr("Edit photo")}>
      <div className="flex items-center gap-2 p-3">
        <button className="icon-btn h-10 w-10 text-white hover:bg-white/10" onClick={onCancel} aria-label={tr("Cancel editing")}><CloseIcon /></button>
        <div className="flex flex-1 justify-center gap-1">
          <button className={btn(tool === 'crop')} onClick={() => switchTool('crop')} aria-pressed={tool === 'crop'}>{tr("✂︎ Crop")}</button>
          <button className={btn(tool === 'draw')} onClick={() => switchTool('draw')} aria-pressed={tool === 'draw'}>
            <EditIcon width={16} height={16} /> {tr("Draw")}
          </button>
        </div>
        <button className="rounded-full px-3 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-40" onClick={undo} disabled={!canUndo}>{tr("Undo")}</button>
        <button className="flex h-10 items-center gap-1.5 rounded-full bg-brand-500 px-4 font-semibold hover:bg-brand-600" onClick={() => void done()}
          disabled={!base || saving} aria-label={tr("Done editing")}>
          {saving ? <Spinner className="h-4 w-4" /> : <CheckIcon width={18} height={18} />} {tr("Done")}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-4" onPointerMove={onDragMove} onPointerUp={endDrag}>
        {error && <p className="text-red-400">{error}</p>}
        {!base && !error && <Spinner className="h-8 w-8" />}
        <div ref={boxRef} className={`relative ${base ? '' : 'hidden'}`} style={{ lineHeight: 0 }}>
          <canvas ref={viewRef} className="max-h-[calc(100vh-190px)] max-w-[calc(100vw-32px)]" />
          <canvas ref={drawRef} data-testid="draw-layer"
            className={`absolute inset-0 h-full w-full ${tool === 'draw' ? 'cursor-crosshair touch-none' : 'pointer-events-none'}`}
            onPointerDown={drawStart} onPointerMove={drawMove} onPointerUp={drawEnd} onPointerCancel={drawEnd} />
          {tool === 'crop' && base && (
            <div className="absolute inset-0 touch-none">
              <div data-testid="crop-rect" className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
                style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
                onPointerDown={startDrag('move')}>
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                  {Array.from({ length: 9 }, (_, i) => <div key={i} className="border border-white/25" />)}
                </div>
                {(['nw', 'ne', 'sw', 'se'] as Handle[]).map((hdl) => (
                  <div key={hdl} data-handle={hdl} onPointerDown={startDrag(hdl)}
                    className={`absolute h-5 w-5 border-white ${hdl.includes('n') ? '-top-1 border-t-4' : '-bottom-1 border-b-4'} ${
                      hdl.includes('w') ? '-left-1 border-l-4' : '-right-1 border-r-4'} ${
                      hdl === 'nw' || hdl === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`} />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 p-3 pb-5">
        {tool === 'crop' ? (
          <>
            <button className={btn(false)} onClick={() => transform('rotate')} aria-label={tr("Rotate")}>{tr("⟳ Rotate")}</button>
            <button className={btn(false)} onClick={() => transform('flip')} aria-label={tr("Flip")}><FlipIcon width={16} height={16} /> {tr("Flip")}</button>
            <span className="mx-1 h-6 w-px bg-white/20" />
            {ASPECTS.map(([label, a]) => (
              <button key={label} className={btn(aspect === a)} onClick={() => applyAspect(a)} aria-pressed={aspect === a}>{label}</button>
            ))}
          </>
        ) : (
          <>
            {COLORS.map((c) => (
              <button key={c} aria-label={`Colour ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
                className={`h-8 w-8 rounded-full border-2 ${color === c ? 'border-brand-400 ring-2 ring-white' : 'border-white/40'}`} style={{ background: c }} />
            ))}
            <label className="ml-2 flex items-center gap-2 text-sm">
              {tr("Size")}
              <input type="range" min={2} max={40} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label={tr("Brush size")} />
            </label>
          </>
        )}
      </div>
    </div>
  )
}
