import { useCallback, useEffect, useRef, useState } from 'react'
import { callEndText, useCallStore } from '../store/call'
import { formatDuration } from '../utils/format'
import Avatar from './Avatar'
import { MicIcon, MicOffIcon, PhoneIcon, PhoneOffIcon, VideoIcon, VideoOffIcon } from './Icons'
import { tr } from '../i18n'

/** Callback ref that (re)binds a MediaStream whenever the <video> mounts or the stream changes. */
function useStreamRef(stream: MediaStream | null) {
  return useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && el.srcObject !== stream) el.srcObject = stream
    },
    [stream],
  )
}

function RoundButton({ label, onClick, tone = 'glass', children }: {
  label: string
  onClick: () => void
  tone?: 'glass' | 'red' | 'green' | 'white'
  children: React.ReactNode
}) {
  const tones = {
    glass: 'bg-white/15 text-white hover:bg-white/25',
    white: 'bg-white text-slate-900',
    red: 'bg-red-500 text-white hover:bg-red-600',
    green: 'bg-green-500 text-white hover:bg-green-600',
  }
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button aria-label={label} onClick={onClick}
        className={`flex h-14 w-14 items-center justify-center rounded-full transition ${tones[tone]}`}>
        {children}
      </button>
      <span className="text-xs text-white/80">{tr(label)}</span>
    </div>
  )
}

/** Full-screen call UI: incoming / ringing / connecting / active / ended. */
export default function CallOverlay() {
  const s = useCallStore()
  const remoteRef = useStreamRef(s.remoteStream)
  const localRef = useStreamRef(s.localStream)
  const audioRef = useRef<HTMLAudioElement>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (audioRef.current && audioRef.current.srcObject !== s.remoteStream) audioRef.current.srcObject = s.remoteStream
  }, [s.remoteStream])

  useEffect(() => {
    if (s.phase !== 'active') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [s.phase])

  if (s.phase === 'idle' || !s.peer) return null

  const remoteHasVideo = !!s.remoteStream?.getVideoTracks().some((t) => t.readyState === 'live')
  const showRemoteVideo = s.video && s.phase === 'active' && remoteHasVideo
  const showLocalVideo = s.video && !!s.localStream && !s.cameraOff && s.phase !== 'ended'

  let status: string
  switch (s.phase) {
    case 'incoming':
      status = s.video ? 'Incoming video call…' : 'Incoming call…'
      break
    case 'outgoing':
      status = s.call ? 'Ringing…' : 'Requesting…'
      break
    case 'connecting':
      status = 'Connecting…'
      break
    case 'active':
      status = formatDuration(Math.max(0, Math.floor((now - (s.connectedAt ?? now)) / 1000)))
      break
    default:
      status = callEndText(s.endReason)
  }

  return (
    <div data-testid="call-overlay" data-phase={s.phase}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-between overflow-hidden bg-gradient-to-br from-[#3a6fa8] via-[#4a5fa8] to-[#6a4fa0] text-white">
      <audio ref={audioRef} autoPlay />
      {showRemoteVideo && (
        <video ref={remoteRef} autoPlay playsInline className="absolute inset-0 h-full w-full bg-black object-cover" />
      )}
      {showLocalVideo && (
        <video ref={localRef} autoPlay playsInline muted
          className={`absolute z-10 rounded-2xl bg-black object-cover shadow-2xl transition-all ${
            showRemoteVideo ? 'right-4 top-4 h-40 w-28 sm:h-48 sm:w-64' : 'inset-0 h-full w-full rounded-none opacity-60'
          } [transform:scaleX(-1)]`} />
      )}

      <div className="relative z-20 mt-16 flex flex-col items-center px-6 text-center">
        {!showRemoteVideo && (
          <div className={s.phase === 'incoming' || s.phase === 'outgoing' ? 'animate-pulse' : ''}>
            <Avatar id={s.peer.id} name={s.peer.display_name} url={s.peer.avatar_url} size={128} />
          </div>
        )}
        <h2 className={`mt-5 text-2xl font-semibold ${showRemoteVideo ? 'drop-shadow' : ''}`}>{s.peer.display_name}</h2>
        <p data-testid="call-status" className="mt-1 text-white/80 drop-shadow">{status}</p>
      </div>

      <div className="relative z-20 mb-12 flex items-end gap-6">
        {s.phase === 'incoming' ? (
          <>
            <RoundButton label={tr("Decline")} tone="red" onClick={s.decline}>
              <PhoneOffIcon width={26} height={26} />
            </RoundButton>
            <RoundButton label={tr("Accept")} tone="green" onClick={() => void s.accept()}>
              {s.video ? <VideoIcon width={26} height={26} /> : <PhoneIcon width={26} height={26} />}
            </RoundButton>
          </>
        ) : s.phase === 'ended' ? (
          <RoundButton label={tr("Close")} onClick={() => useCallStore.setState({ phase: 'idle', call: null, peer: null })}>
            <PhoneOffIcon width={24} height={24} />
          </RoundButton>
        ) : (
          <>
            {s.video && (
              <RoundButton label={s.cameraOff ? tr("Start video") : tr("Stop video")} tone={s.cameraOff ? 'glass' : 'white'} onClick={s.toggleCamera}>
                {s.cameraOff ? <VideoOffIcon width={24} height={24} /> : <VideoIcon width={24} height={24} />}
              </RoundButton>
            )}
            <RoundButton label={s.muted ? tr("Unmute") : tr("Mute")} tone={s.muted ? 'white' : 'glass'} onClick={s.toggleMute}>
              {s.muted ? <MicOffIcon width={24} height={24} /> : <MicIcon width={24} height={24} />}
            </RoundButton>
            <RoundButton label={tr("End call")} tone="red" onClick={s.hangup}>
              <PhoneOffIcon width={26} height={26} />
            </RoundButton>
          </>
        )}
      </div>
    </div>
  )
}
