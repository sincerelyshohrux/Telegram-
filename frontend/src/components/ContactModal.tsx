import { useEffect, useState } from 'react'
import { errorMessage } from '../api/client'
import { useContactsStore } from '../store/contacts'
import type { Contact, User } from '../types'
import { CloseIcon } from './Icons'
import Spinner from './Spinner'
import { tr } from '../i18n'

/**
 * Telegram's "Add Contact" sheet. Pass `user` to add someone you already know
 * (no phone needed) or `contact` to edit an existing contact.
 */
export default function ContactModal({ onClose, user, contact }: { onClose: () => void; user?: User; contact?: Contact }) {
  const editing = !!contact
  const [first, setFirst] = useState(contact?.first_name ?? user?.first_name ?? '')
  const [last, setLast] = useState(contact?.last_name ?? user?.last_name ?? '')
  const [phone, setPhone] = useState(contact?.user.phone ?? user?.phone ?? '')
  const [note, setNote] = useState(contact?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const store = useContactsStore()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = async () => {
    if (!first.trim()) return setError('Enter a first name')
    setBusy(true)
    setError('')
    const data = { first_name: first.trim(), last_name: last.trim(), note: note.trim() }
    try {
      if (contact) await store.update(contact.user.id, data)
      else if (user) await store.save({ ...data, user_id: user.id })
      else await store.save({ ...data, phone: phone.trim() })
      onClose()
    } catch (e) {
      setError(errorMessage(e, 'Could not save the contact'))
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!contact || !window.confirm(`Delete ${first} from your contacts?`)) return
    setBusy(true)
    try {
      await store.remove(contact.user.id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  const field = 'w-full bg-transparent px-4 py-3.5 outline-none placeholder:text-slate-400'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={editing ? tr("Edit Contact") : tr("Add Contact")}
        className="w-full max-w-sm rounded-3xl bg-white p-4 shadow-2xl dark:bg-night-800">
        <div className="mb-4 flex items-center">
          <button className="icon-btn" aria-label={tr("Close")} onClick={onClose}><CloseIcon width={22} height={22} /></button>
          <h2 className="flex-1 pr-10 text-center text-[17px] font-semibold">{editing ? tr("Edit Contact") : tr("Add Contact")}</h2>
        </div>
        <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl bg-slate-100 dark:divide-night-600 dark:bg-night-900">
          <input className={field} placeholder={tr("First Name")} value={first} maxLength={64} autoFocus onChange={(e) => setFirst(e.target.value)} />
          <input className={field} placeholder={tr("Last Name")} value={last} maxLength={64} onChange={(e) => setLast(e.target.value)} />
          <input className={`${field} ${editing || user ? 'text-slate-500' : ''}`} placeholder={tr("Phone Number")} value={phone}
            readOnly={editing || !!user} inputMode="tel" onChange={(e) => setPhone(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()} />
        </div>
        <input className="mt-4 w-full rounded-2xl bg-slate-100 px-4 py-3.5 outline-none placeholder:text-slate-400 dark:bg-night-900"
          placeholder={tr("Add notes only visible to you")} value={note} maxLength={255} onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()} />
        {error && <p className="mt-3 px-1 text-sm text-red-500">{error}</p>}
        <button className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-500 py-3 font-semibold text-white hover:bg-brand-600 disabled:opacity-70"
          onClick={() => void submit()} disabled={busy}>
          {busy && <Spinner className="h-4 w-4" />} {editing ? tr("Save") : tr("Create")}
        </button>
        {editing && (
          <button className="mt-2 w-full rounded-2xl py-2.5 font-medium text-red-500 hover:bg-red-500/10" onClick={() => void remove()} disabled={busy}>
            {tr("Delete Contact")}
          </button>
        )}
      </div>
    </div>
  )
}
