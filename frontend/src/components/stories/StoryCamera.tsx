import { useCallback, useEffect, useRef, useState } from 'react'
import { storiesApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useStoriesStore } from '../../store/stories'
import { useUiStore } from '../../store/ui'
import { formatDuration } from '../../utils/format'
import { CloseIcon, FlipIcon, GalleryIcon } from '../Icons'
import { tr } from '../../i18n'

const MAX_VIDEO_SECONDS = 60

interface Draft {
  blob: Blob
  url: string
  kind: 'image' | 'video'
  name: string
  duration: number | null
}

function pickVideoMime(): { mime: string; ext: string } {
  const options = [
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ]
  return options.find((o) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(o.mime)) ?? options[3]
}

function videoDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) ? v.duration : null)
    v.onerror = () => resolve(null)
    v.src = url
  })
}

/** Telegram-style story camera: Photo / Video capture, gallery import, caption, share. */
export default function StoryCamera() {
  const close = () => useStoriesStore.getState().setCamera(false)
  const [mode, setMode] = useState<'photo' | 'video'>('photo')
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [camError, setCamError] = useState('')
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [caption, setCaption] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Camera stream (re-opened when switching front/back camera)
  useEffect(() => {
    if (draft) return
    let cancelled = false
    let current: MediaStream | null = null
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera needs HTTPS or localhost. You can still pick a photo or video from your gallery.')
      return
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1920 } }, audio: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }))
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop())
        current = s
        setStream(s)
        setCamError('')
      })
      .catch(() => !cancelled && setCamError('No camera access. You can still pick a photo or video from your gallery.'))
    return () => {
      cancelled = true
      current?.getTracks().forEach((t) => t.stop())
      setStream(null)
    }
  }, [facing, draft])

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream
  }, [stream])

  useEffect(() => () => {
    if (draft) URL.revokeObjectURL(draft.url)
  }, [draft])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !recording && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [recording])

  const takePhoto = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = v.videoWidth
    canvas.height = v.videoHeight
    const ctx = canvas.getContext('2d')!
    if (facing === 'user') {
      // keep the mirrored look of the preview
      ctx.translate(canvas.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(v, 0, 0)
    canvas.toBlob((blob) => {
      if (blob) setDraft({ blob, url: URL.createObjectURL(blob), kind: 'image', name: 'story.jpg', duration: null })
    }, 'image/jpeg', 0.9)
  }

  const stopRecording = useCallback(() => recorderRef.current?.state === 'recording' && recorderRef.current.stop(), [])

  const startRecording = () => {
    if (!stream || typeof MediaRecorder === 'undefined') return
    const { mime, ext } = pickVideoMime()
    const rec = new MediaRecorder(stream, { mimeType: mime })
    const chunks: Blob[] = []
    const started = Date.now()
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    rec.onstop = () => {
      setRecording(false)
      const blob = new Blob(chunks, { type: mime.split(';')[0] })
      if (blob.size) {
        setDraft({ blob, url: URL.createObjectURL(blob), kind: 'video', name: `story.${ext}`, duration: (Date.now() - started) / 1000 })
      }
    }
    recorderRef.current = rec
    rec.start(250)
    setRecording(true)
    setElapsed(0)
  }

  useEffect(() => {
    if (!recording) return
    const started = Date.now()
    const t = setInterval(() => {
      const s = (Date.now() - started) / 1000
      setElapsed(s)
      if (s >= MAX_VIDEO_SECONDS) stopRecording()
    }, 200)
    return () => clearInterval(t)
  }, [recording, stopRecording])

  const importFile = async (file: File | undefined) => {
    if (!file) return
    const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : null
    if (!kind) {
      setError('Choose a photo or a video')
      return
    }
    const url = URL.createObjectURL(file)
    const duration = kind === 'video' ? await videoDuration(url) : null
    setDraft({ blob: file, url, kind, name: file.name, duration })
  }

  const share = async () => {
    if (!draft) return
    setError('')
    setProgress(0)
    try {
      await storiesApi.create(draft.blob, draft.name, caption.trim(), draft.duration, setProgress)
      await useStoriesStore.getState().fetch()
      useUiStore.getState().pushToast('Story posted', 'Your contacts can see it for 24 hours.', 4000)
      close()
    } catch (e) {
      setError(errorMessage(e, 'Could not post the story'))
      setProgress(null)
    }
  }

  return (
    <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm" data-testid="story-camera"
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); void importFile(e.dataTransfer.files[0]) }}>
      <div className="flex h-full max-h-[860px] w-full max-w-[440px] flex-col overflow-hidden rounded-3xl bg-night-900 text-white shadow-2xl">
        <div className="relative m-3 flex-1 overflow-hidden rounded-2xl bg-black">
          {draft ? (
            draft.kind === 'image' ? (
              <img src={draft.url} alt="" className="h-full w-full object-contain" />
            ) : (
              <video src={draft.url} autoPlay loop playsInline controls className="h-full w-full object-contain" />
            )
          ) : stream ? (
            <video ref={videoRef} autoPlay playsInline muted
              className={`h-full w-full object-cover ${facing === 'user' ? '[transform:scaleX(-1)]' : ''}`} />
          ) : (
            <div className="flex h-full items-center justify-center px-8 text-center text-sm text-white/70">
              {camError || tr("Opening camera…")}
            </div>
          )}

          <div className="absolute right-3 top-3 flex gap-2">
            {!draft && stream && (
              <button aria-label={tr("Switch camera")} onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 hover:bg-black/60">
                <FlipIcon width={20} height={20} />
              </button>
            )}
            <button aria-label={tr("Close")} onClick={() => (draft ? setDraft(null) : close())}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 hover:bg-black/60">
              <CloseIcon width={22} height={22} />
            </button>
          </div>

          {recording && (
            <span className="absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-red-500 px-3 py-1 text-sm font-medium">
              ● {formatDuration(elapsed)}
            </span>
          )}

          {!draft && stream && (
            <button
              aria-label={mode === 'photo' ? tr("Take photo") : recording ? tr("Stop recording") : tr("Start recording")}
              onClick={() => (mode === 'photo' ? takePhoto() : recording ? stopRecording() : startRecording())}
              className="absolute bottom-5 left-1/2 flex h-[74px] w-[74px] -translate-x-1/2 items-center justify-center rounded-full border-4 border-white"
            >
              <span className={`block transition-all ${
                mode === 'photo' ? 'h-[58px] w-[58px] rounded-full bg-white'
                  : recording ? 'h-7 w-7 rounded-md bg-red-500' : 'h-[58px] w-[58px] rounded-full bg-red-500'}`} />
            </button>
          )}
          {dragging && (
            <div className="absolute inset-0 flex items-center justify-center bg-brand-500/40 text-lg font-semibold">{tr("Drop to import")}</div>
          )}
        </div>

        {draft ? (
          <div className="space-y-3 px-4 pb-4">
            <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={1024} placeholder={tr("Add a caption…")}
              className="w-full rounded-full bg-white/10 px-4 py-2.5 outline-none placeholder:text-white/50 focus:ring-2 focus:ring-brand-500" />
            {error && <p className="text-sm text-red-400">{error}</p>}
            <div className="flex gap-2">
              <button className="flex-1 rounded-full bg-white/10 py-2.5 font-medium hover:bg-white/15" onClick={() => setDraft(null)}
                disabled={progress !== null}>
                {tr("Retake")}
              </button>
              <button className="flex-[2] rounded-full bg-brand-500 py-2.5 font-semibold hover:bg-brand-600 disabled:opacity-70"
                onClick={() => void share()} disabled={progress !== null}>
                {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : tr("Share Story")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between px-4 pb-2">
            <button aria-label={tr("Choose from gallery")} onClick={() => fileRef.current?.click()}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/15">
              <GalleryIcon width={22} height={22} />
            </button>
            <div className="flex rounded-full bg-white/10 p-1 text-[15px]">
              {(['video', 'photo'] as const).map((m) => (
                <button key={m} disabled={recording} onClick={() => setMode(m)}
                  className={`rounded-full px-5 py-1.5 capitalize transition ${mode === m ? 'bg-white/20 font-semibold' : 'text-white/80'}`}>
                  {m}
                </button>
              ))}
            </div>
            <span className="w-11" />
          </div>
        )}
        {!draft && <p className="pb-3 text-center text-xs text-white/60">{error || tr("Drop media to import")}</p>}
        <input ref={fileRef} type="file" accept="image/*,video/*" hidden
          onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = '' }} />
      </div>
    </div>
  )
}
