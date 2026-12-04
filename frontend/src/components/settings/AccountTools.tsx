import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { accountApi, authApi } from '../../api'
import { errorMessage } from '../../api/client'
import { tr } from '../../i18n'
import { useAuthStore } from '../../store/auth'
import { useUiStore } from '../../store/ui'
import Modal from '../Modal'
import Spinner from '../Spinner'

/** Move the account to a new phone number (a code goes to the new number). */
export function ChangePhoneModal({ onClose }: { onClose: () => void }) {
  const setUser = useAuthStore((s) => s.setUser)
  const [phone, setPhone] = useState('+')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const sendCode = () => run(async () => {
    const r = await accountApi.sendPhoneCode(phone.replace(/[^\d+]/g, ''))
    setHint(r.dev_code ? `${tr('Test mode (no SMS service): your code is')} ${r.dev_code}` : tr('We have sent you a message with the code.'))
    setStep('code')
  })
  const confirm = () => run(async () => {
    setUser(await accountApi.changePhone(phone.replace(/[^\d+]/g, ''), code.trim()))
    useUiStore.getState().pushToast(tr('Phone number changed'), tr('Log in with your new number from now on.'), 4000)
    onClose()
  })
  return (
    <Modal title="Change Number" onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
          <button className="btn-primary" disabled={busy || (step === 'phone' ? phone.replace(/\D/g, '').length < 7 : code.trim().length < 4)}
            onClick={() => void (step === 'phone' ? sendCode() : confirm())}>
            {busy && <Spinner className="h-4 w-4" />} {step === 'phone' ? tr('Next') : tr('Change Number')}
          </button>
        </div>
      }>
      <div className="space-y-3 p-5">
        <p className="text-sm text-slate-500">
          {tr('Your account, chats and media move to the new number. A code will be sent to it to make sure it is yours.')}
        </p>
        <input className="input" inputMode="tel" aria-label={tr('New phone number')} placeholder="+998 90 123 45 67" value={phone}
          disabled={step === 'code'} onChange={(e) => setPhone(e.target.value)} autoFocus />
        {step === 'code' && (
          <>
            <p className="text-sm text-brand-500">{hint}</p>
            <input className="input tracking-widest" inputMode="numeric" aria-label={tr('Code')} placeholder={tr('Code')} value={code}
              onChange={(e) => setCode(e.target.value)} autoFocus />
            <button className="text-sm font-medium text-brand-500 hover:underline" onClick={() => { setStep('phone'); setCode('') }}>
              {tr('Edit phone number')}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

/** Delete the account (asks for the two-step password when one is set). */
export function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const reset = useAuthStore((s) => s.reset)
  const navigate = useNavigate()
  const [hasPassword, setHasPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    authApi.passwordStatus().then((s) => setHasPassword(s.enabled)).catch(() => undefined)
  }, [])
  const del = async () => {
    setBusy(true)
    setError('')
    try {
      await accountApi.deleteAccount(password || null)
      reset()
      navigate('/login')
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Modal title="Delete My Account" onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
          <button className="btn-ghost" onClick={onClose}>{tr('Cancel')}</button>
          <button className="btn-primary bg-red-500 hover:bg-red-600" disabled={busy || confirm !== 'DELETE' || (hasPassword && !password)}
            onClick={() => void del()}>
            {busy && <Spinner className="h-4 w-4" />} {tr('Delete account')}
          </button>
        </div>
      }>
      <div className="space-y-3 p-5 text-[15px]">
        <p>{tr('This deletes your account, contacts and settings for good. Your messages stay in chats, shown as from a deleted account. It cannot be undone.')}</p>
        <p className="text-sm text-slate-500">{tr('Tip: export your data first in Data and Storage.')}</p>
        {hasPassword && (
          <input className="input" type="password" autoComplete="current-password" aria-label={tr('Password')} placeholder={tr('Password')}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        )}
        <label className="block text-sm text-slate-500">
          {tr('Type DELETE to confirm')}
          <input className="input mt-1" aria-label={tr('Type DELETE to confirm')} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
      </div>
    </Modal>
  )
}

/** Download everything as a ZIP (JSON, optionally with media). */
export function ExportSection() {
  const [media, setMedia] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true)
    setError('')
    try {
      await accountApi.exportData(media)
    } catch (e) {
      setError(errorMessage(e, tr('Export failed')))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="card mt-4 space-y-3 p-4" data-testid="export">
      <p className="font-semibold">{tr('Export Chat History')}</p>
      <p className="text-sm text-slate-500">{tr('Your profile, contacts and the messages of all your chats in one ZIP file (JSON).')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={media} onChange={(e) => setMedia(e.target.checked)} />
        {tr('Include photos, videos and files (up to 500 MB)')}
      </label>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <button className="btn-primary" disabled={busy} onClick={() => void run()}>
        {busy && <Spinner className="h-4 w-4" />} {busy ? tr('Preparing…') : tr('Export')}
      </button>
    </div>
  )
}
