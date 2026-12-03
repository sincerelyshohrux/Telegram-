/** Synthesised call tones (no audio files needed). */

let ctx: AudioContext | null = null
let timer: ReturnType<typeof setInterval> | undefined

function beep(freqs: number[], ms: number) {
  if (!ctx) return
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.03)
  gain.gain.setValueAtTime(0.12, ctx.currentTime + ms / 1000 - 0.05)
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000)
  gain.connect(ctx.destination)
  for (const f of freqs) {
    const osc = ctx.createOscillator()
    osc.frequency.value = f
    osc.connect(gain)
    osc.start()
    osc.stop(ctx.currentTime + ms / 1000)
  }
}

/** "outgoing" = ring-back tone, "incoming" = ringing melody. */
export function startRingtone(kind: 'incoming' | 'outgoing') {
  stopRingtone()
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new Ctor()
  } catch {
    return
  }
  const play = () => {
    if (kind === 'outgoing') beep([425], 1000)
    else {
      beep([660, 880], 350)
      setTimeout(() => beep([660, 880], 350), 450)
    }
  }
  play()
  timer = setInterval(play, kind === 'outgoing' ? 4000 : 2500)
}

export function stopRingtone() {
  clearInterval(timer)
  timer = undefined
  if (ctx) {
    void ctx.close().catch(() => undefined)
    ctx = null
  }
}
