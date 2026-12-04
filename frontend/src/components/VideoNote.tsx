import { useEffect, useRef, useState } from 'react'
import { messagesApi } from '../api'
import { errorMessage } from '../api/client'
import type { Message } from '../types'
import { formatDuration } from '../utils/format'
import { CloseIcon, SendIcon } from './Icons'
import { tr } from '../i18n'

const MAX_SECONDS = 60
const RING = 2 * Math.PI * 47

function pickMime(): { mime: string; ext: string } {
  const opts = [
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ]
  return opts.find((o) => MediaRecorder.isTypeSupported(o.mime)) ?? opts[3]
}

/** Round "video message" recorder (like Telegram's camera button). */
export function VideoNoteRecorder({ chatId, replyToId, onClose, onSent }: {
  chatId: number
  replyToId: number | null
  onClose: () => void
  onSent: (m: Message) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const recRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const started = useRef(0)
  const sendOnStop = useRef(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setError('Video messages need a camera and HTTPS (or localhost).')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        })
        if (cancelled) return stream.getTracks().forEach((t) => t.stop())
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
        const { mime, ext } = pickMime()
        const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 900_000 })
        rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
        rec.onstop = () => {
          stream.getTracks().forEach((t) => t.stop())
          if (sendOnStop.current) void upload(new Blob(chunks.current, { type: mime.split(';')[0] }), ext)
        }
        recRef.current = rec
        rec.start(250)
        started.current = Date.now()
      } catch {
        setError('Camera access was denied. Allow it in your browser to record video messages.')
      }
    }
    void start()
    return () => {
      cancelled = true
      sendOnStop.current = false
      if (recRef.current?.state === 'recording') recRef.current.stop()
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const t = setInterval(() => {
      if (!started.current || recRef.current?.state !== 'recording') return
      const s = (Date.now() - started.current) / 1000
      setElapsed(s)
      if (s >= MAX_SECONDS) stop(true)
    }, 100)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const upload = async (blob: Blob, ext: string) => {
    setUploading(true)
    try {
      const duration = Math.max(1, Math.round((Date.now() - started.current) / 1000))
      const file = new File([blob], `video_note.${ext}`, { type: blob.type })
      onSent(await messagesApi.sendFile(chatId, file, '', replyToId, undefined, duration, true))
      onClose()
    } catch (e) {
      setError(errorMessage(e, 'Could not send the video message'))
      setUploading(false)
    }
  }

  const stop = (send: boolean) => {
    sendOnStop.current = send
    if (recRef.current?.state === 'recording') recRef.current.stop()
    else if (!send) onClose()
    if (!send) onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-black/60 backdrop-blur-sm" data-testid="video-note-recorder">
      <div className="relative h-72 w-72">
        <video ref={videoRef} autoPlay playsInline muted className="h-full w-full rounded-full bg-black object-cover [transform:scaleX(-1)]" />
        <svg className="pointer-events-none absolute -inset-2 h-[calc(100%+16px)] w-[calc(100%+16px)] -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="47" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="2" />
          <circle cx="50" cy="50" r="47" fill="none" stroke="rgb(var(--brand-500))" strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={RING} strokeDashoffset={RING * (1 - Math.min(1, elapsed / MAX_SECONDS))} />
        </svg>
      </div>
      <p className="font-medium text-white">
        <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
        {uploading ? tr("Sending…") : formatDuration(elapsed)}
      </p>
      {error && <p className="max-w-xs text-center text-sm text-red-300">{error}</p>}
      <div className="flex gap-6">
        <button aria-label={tr("Cancel video message")} onClick={() => stop(false)} disabled={uploading}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25">
          <CloseIcon width={26} height={26} />
        </button>
        <button aria-label={tr("Send video message")} onClick={() => stop(true)} disabled={uploading || !!error || elapsed < 0.5}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-500 text-white hover:bg-brand-600 disabled:opacity-60">
          <SendIcon width={24} height={24} />
        </button>
      </div>
    </div>
  )
}

/** Round video message in the chat: plays muted in a loop; click for sound with a progress ring. */
export function VideoNotePlayer({ url, duration }: { url: string; duration: number | null }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [active, setActive] = useState(false)
  const [progress, setProgress] = useState(0)

  const toggle = () => {
    const v = ref.current
    if (!v) return
    if (!active) {
      v.currentTime = 0
      v.muted = false
      v.loop = false
      void v.play()
      setActive(true)
    } else if (v.paused) void v.play()
    else v.pause()
  }

  return (
    <button onClick={(e) => { e.stopPropagation(); toggle() }} className="relative block h-60 w-60 shrink-0" aria-label={tr("Play video message")} data-testid="video-note">
      <video ref={ref} src={url} autoPlay muted loop playsInline preload="metadata" className="h-full w-full rounded-full bg-black object-cover"
        onTimeUpdate={(e) => active && e.currentTarget.duration && setProgress(e.currentTarget.currentTime / e.currentTarget.duration)}
        onEnded={(e) => {
          setActive(false)
          setProgress(0)
          e.currentTarget.muted = true
          e.currentTarget.loop = true
          void e.currentTarget.play()
        }} />
      {active && (
        <svg className="pointer-events-none absolute -inset-1.5 h-[calc(100%+12px)] w-[calc(100%+12px)] -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="47" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round"
            strokeDasharray={RING} strokeDashoffset={RING * (1 - progress)} />
        </svg>
      )}
      <span className="absolute bottom-3 left-3 rounded-full bg-black/45 px-2 py-0.5 text-xs text-white">
        {duration ? formatDuration(duration) : ''} {!active && '🔇'}
      </span>
    </button>
  )
}
