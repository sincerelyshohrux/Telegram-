import { create } from 'zustand'
import { callsApi } from '../api'
import { wsSend } from '../hooks/useWebSocket'
import type { User } from '../types'
import { useUiStore } from './ui'

/**
 * Group voice/video chats: one RTCPeerConnection per other participant (mesh).
 * The participant who joins later sends the offers.
 */

export interface GcParticipant {
  user: User
  muted: boolean
  video: boolean
  stream: MediaStream | null
}

export interface GcState {
  chat_id: number
  active: boolean
  participants: { user: User; muted: boolean; video: boolean }[]
}

type Signal = { type: 'offer' | 'answer'; sdp: string } | { type: 'candidate'; candidate: RTCIceCandidateInit }

interface GroupCallStore {
  chatId: number | null
  joining: boolean
  participants: Record<number, GcParticipant>
  localStream: MediaStream | null
  muted: boolean
  video: boolean
  /** Running calls per chat (for the "Join" bar), from gc_state events */
  rooms: Record<number, GcState>

  join: (chatId: number, video: boolean) => Promise<void>
  leave: () => void
  toggleMute: () => void
  toggleVideo: () => Promise<void>
  loadState: (chatId: number) => Promise<void>

  onState: (s: GcState) => void
  onJoined: (chatId: number, participants: { user: User; muted: boolean; video: boolean }[]) => Promise<void>
  onPeerJoined: (chatId: number, p: { user: User; muted: boolean; video: boolean }) => void
  onPeerLeft: (chatId: number, userId: number) => void
  onPeerUpdated: (chatId: number, userId: number, muted: boolean, video: boolean) => void
  onSignal: (chatId: number, from: number, signal: Signal) => Promise<void>
  onError: (detail: string) => void
  onEnded: (chatId: number) => void
}

const pcs = new Map<number, RTCPeerConnection>()
const pending = new Map<number, RTCIceCandidateInit[]>()
let iceServers: RTCIceServer[] | null = null

async function ice(): Promise<RTCIceServer[]> {
  if (!iceServers) iceServers = await callsApi.config().then((c) => c.ice_servers).catch(() => [{ urls: 'stun:stun.l.google.com:19302' }])
  return iceServers
}

function closeAll() {
  pcs.forEach((pc) => pc.close())
  pcs.clear()
  pending.clear()
}

export const useGroupCallStore = create<GroupCallStore>((set, get) => {
  const send = (to: number, signal: Signal) => {
    const chatId = get().chatId
    if (chatId) wsSend('gc_signal', { chat_id: chatId, to_user_id: to, signal })
  }

  const setStream = (userId: number, stream: MediaStream) =>
    set((s) => (s.participants[userId] ? { participants: { ...s.participants, [userId]: { ...s.participants[userId], stream } } } : {}))

  // Signals can arrive while a connection is still being created: share one promise per peer
  const creating = new Map<number, Promise<RTCPeerConnection>>()
  const peer = (userId: number): Promise<RTCPeerConnection> => {
    const existing = pcs.get(userId)
    if (existing) return Promise.resolve(existing)
    let p = creating.get(userId)
    if (!p) {
      p = createPeer(userId).finally(() => creating.delete(userId))
      creating.set(userId, p)
    }
    return p
  }

  const createPeer = async (userId: number): Promise<RTCPeerConnection> => {
    const pc = new RTCPeerConnection({ iceServers: await ice() })
    pcs.set(userId, pc)
    const local = get().localStream
    local?.getTracks().forEach((t) => pc.addTrack(t, local))
    const remote = new MediaStream()
    pc.ontrack = (e) => {
      if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track)
      setStream(userId, new MediaStream(remote.getTracks()))
    }
    pc.onicecandidate = (e) => e.candidate && send(userId, { type: 'candidate', candidate: e.candidate.toJSON() })
    return pc
  }

  const flush = async (userId: number) => {
    const pc = pcs.get(userId)
    if (!pc?.remoteDescription) return
    for (const c of pending.get(userId) ?? []) await pc.addIceCandidate(c).catch(() => undefined)
    pending.delete(userId)
  }

  const cleanup = () => {
    closeAll()
    get().localStream?.getTracks().forEach((t) => t.stop())
    set({ chatId: null, joining: false, participants: {}, localStream: null, muted: false, video: false })
  }

  return {
    chatId: null,
    joining: false,
    participants: {},
    localStream: null,
    muted: false,
    video: false,
    rooms: {},

    join: async (chatId, video) => {
      if (get().chatId) {
        if (get().chatId === chatId) return
        get().leave()
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        useUiStore.getState().pushToast('Cannot join', 'Calls need HTTPS (or localhost) and a modern browser.', 5000)
        return
      }
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video })
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          video = false
        } catch {
          useUiStore.getState().pushToast('Cannot join', 'Allow microphone access to join the call.', 5000)
          return
        }
      }
      set({ chatId, joining: true, localStream: stream, video, muted: false, participants: {} })
      wsSend('gc_join', { chat_id: chatId, video })
    },

    leave: () => {
      const chatId = get().chatId
      if (chatId) wsSend('gc_leave', { chat_id: chatId })
      cleanup()
    },

    toggleMute: () => {
      const muted = !get().muted
      get().localStream?.getAudioTracks().forEach((t) => (t.enabled = !muted))
      set({ muted })
      wsSend('gc_update', { chat_id: get().chatId, muted })
    },

    toggleVideo: async () => {
      const { localStream, video } = get()
      if (!localStream) return
      if (video) {
        localStream.getVideoTracks().forEach((t) => (t.enabled = false))
        set({ video: false })
      } else {
        let track = localStream.getVideoTracks()[0]
        if (track) track.enabled = true
        else {
          // Audio-only so far: add a camera track and renegotiate with everyone
          try {
            const cam = await navigator.mediaDevices.getUserMedia({ video: true })
            track = cam.getVideoTracks()[0]
            localStream.addTrack(track)
            for (const [uid, pc] of pcs) {
              pc.addTrack(track, localStream)
              const offer = await pc.createOffer()
              await pc.setLocalDescription(offer)
              send(uid, { type: 'offer', sdp: offer.sdp ?? '' })
            }
          } catch {
            useUiStore.getState().pushToast('Camera', 'Could not turn on the camera.', 4000)
            return
          }
        }
        set({ video: true, localStream: new MediaStream(localStream.getTracks()) })
      }
      wsSend('gc_update', { chat_id: get().chatId, video: get().video })
    },

    loadState: async (chatId) => {
      try {
        const s = await callsApi.groupState(chatId)
        set((st) => ({ rooms: { ...st.rooms, [chatId]: s } }))
      } catch {
        /* ignore */
      }
    },

    onState: (s) => set((st) => ({ rooms: { ...st.rooms, [s.chat_id]: s } })),

    onJoined: async (chatId, participants) => {
      if (get().chatId !== chatId) return
      const map: Record<number, GcParticipant> = {}
      for (const p of participants) map[p.user.id] = { ...p, stream: null }
      set({ joining: false, participants: map })
      for (const p of participants) {
        const pc = await peer(p.user.id)
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        send(p.user.id, { type: 'offer', sdp: offer.sdp ?? '' })
      }
    },

    onPeerJoined: (chatId, p) => {
      if (get().chatId !== chatId) return
      set((s) => ({ participants: { ...s.participants, [p.user.id]: { ...p, stream: null } } }))
    },

    onPeerLeft: (chatId, userId) => {
      if (get().chatId !== chatId) return
      pcs.get(userId)?.close()
      pcs.delete(userId)
      set((s) => {
        const next = { ...s.participants }
        delete next[userId]
        return { participants: next }
      })
    },

    onPeerUpdated: (chatId, userId, muted, video) => {
      if (get().chatId !== chatId) return
      set((s) => (s.participants[userId] ? { participants: { ...s.participants, [userId]: { ...s.participants[userId], muted, video } } } : {}))
    },

    onSignal: async (chatId, from, signal) => {
      if (get().chatId !== chatId) return
      try {
        const pc = await peer(from)
        if (signal.type === 'offer') {
          await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
          await flush(from)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          send(from, { type: 'answer', sdp: answer.sdp ?? '' })
        } else if (signal.type === 'answer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
          await flush(from)
        } else if (signal.type === 'candidate') {
          if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate).catch(() => undefined)
          else pending.set(from, [...(pending.get(from) ?? []), signal.candidate])
        }
      } catch (e) {
        console.error('Group call signalling failed', e)
      }
    },

    onError: (detail) => {
      useUiStore.getState().pushToast('Group call', detail, 5000)
      if (get().joining) cleanup()
    },

    onEnded: (chatId) => {
      if (get().chatId === chatId) cleanup()
    },
  }
})

/** WebSocket dropped: the server already removed us from the room. */
export function groupCallSocketLost() {
  const s = useGroupCallStore.getState()
  if (s.chatId) {
    closeAll()
    s.localStream?.getTracks().forEach((t) => t.stop())
    useGroupCallStore.setState({ chatId: null, joining: false, participants: {}, localStream: null })
  }
}
