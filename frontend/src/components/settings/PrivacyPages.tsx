import { useCallback, useEffect, useState } from 'react'
import { blocksApi, sessionsApi, usersApi } from '../../api'
import { errorMessage } from '../../api/client'
import { useAuthStore } from '../../store/auth'
import { useUiStore } from '../../store/ui'
import type { PrivacyValue, Session, User } from '../../types'
import { formatChatListTime } from '../../utils/format'
import { BlockIcon, LaptopIcon, LockIcon, PlusIcon } from '../Icons'
import Avatar from '../Avatar'
import QrScannerModal from '../QrScannerModal'
import Spinner from '../Spinner'
import { IconTile, RadioRow, Row, Section, SettingsPage } from './ui'

const LABEL: Record<PrivacyValue, string> = { everybody: 'Everybody', nobody: 'Nobody' }

export function PrivacyPage({ onBack }: { onBack: () => void }) {
  const me = useAuthStore((s) => s.user)
  const setMe = useAuthStore((s) => s.setUser)
  const openSettings = useUiStore((s) => s.openSettings)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  if (!me) return null
  const privacy = me.privacy ?? { last_seen: 'everybody', phone: 'nobody' }

  const update = async (key: 'last_seen' | 'phone', value: PrivacyValue) => {
    if (privacy[key] === value) return
    setSaving(true)
    setError('')
    try {
      setMe(await usersApi.updatePrivacy({ [key]: value }))
    } catch (e) {
      setError(errorMessage(e, 'Could not save'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsPage title="Privacy and Security" onBack={onBack} action={saving ? <Spinner className="h-5 w-5 text-brand-500" /> : undefined}>
      <Section title="Security">
        <Row
          icon={<IconTile bg="bg-orange-500"><LaptopIcon width={18} height={18} /></IconTile>}
          label="Active Sessions"
          onClick={() => openSettings('sessions')}
        />
        <Row
          icon={<IconTile bg="bg-red-500"><BlockIcon width={18} height={18} /></IconTile>}
          label="Blocked Users"
          onClick={() => openSettings('blocked')}
        />
        <Row
          icon={<IconTile bg="bg-emerald-500"><LockIcon width={18} height={18} /></IconTile>}
          label="Login codes"
          sub="Sent by SMS and to your other logged-in devices"
          chevron={false}
        />
      </Section>

      <Section title="Who can see my phone number" footer={`Currently: ${LABEL[privacy.phone]}. People who find you by username won't see your number unless this is Everybody.`}>
        <RadioRow label="Everybody" checked={privacy.phone === 'everybody'} onSelect={() => update('phone', 'everybody')} />
        <RadioRow label="Nobody" checked={privacy.phone === 'nobody'} onSelect={() => update('phone', 'nobody')} />
      </Section>

      <Section
        title="Who can see my last seen & online"
        footer={`Currently: ${LABEL[privacy.last_seen]}. With Nobody, others see "last seen recently" and won't see you online.`}
      >
        <RadioRow label="Everybody" checked={privacy.last_seen === 'everybody'} onSelect={() => update('last_seen', 'everybody')} />
        <RadioRow label="Nobody" checked={privacy.last_seen === 'nobody'} onSelect={() => update('last_seen', 'nobody')} />
      </Section>
      {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
    </SettingsPage>
  )
}

function SessionRow({ s, onTerminate, busy }: { s: Session; onTerminate?: () => void; busy?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <IconTile bg={s.is_current ? 'bg-brand-500' : 'bg-slate-500'}>
        <LaptopIcon width={18} height={18} />
      </IconTile>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-medium">{s.device}</p>
        <p className="truncate text-[13px] text-slate-500 dark:text-slate-400">
          {s.ip || 'unknown IP'} · {s.is_current ? 'this device' : s.is_online ? 'online' : `last active ${formatChatListTime(s.last_active_at)}`}
        </p>
        <p className="truncate text-[12px] text-slate-400">Logged in {new Date(s.started_at).toLocaleString()}</p>
      </div>
      {onTerminate && (
        <button className="rounded-full px-3 py-1.5 text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={onTerminate} disabled={busy}>
          Terminate
        </button>
      )}
    </div>
  )
}

export function SessionsPage({ onBack }: { onBack: () => void }) {
  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    sessionsApi.list().then(setSessions).catch((e) => setError(errorMessage(e, 'Could not load sessions')))
  }, [])
  useEffect(load, [load])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      load()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const current = sessions?.find((s) => s.is_current)
  const others = sessions?.filter((s) => !s.is_current) ?? []

  return (
    <SettingsPage title="Active Sessions" onBack={onBack}>
      {!sessions ? (
        <div className="flex justify-center py-12">{error ? <p className="text-red-500">{error}</p> : <Spinner className="h-6 w-6 text-brand-500" />}</div>
      ) : (
        <>
          <Section footer="Scan the QR code on a computer's login screen to log it in.">
            <Row
              icon={<IconTile bg="bg-brand-500"><PlusIcon width={18} height={18} /></IconTile>}
              label={<span className="text-brand-500">Link Desktop Device</span>}
              onClick={() => setScanning(true)}
              chevron={false}
            />
          </Section>
          <Section title="This device">
            {current && <SessionRow s={current} />}
            {others.length > 0 && (
              <Row
                label="Terminate All Other Sessions"
                danger
                chevron={false}
                onClick={() => {
                  if (window.confirm('Log out of all other devices?')) void run(() => sessionsApi.terminateOthers())
                }}
              />
            )}
          </Section>
          <Section
            title="Active sessions"
            footer="Logged in with your phone number on these devices. Terminating a session logs that device out immediately."
          >
            {others.length === 0 ? (
              <p className="px-4 py-4 text-sm text-slate-500 dark:text-slate-400">No other active sessions.</p>
            ) : (
              others.map((s) => (
                <SessionRow key={s.id} s={s} busy={busy} onTerminate={() => run(() => sessionsApi.terminate(s.id))} />
              ))
            )}
          </Section>
          {error && <p className="px-4 pt-3 text-sm text-red-500">{error}</p>}
        </>
      )}
      {scanning && <QrScannerModal onClose={() => { setScanning(false); load() }} />}
    </SettingsPage>
  )
}

export function BlockedPage({ onBack }: { onBack: () => void }) {
  const [users, setUsers] = useState<User[] | null>(null)
  const load = () => blocksApi.list().then(setUsers).catch(() => setUsers([]))
  useEffect(() => {
    void load()
  }, [])
  return (
    <SettingsPage title="Blocked Users" onBack={onBack}>
      <Section footer="Blocked users can't send you messages or call you.">
        {users === null && <div className="flex justify-center py-6"><Spinner className="h-5 w-5 text-brand-500" /></div>}
        {users?.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">You haven't blocked anyone.</p>}
        {users?.map((u) => (
          <div key={u.id} className="flex items-center gap-3 px-4 py-2.5">
            <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={40} />
            <span className="min-w-0 flex-1 truncate font-medium">{u.display_name}</span>
            <button className="text-sm font-medium text-brand-500 hover:underline" onClick={() => void blocksApi.unblock(u.id).then(load)}>
              Unblock
            </button>
          </div>
        ))}
      </Section>
    </SettingsPage>
  )
}
