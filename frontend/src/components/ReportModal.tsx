import { useState } from 'react'
import { chatsApi } from '../api'
import { errorMessage } from '../api/client'
import { useUiStore } from '../store/ui'
import Modal from './Modal'
import Spinner from './Spinner'
import { RadioRow, Section } from './settings/ui'
import { tr } from '../i18n'

const REASONS: [string, string][] = [
  ['spam', 'Spam'], ['violence', 'Violence'], ['child_abuse', 'Child abuse'], ['illegal_drugs', 'Illegal drugs'],
  ['personal_details', 'Personal details'], ['pornography', 'Pornography'], ['copyright', 'Copyright'],
  ['fake', 'Fake account or channel'], ['other', 'Other'],
]

/** Report a chat, or some of its messages, to the server owner. */
export default function ReportModal({ chatId, messageIds = [], what, onClose, onBack }: {
  chatId: number
  messageIds?: number[]
  what: string
  onClose: () => void
  onBack?: () => void
}) {
  const [reason, setReason] = useState('spam')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async () => {
    setBusy(true)
    setError('')
    try {
      await chatsApi.report(chatId, reason, comment.trim(), messageIds)
      useUiStore.getState().pushToast('Report sent', 'Thank you! The server owner will review it.', 2500)
      ;(onBack ?? onClose)()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={`Report ${what}`} onClose={onClose} onBack={onBack}
      footer={
        <div className="flex justify-end gap-2">
          {error && <p className="mr-auto self-center text-sm text-red-500">{error}</p>}
          <button className="btn-primary" disabled={busy} onClick={() => void send()}>{busy && <Spinner className="h-4 w-4" />} {tr("Send report")}</button>
        </div>
      }>
      <div className="p-4">
        <Section title={tr("Why are you reporting it?")}>
          {REASONS.map(([id, label]) => <RadioRow key={id} label={label} checked={reason === id} onSelect={() => setReason(id)} />)}
        </Section>
        <textarea className="input mt-3 resize-none" rows={3} maxLength={512} placeholder={tr("Details (optional)")} value={comment}
          aria-label={tr("Report details")} onChange={(e) => setComment(e.target.value)} />
      </div>
    </Modal>
  )
}
