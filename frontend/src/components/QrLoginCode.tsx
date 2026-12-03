import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { authApi } from '../api'
import { errorMessage } from '../api/client'
import type { TokenResponse } from '../types'
import Logo from './Logo'
import Spinner from './Spinner'

const POLL_MS = 2000

/** QR code that a logged-in phone scans to sign this device in. */
export default function QrLoginCode({ onApproved, onPassword }: {
  onApproved: (auth: TokenResponse) => void
  onPassword?: (passwordToken: string, hint: string | null) => void
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const tokenRef = useRef<string | null>(null)

  useEffect(() => {
    let stopped = false
    let pollTimer: ReturnType<typeof setTimeout> | undefined

    const create = async () => {
      try {
        const { token } = await authApi.qrCreate()
        if (stopped) return
        tokenRef.current = token
        const url = `${window.location.origin}/qr-login?token=${encodeURIComponent(token)}`
        setLink(url)
        setDataUrl(
          await QRCode.toDataURL(url, {
            width: 560,
            margin: 1,
            errorCorrectionLevel: 'H', // leaves room for the logo in the middle
            color: { dark: '#000000', light: '#ffffff' },
          }),
        )
        setError('')
      } catch (e) {
        setError(errorMessage(e, 'Could not create a QR code'))
      }
    }

    const poll = async () => {
      if (stopped) return
      const token = tokenRef.current
      if (token) {
        try {
          const res = await authApi.qrPoll(token)
          if (stopped) return
          if (res.status === 'approved' && res.auth) {
            onApproved(res.auth)
            return
          }
          if (res.status === 'password_required' && res.password_token) {
            onPassword?.(res.password_token, res.password_hint ?? null)
            return
          }
          if (res.status === 'expired') await create()
        } catch {
          /* network hiccup: try again on the next tick */
        }
      }
      pollTimer = setTimeout(poll, POLL_MS)
    }

    void create().then(() => {
      pollTimer = setTimeout(poll, POLL_MS)
    })
    return () => {
      stopped = true
      clearTimeout(pollTimer)
    }
  }, [onApproved, onPassword])

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[280px] w-[280px] items-center justify-center rounded-3xl bg-white p-3 shadow-sm ring-1 ring-black/5">
        {dataUrl ? (
          <>
            <img src={dataUrl} alt="QR code to log in" className="h-full w-full" />
            <span className="absolute flex h-16 w-16 items-center justify-center rounded-full bg-white">
              <Logo size={56} />
            </span>
          </>
        ) : error ? (
          <p className="px-4 text-center text-sm text-red-500">{error}</p>
        ) : (
          <Spinner className="h-8 w-8 text-brand-500" />
        )}
      </div>
      {link && import.meta.env.DEV && (
        <a href={link} target="_blank" rel="noreferrer" className="mt-2 max-w-[280px] truncate text-xs text-slate-400 hover:underline">
          {link}
        </a>
      )}
    </div>
  )
}
