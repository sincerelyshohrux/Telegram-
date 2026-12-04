import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Modal from './Modal'
import { tr } from '../i18n'

interface DetectedCode {
  rawValue: string
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedCode[]>
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike

function tokenFrom(text: string): string | null {
  try {
    const url = new URL(text.trim(), window.location.origin)
    if (url.pathname.endsWith('/qr-login')) return url.searchParams.get('token')
  } catch {
    /* not a URL */
  }
  return null
}

/** "Link Desktop Device": scan the QR shown on a computer with this device's camera. */
export default function QrScannerModal({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const navigate = useNavigate()
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector
  const [error, setError] = useState(Detector ? '' : 'unsupported')
  const [pasted, setPasted] = useState('')
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!Detector) return
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const detector = new Detector({ formats: ['qr_code'] })

    const scan = async () => {
      if (stopped || !videoRef.current) return
      try {
        const codes = await detector.detect(videoRef.current)
        for (const c of codes) {
          const token = tokenFrom(c.rawValue)
          if (token) {
            onCloseRef.current()
            navigate(`/qr-login?token=${encodeURIComponent(token)}`)
            return
          }
        }
      } catch {
        /* frame not ready yet */
      }
      timer = setTimeout(scan, 300)
    }

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        stream = s
        if (stopped) return s.getTracks().forEach((t) => t.stop())
        if (videoRef.current) {
          videoRef.current.srcObject = s
          void videoRef.current.play()
        }
        void scan()
      })
      .catch(() => setError('camera'))

    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [Detector, navigate])

  const usePasted = () => {
    const token = tokenFrom(pasted)
    if (!token) return setError('link')
    onClose()
    navigate(`/qr-login?token=${encodeURIComponent(token)}`)
  }

  return (
    <Modal title={tr("Link Desktop Device")} onClose={onClose}>
      <div className="p-5">
        {!error ? (
          <div className="overflow-hidden rounded-2xl bg-black">
            <video ref={videoRef} muted playsInline className="aspect-square w-full object-cover" />
          </div>
        ) : (
          <div className="rounded-2xl bg-slate-100 p-4 text-sm dark:bg-night-700">
            {error === 'unsupported' && 'This browser cannot scan QR codes itself. '}
            {error === 'camera' && 'Camera access was blocked. '}
            {error === 'link' && "That doesn't look like a Chatgram login link. "}
            {tr("Open your phone's")} <b>{tr("camera app")}</b> {tr("and point it at the QR code — it opens the confirmation page directly. Or paste the link below.")}
          </div>
        )}
        <p className="mt-4 text-center text-sm text-slate-500 dark:text-slate-400">
          {tr("Open Chatgram on your computer and scan the QR code shown on the login screen.")}
        </p>
        <div className="mt-4 flex gap-2">
          <input className="input" placeholder={tr("…/qr-login?token=…")} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <button className="btn-primary" onClick={usePasted} disabled={!pasted.trim()}>{tr("Open")}</button>
        </div>
      </div>
    </Modal>
  )
}
