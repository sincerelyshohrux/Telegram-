import { create } from 'zustand'
import { callsApi } from '../api'
import { wsSend } from '../hooks/useWebSocket'
import type { CallInfo, CallSignal, User } from '../types'
import { startRingtone, stopRingtone } from '../utils/ringtone'
import { useUiStore } from './ui'

/**
 * Voice / video calls.
 *
 * Signalling (start, accept, offer/answer/ICE) goes over the app's WebSocket;
 * media flows peer-to-peer through an RTCPeerConnection.
 */

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended'

interface CallState {
  phase: CallPhase
  call: CallInfo | null
  peer: User | null
  video: boolean
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  muted: boolean
  cameraOff: boolean
  connectedAt: number | null
  endReason: string | null
  /** Bumped whenever a call finishes, so the Calls list can refresh. */
  historyVersion: number

  start: (chatId: number, peer: User, video: boolean) => Promise<void>
  accept: () => Promise<void>
  decline: () => void
  hangup: () => void
  toggleMute: () => void
  toggleCamera: () => void

  // WebSocket events
  onRinging: (call: CallInfo, peer: User) => void
  onIncoming: (call: CallInfo, peer: User) => void
  onAccepted: (call: CallInfo) => Promise<void>
  onSignal: (callId: number, signal: CallSignal) => Promise<void>
  onEnded: (callId: number | undefined, reason: string) => void
  onError: (detail: string) => void
  onSocketLost: () => void
}

const REASON_TEXT: Record<string, string> = {
  busy: 'Line busy',
  declined: 'Call declined',
  no_answer: 'No answer',
  missed: 'Missed call',
  answered_elsewhere: 'Answered on another device',
  unavailable: 'Call is no longer available',
  disconnected: 'Connection lost',
  hangup: 'Call ended',
  failed: 'Call failed',
}

export function callEndText(reason: string | null): string {
  return (reason && REASON_TEXT[reason]) || 'Call ended'
}

// ---- WebRTC plumbing (module-level: one call at a time) ----------------------

let pc: RTCPeerConnection | null = null
let pendingCandidates: RTCIceCandidateInit[] = []
let iceServers: RTCIceServer[] | null = null
let closeTimer: ReturnType<typeof setTimeout> | undefined

async function getIceServers(): Promise<RTCIceServer[]> {
  if (iceServers) return iceServers
  try {
    iceServers = (await callsApi.config()).ice_servers
  } catch {
    iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]
  }
  return iceServers
}

export function mediaSupported(): boolean {
  return !!navigator.mediaDevices?.getUserMedia && typeof RTCPeerConnection !== 'undefined'
}

/** Microphone (+ camera for video calls). Falls back to audio-only if there is no camera. */
async function getMedia(video: boolean): Promise<{ stream: MediaStream; video: boolean }> {
  if (!mediaSupported()) {
    throw new Error('Calls need a secure connection (HTTPS or localhost) and a modern browser.')
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
    })
    return { stream, video }
  } catch (err) {
    if (video) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        return { stream, video: false }
      } catch {
        /* fall through */
      }
    }
    const name = (err as DOMException)?.name
    throw new Error(
      name === 'NotAllowedError'
        ? 'Allow microphone access in your browser to make calls.'
        : 'No microphone found.',
    )
  }
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((t) => t.stop())
}

function toast(title: string, text: string) {
  useUiStore.getState().pushToast(title, text, 6000)
}

export const useCallStore = create<CallState>((set, get) => {
  const sendSignal = (signal: CallSignal) => {
    const call = get().call
    if (call) wsSend('call_signal', { call_id: call.id, signal })
  }

  const createPeer = async (local: MediaStream) => {
    pc?.close()
    pendingCandidates = []
    const conn = new RTCPeerConnection({ iceServers: await getIceServers() })
    pc = conn
    local.getTracks().forEach((t) => conn.addTrack(t, local))
    const remote = new MediaStream()
    set({ remoteStream: remote })
    conn.ontrack = (e) => {
      if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track)
      // new object so React re-renders <video> bindings
      set({ remoteStream: new MediaStream(remote.getTracks()) })
    }
    conn.onicecandidate = (e) => {
      if (e.candidate) sendSignal({ type: 'candidate', candidate: e.candidate.toJSON() })
    }
    conn.onconnectionstatechange = () => {
      if (pc !== conn) return
      if (conn.connectionState === 'connected' && get().phase !== 'active') {
        set({ phase: 'active', connectedAt: Date.now() })
      } else if (conn.connectionState === 'failed') {
        get().hangup()
        set({ endReason: 'failed' })
      }
    }
    return conn
  }

  const flushCandidates = async () => {
    if (!pc?.remoteDescription) return
    const list = pendingCandidates
    pendingCandidates = []
    for (const c of list) {
      try {
        await pc.addIceCandidate(c)
      } catch {
        /* ignore stale candidate */
      }
    }
  }

  /** Tear everything down and show the "ended" screen briefly. */
  const finish = (reason: string, show = true) => {
    stopRingtone()
    pc?.close()
    pc = null
    pendingCandidates = []
    stopStream(get().localStream)
    clearTimeout(closeTimer)
    set((s) => ({
      phase: show ? 'ended' : 'idle',
      endReason: reason,
      localStream: null,
      remoteStream: null,
      historyVersion: s.historyVersion + 1,
      ...(show ? {} : { call: null, peer: null }),
    }))
    if (show) {
      closeTimer = setTimeout(() => {
        if (get().phase === 'ended') set({ phase: 'idle', call: null, peer: null, endReason: null })
      }, 1800)
    }
  }

  return {
    phase: 'idle',
    call: null,
    peer: null,
    video: false,
    localStream: null,
    remoteStream: null,
    muted: false,
    cameraOff: false,
    connectedAt: null,
    endReason: null,
    historyVersion: 0,

    start: async (chatId, peer, video) => {
      const phase = get().phase
      if (phase !== 'idle' && phase !== 'ended') return
      clearTimeout(closeTimer)
      let media
      try {
        media = await getMedia(video)
      } catch (e) {
        toast('Cannot start call', (e as Error).message)
        return
      }
      set({
        phase: 'outgoing',
        call: null,
        peer,
        video: media.video,
        localStream: media.stream,
        remoteStream: null,
        muted: false,
        cameraOff: false,
        connectedAt: null,
        endReason: null,
      })
      startRingtone('outgoing')
      wsSend('call_start', { chat_id: chatId, video: media.video })
    },

    accept: async () => {
      const { call, phase } = get()
      if (!call || phase !== 'incoming') return
      stopRingtone()
      let media
      try {
        media = await getMedia(call.is_video)
      } catch (e) {
        toast('Cannot answer', (e as Error).message)
        get().decline()
        return
      }
      set({ phase: 'connecting', video: media.video, localStream: media.stream })
      await createPeer(media.stream)
      wsSend('call_accept', { call_id: call.id })
    },

    decline: () => {
      const call = get().call
      if (call) wsSend('call_decline', { call_id: call.id })
      finish('declined', false)
    },

    hangup: () => {
      const { call, phase } = get()
      if (phase === 'incoming') return get().decline()
      if (call) wsSend('call_hangup', { call_id: call.id })
      finish('hangup')
    },

    toggleMute: () => {
      const muted = !get().muted
      get().localStream?.getAudioTracks().forEach((t) => (t.enabled = !muted))
      set({ muted })
    },

    toggleCamera: () => {
      const cameraOff = !get().cameraOff
      get().localStream?.getVideoTracks().forEach((t) => (t.enabled = !cameraOff))
      set({ cameraOff })
    },

    onRinging: (call, peer) => {
      if (get().phase === 'outgoing') set({ call, peer })
    },

    onIncoming: (call, peer) => {
      const phase = get().phase
      if (phase !== 'idle' && phase !== 'ended') {
        // Already busy on this device
        wsSend('call_decline', { call_id: call.id })
        return
      }
      clearTimeout(closeTimer)
      set({
        phase: 'incoming',
        call,
        peer,
        video: call.is_video,
        localStream: null,
        remoteStream: null,
        muted: false,
        cameraOff: false,
        connectedAt: null,
        endReason: null,
      })
      startRingtone('incoming')
    },

    onAccepted: async (call) => {
      const { phase, localStream } = get()
      if (phase !== 'outgoing' || !localStream) return
      stopRingtone()
      set({ phase: 'connecting', call })
      const conn = await createPeer(localStream)
      const offer = await conn.createOffer()
      await conn.setLocalDescription(offer)
      sendSignal({ type: 'offer', sdp: offer.sdp ?? '' })
    },

    onSignal: async (callId, signal) => {
      if (get().call?.id !== callId || !pc) return
      const conn = pc
      try {
        if (signal.type === 'offer') {
          await conn.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
          await flushCandidates()
          const answer = await conn.createAnswer()
          await conn.setLocalDescription(answer)
          sendSignal({ type: 'answer', sdp: answer.sdp ?? '' })
        } else if (signal.type === 'answer') {
          await conn.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
          await flushCandidates()
        } else if (signal.type === 'candidate') {
          if (conn.remoteDescription) await conn.addIceCandidate(signal.candidate)
          else pendingCandidates.push(signal.candidate)
        }
      } catch (err) {
        console.error('Call signalling failed', err)
      }
    },

    onEnded: (callId, reason) => {
      const { call, phase } = get()
      if (phase === 'idle') return
      // "busy" can arrive before we know the call id
      if (callId !== undefined && call && call.id !== callId) return
      if (phase === 'incoming' && reason !== 'declined') {
        // the caller gave up / someone answered elsewhere: just close quietly
        finish(reason, false)
        return
      }
      finish(reason)
    },

    onError: (detail) => {
      if (get().phase === 'outgoing' && !get().call) {
        toast('Cannot start call', detail)
        finish('failed', false)
      }
    },

    onSocketLost: () => {
      const phase = get().phase
      if (phase !== 'idle' && phase !== 'ended') finish('disconnected')
    },
  }
})
