import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { errorMessage } from '../api/client'
import Spinner from '../components/Spinner'
import { useAuthStore } from '../store/auth'
import AuthLayout from './AuthLayout'

const USERNAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{2,31}$/

function validate(username: string, displayName: string, password: string, confirm: string): string {
  if (!USERNAME_RE.test(username))
    return 'Username must be 3-32 characters, start with a letter and contain only letters, digits and _'
  if (!displayName.trim()) return 'Enter your name'
  if (password.length < 6) return 'Password must be at least 6 characters'
  if (password !== confirm) return 'Passwords do not match'
  return ''
}

export default function Register() {
  const register = useAuthStore((s) => s.register)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = validate(username.trim(), displayName, password, confirm)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError('')
    try {
      await register(username.trim(), displayName.trim(), password)
    } catch (err) {
      setError(errorMessage(err, 'Registration failed'))
    } finally {
      setBusy(false)
    }
  }

  const label = 'mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300'
  return (
    <AuthLayout title="Create account" subtitle="Pick a username people can find you by">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label className={label} htmlFor="display_name">Name</label>
          <input id="display_name" className="input" value={displayName} maxLength={64}
            onChange={(e) => setDisplayName(e.target.value)} autoFocus />
        </div>
        <div>
          <label className={label} htmlFor="username">Username</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">@</span>
            <input id="username" className="input pl-8" autoComplete="username" autoCapitalize="none" maxLength={32}
              value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))} />
          </div>
        </div>
        <div>
          <label className={label} htmlFor="password">Password</label>
          <input id="password" type="password" className="input" autoComplete="new-password" maxLength={64}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div>
          <label className={label} htmlFor="confirm">Repeat password</label>
          <input id="confirm" type="password" className="input" autoComplete="new-password" maxLength={64}
            value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-500/10 dark:text-red-400">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>
          {busy && <Spinner className="h-4 w-4" />} Sign up
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-500 dark:text-slate-400">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-brand-500 hover:underline">Log in</Link>
      </p>
    </AuthLayout>
  )
}
