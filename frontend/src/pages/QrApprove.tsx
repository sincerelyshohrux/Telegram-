import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { authApi } from '../api'
import { errorMessage } from '../api/client'
import { LaptopIcon } from '../components/Icons'
import Logo from '../components/Logo'
import Spinner from '../components/Spinner'
import { tr } from '../i18n'

/** Opened on the phone after scanning the QR code shown by a new device. */
export default function QrApprove() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const navigate = useNavigate()
  const [info, setInfo] = useState<{ device: string; ip: string } | null>(null)
  const [error, setError] = useState('')
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask')

  useEffect(() => {
    if (!token) {
      setError('This link is incomplete. Scan the QR code again.')
      return
    }
    authApi
      .qrInfo(token)
      .then(setInfo)
      .catch((e) => setError(errorMessage(e, 'This QR code is not valid')))
  }, [token])

  const approve = async () => {
    setState('busy')
    try {
      await authApi.qrApprove(token)
      setState('done')
    } catch (e) {
      setError(errorMessage(e, 'Could not confirm the login'))
      setState('ask')
    }
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-white px-6 py-12 dark:bg-night-800">
      <div className="w-full max-w-sm text-center">
        <Logo size={96} />
        {state === 'done' ? (
          <>
            <h1 className="mt-6 text-2xl font-semibold">{tr("Login confirmed")}</h1>
            <p className="mt-2 text-slate-500 dark:text-slate-400">{tr("The other device is now logged in to your account.")}</p>
            <button className="btn-primary mt-8 w-full" onClick={() => navigate('/')}>{tr("Back to chats")}</button>
          </>
        ) : error ? (
          <>
            <h1 className="mt-6 text-2xl font-semibold">{tr("Can't log in")}</h1>
            <p className="mt-2 text-red-500">{error}</p>
            <button className="btn-primary mt-8 w-full" onClick={() => navigate('/')}>{tr("Back to chats")}</button>
          </>
        ) : !info ? (
          <div className="mt-10 flex justify-center"><Spinner className="h-7 w-7 text-brand-500" /></div>
        ) : (
          <>
            <h1 className="mt-6 text-2xl font-semibold">{tr("Log in on a new device?")}</h1>
            <div className="mt-6 flex items-center gap-3 rounded-2xl bg-slate-100 p-4 text-left dark:bg-night-700">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-white"><LaptopIcon width={22} height={22} /></span>
              <div>
                <p className="font-medium">{info.device}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">{tr("IP")} {info.ip || 'unknown'}</p>
              </div>
            </div>
            <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
              {tr("Only confirm if you are logging in yourself. The device will get full access to your chats.")}
            </p>
            <button className="btn-primary mt-8 h-12 w-full" onClick={approve} disabled={state === 'busy'}>
              {state === 'busy' ? <Spinner className="h-5 w-5" /> : tr("Confirm login")}
            </button>
            <button className="btn-ghost mt-2 w-full" onClick={() => navigate('/')}>{tr("Cancel")}</button>
          </>
        )}
      </div>
    </div>
  )
}
