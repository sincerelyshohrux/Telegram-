import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDuration } from '../utils/format'
import { PauseIcon, PlayIcon } from './Icons'
import { tr } from '../i18n'

// Only one voice/audio message plays at a time
let current: HTMLAudioElement | null = null

/** Voice message: play button, pseudo-waveform you can click to seek, and time. */
export function VoicePlayer({ url, duration, seed, mine }: { url: string; duration: number | null; seed: number; mine: boolean }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [total, setTotal] = useState(duration || 0)

  // Stable bar heights per message
  const bars = useMemo(() => {
    let x = seed * 9301 + 49297
    return Array.from({ length: 36 }, () => {
      x = (x * 9301 + 49297) % 233280
      return 0.25 + (x / 233280) * 0.75
    })
  }, [seed])

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setProgress(a.duration && isFinite(a.duration) ? a.currentTime / a.duration : 0)
    const onMeta = () => isFinite(a.duration) && setTotal(a.duration)
    const onEnd = () => {
      setPlaying(false)
      setProgress(0)
    }
    const onPause = () => setPlaying(false)
    const onPlay = () => setPlaying(true)
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnd)
    a.addEventListener('pause', onPause)
    a.addEventListener('play', onPlay)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnd)
      a.removeEventListener('pause', onPause)
      a.removeEventListener('play', onPlay)
    }
  }, [])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      if (current && current !== a) current.pause()
      current = a
      void a.play()
    } else {
      a.pause()
    }
  }

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current
    if (!a || !a.duration || !isFinite(a.duration)) return
    const rect = e.currentTarget.getBoundingClientRect()
    a.currentTime = ((e.clientX - rect.left) / rect.width) * a.duration
  }

  const played = mine ? 'bg-emerald-600 dark:bg-sky-300' : 'bg-brand-500'
  const rest = mine ? 'bg-emerald-600/30 dark:bg-sky-300/30' : 'bg-brand-500/30'

  return (
    <div className="flex w-[240px] items-center gap-3 py-1">
      <audio ref={audioRef} src={url} preload="metadata" />
      <button
        onClick={toggle}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white ${mine ? 'bg-emerald-600 dark:bg-sky-500' : 'bg-brand-500'}`}
        aria-label={playing ? tr("Pause voice message") : tr("Play voice message")}
      >
        {playing ? <PauseIcon width={20} height={20} /> : <PlayIcon width={20} height={20} className="ml-0.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex h-7 cursor-pointer items-center gap-[2px]" onClick={seek} role="slider" aria-label={tr("Seek")} aria-valuenow={Math.round(progress * 100)}>
          {bars.map((h, i) => (
            <span key={i} className={`w-[3px] rounded-full ${i / bars.length < progress ? played : rest}`} style={{ height: `${h * 100}%` }} />
          ))}
        </div>
        <span className="text-[12px] text-slate-500 dark:text-slate-400">
          {formatDuration(playing || progress > 0 ? (audioRef.current?.currentTime ?? 0) : total)}
        </span>
      </div>
    </div>
  )
}

export function AudioPlayer({ url, name }: { url: string; name: string | null }) {
  return (
    <div className="w-[260px] max-w-full py-1">
      <p className="mb-1 truncate text-sm font-medium">🎵 {name || tr("Audio")}</p>
      <audio src={url} controls preload="metadata" className="w-full" />
    </div>
  )
}
