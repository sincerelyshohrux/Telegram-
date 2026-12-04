import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { authApi, usersApi } from '../api'
import { errorMessage } from '../api/client'
import { CameraIcon, ChevronDownIcon, EditIcon, MoonIcon, SearchIcon, SunIcon } from '../components/Icons'
import FloatInput from '../components/FloatInput'
import Logo from '../components/Logo'
import QrLoginCode from '../components/QrLoginCode'
import Spinner from '../components/Spinner'
import { useAuthStore } from '../store/auth'
import { useUiStore } from '../store/ui'
import type { SendCodeResponse, TokenResponse } from '../types'
import { COUNTRIES, DEFAULT_COUNTRY, countryFromDigits, formatPhone, type Country } from '../utils/countries'
import { tr } from '../i18n'

type Step = 'qr' | 'phone' | 'code' | 'name' | 'password'

function CountryPicker({ value, onChange }: { value: Country | null; onChange: (c: Country) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const q = query.trim().toLowerCase().replace(/^\+/, '')
  const list = q ? COUNTRIES.filter((c) => c.name.toLowerCase().includes(q) || c.dial.startsWith(q)) : COUNTRIES

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-14 w-full items-center gap-3 rounded-xl border px-4 text-left text-[16px] transition
          ${open ? 'border-2 border-brand-500 px-[15px]' : 'border-slate-300 hover:border-brand-400 dark:border-night-600'}`}
      >
        <span className="absolute -top-2.5 left-3 bg-white px-1 text-xs text-slate-500 dark:bg-night-800">{tr("Country")}</span>
        <span className="text-xl">{value?.flag ?? '🌐'}</span>
        <span className="flex-1 truncate">{value?.name ?? tr("Choose a country")}</span>
        <ChevronDownIcon width={20} height={20} className={`text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-16 z-20 overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-black/5 dark:bg-night-700">
          <div className="relative border-b border-slate-100 p-2 dark:border-night-600">
            <SearchIcon width={16} height={16} className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Search")}
              className="w-full rounded-lg bg-slate-100 py-2 pl-9 pr-3 outline-none dark:bg-night-900"
            />
          </div>
          <div className="scroll-thin max-h-72 overflow-y-auto py-1">
            {list.map((c) => (
              <button
                key={c.iso}
                type="button"
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-night-600"
                onClick={() => {
                  onChange(c)
                  setOpen(false)
                  setQuery('')
                }}
              >
                <span className="text-xl">{c.flag}</span>
                <span className="flex-1">{c.name}</span>
                <span className="text-slate-500">+{c.dial}</span>
              </button>
            ))}
            {list.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">{tr("No country found")}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

export default function Auth() {
  const startSession = useAuthStore((s) => s.startSession)
  const { theme, toggleTheme } = useUiStore()
  // Like Telegram: QR first on computers, phone number first on phones
  const [step, setStep] = useState<Step>(() => (window.innerWidth >= 768 ? 'qr' : 'phone'))
  const onQrApproved = useCallback((auth: TokenResponse) => startSession(auth), [startSession])
  const [pwd, setPwd] = useState<{ token: string; hint: string | null } | null>(null)
  const [password, setPassword] = useState('')
  const onPasswordNeeded = useCallback((token: string, hint: string | null) => {
    setPwd({ token, hint })
    setPassword('')
    setStep('password')
  }, [])
  const submitPassword = async (e: FormEvent) => {
    e.preventDefault()
    if (!pwd || !password || busy) return
    setBusy(true)
    setError('')
    try {
      startSession(await authApi.checkPassword(pwd.token, password))
    } catch (err) {
      setError(errorMessage(err, 'Invalid password'))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }
  const [country, setCountry] = useState<Country | null>(DEFAULT_COUNTRY)
  const [digits, setDigits] = useState(DEFAULT_COUNTRY.dial) // full number without "+"
  const [sent, setSent] = useState<SendCodeResponse | null>(null)
  const [code, setCode] = useState('')
  const [signupToken, setSignupToken] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resendIn, setResendIn] = useState(0)
  const phoneRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)

  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl])

  useEffect(() => {
    if (resendIn <= 0) return
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [resendIn])

  useEffect(() => {
    if (step === 'phone') phoneRef.current?.focus()
    if (step === 'code') codeRef.current?.focus()
  }, [step])

  const nationalDigits = country ? digits.length - country.dial.length : 0
  const phoneReady = !!country && nationalDigits >= 6

  const onPhoneChange = (value: string) => {
    const d = value.replace(/\D/g, '').slice(0, 15)
    setDigits(d)
    setCountry(countryFromDigits(d, country ?? undefined))
    setError('')
  }

  const onCountry = (c: Country) => {
    setCountry(c)
    setDigits(c.dial)
    setTimeout(() => phoneRef.current?.focus(), 0)
  }

  const requestCode = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!phoneReady) {
      setError('Please enter your full phone number')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await authApi.sendCode(`+${digits}`)
      setSent(res)
      setCode('')
      setResendIn(res.resend_in)
      setStep('code')
    } catch (err) {
      setError(errorMessage(err, 'Could not send the code'))
    } finally {
      setBusy(false)
    }
  }

  const submitCode = async (value: string) => {
    if (!sent || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await authApi.signIn(sent.phone, value)
      if (res.status === 'ok' && res.auth) {
        startSession(res.auth)
      } else if (res.status === 'password_required' && res.password_token) {
        onPasswordNeeded(res.password_token, res.password_hint ?? null)
      } else if (res.signup_token) {
        setSignupToken(res.signup_token)
        setStep('name')
      }
    } catch (err) {
      setError(errorMessage(err, 'Invalid code'))
      setCode('')
      codeRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const onCodeChange = (value: string) => {
    const v = value.replace(/\D/g, '').slice(0, sent?.code_length ?? 5)
    setCode(v)
    setError('')
    if (sent && v.length === sent.code_length) void submitCode(v)
  }

  const signUp = async (e: FormEvent) => {
    e.preventDefault()
    if (!firstName.trim()) {
      setError('Please enter your first name')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await authApi.signUp(signupToken, firstName.trim(), lastName.trim())
      startSession(res)
      if (photo) {
        try {
          useAuthStore.getState().setUser(await usersApi.uploadAvatar(photo))
        } catch {
          /* the photo can be set later in settings */
        }
      }
    } catch (err) {
      setError(errorMessage(err, 'Could not create the account'))
      setBusy(false)
    }
  }

  const backToPhone = () => {
    setStep('phone')
    setError('')
    setCode('')
  }

  return (
    <div className="flex min-h-full flex-col items-center bg-white px-6 py-12 dark:bg-night-800 sm:py-20">
      <button className="icon-btn fixed right-4 top-4" onClick={toggleTheme} aria-label={tr("Toggle theme")}>
        {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      </button>

      <div className="w-full max-w-[360px]">
        {step === 'qr' && (
          <div className="flex flex-col items-center">
            <QrLoginCode onApproved={onQrApproved} onPassword={onPasswordNeeded} />
            <h1 className="mt-8 text-center text-[24px] font-semibold">{tr("Log in to Chatgram by QR Code")}</h1>
            <ol className="mt-6 space-y-4 text-[15px]">
              {[
                'Open Chatgram on your phone (log in there first)',
                'Point your phone camera at this screen, or go to Settings > Active Sessions > Link Desktop Device',
                'Confirm the login on your phone',
              ].map((text, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-medium text-white">
                    {i + 1}
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
            <button className="btn-ghost mt-8 uppercase tracking-wide" onClick={() => setStep('phone')}>
              {tr("Log in by phone number")}
            </button>
          </div>
        )}

        {step === 'phone' && (
          <form onSubmit={requestCode} className="flex flex-col items-center" noValidate>
            <Logo size={160} />
            <h1 className="mt-8 text-[32px] font-semibold">{tr("Chatgram")}</h1>
            <p className="mt-2 text-center text-slate-500 dark:text-slate-400">
              {tr("Please confirm your country code")}
              <br />
              {tr("and enter your phone number.")}
            </p>
            <div className="mt-10 w-full space-y-6">
              <CountryPicker value={country} onChange={onCountry} />
              <FloatInput
                ref={phoneRef}
                label={error ? error : tr("Phone Number")}
                error={!!error}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={formatPhone(digits, country)}
                onChange={(e) => onPhoneChange(e.target.value)}
              />
            </div>
            {phoneReady && (
              <button className="btn-primary mt-8 h-14 w-full rounded-xl text-[15px] uppercase tracking-wide" disabled={busy}>
                {busy ? <Spinner className="h-5 w-5" /> : tr("Next")}
              </button>
            )}
            <button type="button" className="btn-ghost mt-4" onClick={() => setStep('qr')}>
              {tr("Log in by QR Code")}
            </button>
          </form>
        )}

        {step === 'code' && sent && (
          <div className="flex flex-col items-center">
            <Logo size={140} />
            <h1 className="mt-8 flex items-center gap-2 text-[28px] font-semibold">
              {formatPhone(sent.phone.slice(1), countryFromDigits(sent.phone.slice(1)))}
              <button onClick={backToPhone} className="icon-btn h-9 w-9" aria-label={tr("Edit phone number")}>
                <EditIcon width={18} height={18} />
              </button>
            </h1>
            <p className="mt-2 text-center text-slate-500 dark:text-slate-400">
              {sent.sent_to_app
                ? tr("We have sent the code to the Chatgram app on your other device.")
                : tr("We have sent you a message with the code.")}
            </p>
            {sent.dev_code && (
              <div className="mt-5 w-full rounded-xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                {tr("Test mode (no SMS service): your code is")}{' '}
                <button className="font-mono text-base font-bold tracking-widest underline" onClick={() => onCodeChange(sent.dev_code!)}>
                  {sent.dev_code}
                </button>
              </div>
            )}
            <div className="mt-8 w-full">
              <FloatInput
                ref={codeRef}
                label={error ? error : tr("Code")}
                error={!!error}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                maxLength={sent.code_length}
                onChange={(e) => onCodeChange(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="mt-6 h-6 text-sm">
              {busy ? (
                <Spinner className="h-5 w-5 text-brand-500" />
              ) : resendIn > 0 ? (
                <span className="text-slate-500">
                  {tr("Send the code again in 0:")}{String(resendIn).padStart(2, '0')}
                </span>
              ) : (
                <button className="font-medium text-brand-500 hover:underline" onClick={() => void requestCode()}>
                  {tr("Send the code again")}
                </button>
              )}
            </div>
          </div>
        )}

        {step === 'password' && (
          <form onSubmit={submitPassword} className="flex flex-col items-center" noValidate data-testid="password-step">
            <div className="flex h-40 w-40 items-center justify-center rounded-full bg-brand-500/10 text-7xl">🔐</div>
            <h1 className="mt-8 text-[32px] font-semibold">{tr("Enter Password")}</h1>
            <p className="mt-2 text-center text-slate-500 dark:text-slate-400">
              {tr("Your account is protected with")}
              <br />{tr("an additional password.")}
            </p>
            <div className="mt-10 w-full">
              <FloatInput label={tr("Password")} type="password" value={password} autoFocus autoComplete="current-password"
                onChange={(e) => { setPassword(e.target.value); setError('') }} />
              {pwd?.hint && <p className="mt-2 px-1 text-sm text-slate-500">{tr("Hint:")} {pwd.hint}</p>}
            </div>
            {error && <p className="mt-4 text-sm text-red-500">{error}</p>}
            <button className="btn-primary mt-8 h-14 w-full rounded-xl text-[15px] uppercase tracking-wide" disabled={busy || !password}>
              {busy ? <Spinner className="h-5 w-5" /> : tr("Next")}
            </button>
            <button type="button" className="btn-ghost mt-4" onClick={() => { setStep('phone'); setPwd(null); setError('') }}>
              {tr("Back to login")}
            </button>
          </form>
        )}

        {step === 'name' && (
          <form onSubmit={signUp} className="flex flex-col items-center" noValidate>
            <button
              type="button"
              onClick={() => photoRef.current?.click()}
              className="group relative flex h-40 w-40 items-center justify-center overflow-hidden rounded-full bg-brand-500 text-white"
              aria-label={tr("Add a profile photo")}
            >
              {photoUrl ? (
                <img src={photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <CameraIcon width={48} height={48} className="transition group-hover:scale-110" />
              )}
            </button>
            <input
              ref={photoRef}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/gif,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f && f.size <= 5 * 1024 * 1024) setPhoto(f)
                else if (f) setError('Photo must be smaller than 5 MB')
              }}
            />
            <h1 className="mt-8 text-[32px] font-semibold">{tr("Your Name")}</h1>
            <p className="mt-2 text-center text-slate-500 dark:text-slate-400">
              {tr("Enter your name and add")}
              <br />{tr("a profile picture.")}
            </p>
            <div className="mt-10 w-full space-y-6">
              <FloatInput label={tr("First name (required)")} value={firstName} maxLength={64} autoFocus
                onChange={(e) => { setFirstName(e.target.value); setError('') }} />
              <FloatInput label={tr("Last name (optional)")} value={lastName} maxLength={64}
                onChange={(e) => setLastName(e.target.value)} />
            </div>
            {error && <p className="mt-4 text-sm text-red-500">{error}</p>}
            <button className="btn-primary mt-8 h-14 w-full rounded-xl text-[15px] uppercase tracking-wide" disabled={busy || !firstName.trim()}>
              {busy ? <Spinner className="h-5 w-5" /> : tr("Start Messaging")}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
