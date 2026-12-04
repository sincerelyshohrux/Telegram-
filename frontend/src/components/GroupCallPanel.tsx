import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '../store/auth'
import { useChatsStore } from '../store/chats'
import { useGroupCallStore, type GcParticipant } from '../store/groupCall'
import Avatar from './Avatar'
import { MicIcon, MicOffIcon, PhoneOffIcon, VideoIcon, VideoOffIcon } from './Icons'
import { tr } from '../i18n'

function useSpeaking(stream: MediaStream | null, enabled: boolean): boolean {
  const [speaking, setSpeaking] = useState(false)
  useEffect(() => {
    if (!stream || !enabled || !stream.getAudioTracks().length) return
    let ctx: AudioContext | null = null
    let raf = 0
    try {
      ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        analyser.getByteFrequencyData(data)
        const avg = data.reduce((a, b) => a + b, 0) / data.length
        setSpeaking(avg > 18)
        raf = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      /* no audio analysis available */
    }
    return () => {
      cancelAnimationFrame(raf)
      void ctx?.close()
      setSpeaking(false)
    }
  }, [stream, enabled])
  return speaking
}

function Tile({ p, self }: { p: GcParticipant; self?: boolean }) {
  const ref = useCallback((el: HTMLVideoElement | null) => {
    if (el && el.srcObject !== p.stream) el.srcObject = p.stream
  }, [p.stream])
  const audioRef = useCallback((el: HTMLAudioElement | null) => {
    if (el && el.srcObject !== p.stream) el.srcObject = p.stream
  }, [p.stream])
  const speaking = useSpeaking(p.stream, !p.muted)
  const showVideo = p.video && !!p.stream?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live')
  return (
    <div className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-night-700 ring-2 transition ${speaking ? 'ring-emerald-400' : 'ring-transparent'}`}
      data-testid="gc-tile">
      {showVideo ? (
        <video ref={ref} autoPlay playsInline muted={self} className={`h-full w-full object-cover ${self ? '[transform:scaleX(-1)]' : ''}`} />
      ) : (
        <Avatar id={p.user.id} name={p.user.display_name} url={p.user.avatar_url} size={64} />
      )}
      {!self && !showVideo && <audio ref={audioRef} autoPlay />}
      <span className="absolute bottom-1.5 left-2 flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-xs text-white">
        {p.muted && <MicOffIcon width={12} height={12} />} {self ? tr("You") : p.user.display_name}
      </span>
    </div>
  )
}

/** Floating group call window (voice chat / video chat in groups and channels). */
export default function GroupCallPanel() {
  const s = useGroupCallStore()
  const me = useAuthStore((st) => st.user)
  const chat = useChatsStore((st) => st.chats.find((c) => c.id === s.chatId))
  const [minimized, setMinimized] = useState(false)
  if (!s.chatId || !me) return null

  const self: GcParticipant = { user: me, muted: s.muted, video: s.video, stream: s.localStream }
  const others = Object.values(s.participants)
  const count = others.length + 1

  if (minimized) {
    return (
      <button onClick={() => setMinimized(false)} data-testid="gc-mini"
        className="fixed bottom-24 right-4 z-[58] flex items-center gap-2 rounded-full bg-emerald-500 px-4 py-2 font-medium text-white shadow-xl">
        🎙 {chat?.title ?? tr("Group call")} · {count}
      </button>
    )
  }

  return (
    <div className="fixed bottom-4 right-4 z-[58] flex max-h-[80vh] w-[min(560px,calc(100vw-2rem))] flex-col rounded-2xl bg-night-900 text-white shadow-2xl"
      data-testid="group-call">
      <div className="flex items-center justify-between px-4 pt-3">
        <div>
          <p className="font-semibold">{chat?.title ?? tr("Group call")}</p>
          <p className="text-xs text-white/60">{s.joining ? tr("Connecting…") : `${count} ${count === 1 ? 'participant' : 'participants'}`}</p>
        </div>
        <button className="rounded-full px-3 py-1 text-sm text-white/70 hover:bg-white/10" onClick={() => setMinimized(true)}>{tr("Minimize")}</button>
      </div>
      <div className={`grid gap-2 overflow-y-auto p-3 ${count <= 1 ? 'grid-cols-1' : count <= 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
        <Tile p={self} self />
        {others.map((p) => <Tile key={p.user.id} p={p} />)}
      </div>
      <div className="flex justify-center gap-4 pb-4">
        <button aria-label={s.muted ? tr("Unmute") : tr("Mute")} onClick={s.toggleMute}
          className={`flex h-12 w-12 items-center justify-center rounded-full ${s.muted ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'}`}>
          {s.muted ? <MicOffIcon width={22} height={22} /> : <MicIcon width={22} height={22} />}
        </button>
        <button aria-label={s.video ? tr("Stop video") : tr("Start video")} onClick={() => void s.toggleVideo()}
          className={`flex h-12 w-12 items-center justify-center rounded-full ${s.video ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'}`}>
          {s.video ? <VideoIcon width={22} height={22} /> : <VideoOffIcon width={22} height={22} />}
        </button>
        <button aria-label={tr("Leave call")} onClick={s.leave} className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500 hover:bg-red-600">
          <PhoneOffIcon width={22} height={22} />
        </button>
      </div>
    </div>
  )
}
