import { useState } from 'react'
import { pollsApi } from '../api'
import { errorMessage } from '../api/client'
import type { Message } from '../types'
import { CheckIcon, CloseIcon, PlusIcon } from './Icons'
import Modal from './Modal'
import Spinner from './Spinner'
import { ToggleRow } from './settings/ui'
import { tr } from '../i18n'

/** "New Poll" sheet: question, up to 10 options, anonymous / multiple answers / quiz. */
export default function CreatePollModal({ chatId, isChannel, onClose, onCreated }: {
  chatId: number
  isChannel: boolean
  onClose: () => void
  onCreated: (m: Message) => void
}) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [anonymous, setAnonymous] = useState(true)
  const [multiple, setMultiple] = useState(false)
  const [quiz, setQuiz] = useState(false)
  const [correct, setCorrect] = useState<number | null>(null)
  const [explanation, setExplanation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const setOption = (i: number, v: string) => {
    const next = options.map((o, j) => (j === i ? v : o))
    // Telegram adds a new empty row as you type in the last one
    if (i === next.length - 1 && v && next.length < 10) next.push('')
    setOptions(next)
  }

  const submit = async () => {
    const filled = options.map((o) => o.trim()).filter(Boolean)
    if (!question.trim()) return setError('Ask a question')
    if (filled.length < 2) return setError('Add at least 2 options')
    if (quiz && (correct === null || !options[correct]?.trim())) return setError('Mark the correct answer')
    const correctIndex = quiz && correct !== null ? filled.indexOf(options[correct].trim()) : null
    setBusy(true)
    setError('')
    try {
      onCreated(await pollsApi.create(chatId, {
        question: question.trim(), options: filled, anonymous: isChannel ? true : anonymous,
        multiple: quiz ? false : multiple, quiz, correct_option: correctIndex, explanation: quiz ? explanation.trim() : '',
      }))
      onClose()
    } catch (e) {
      setError(errorMessage(e, 'Could not create the poll'))
      setBusy(false)
    }
  }

  return (
    <Modal title={quiz ? tr("New Quiz") : tr("New Poll")} onClose={onClose}>
      <div className="max-h-[70vh] overflow-y-auto p-4">
        <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{tr("Question")}</p>
        <input className="input" autoFocus maxLength={300} placeholder={tr("Ask a question")} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <p className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">{tr("Options")}{quiz && ' — tap the correct one'}</p>
        <div className="space-y-2">
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              {quiz && (
                <button aria-label={`Correct answer ${i + 1}`} onClick={() => setCorrect(i)}
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${correct === i ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300'}`}>
                  {correct === i && <CheckIcon width={14} height={14} />}
                </button>
              )}
              <input className="input" maxLength={100} placeholder={i < 2 ? `Option ${i + 1}` : tr("Add an option")} value={o}
                aria-label={`Option ${i + 1}`} onChange={(e) => setOption(i, e.target.value)} />
              {options.length > 2 && o && (
                <button className="icon-btn h-8 w-8" aria-label={tr("Remove option")} onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                  <CloseIcon width={16} height={16} />
                </button>
              )}
            </div>
          ))}
          {options.length < 10 && options[options.length - 1] && (
            <button className="flex items-center gap-1 text-sm font-medium text-brand-500" onClick={() => setOptions([...options, ''])}>
              <PlusIcon width={16} height={16} /> {tr("Add an option")}
            </button>
          )}
        </div>
        <div className="card mt-4 overflow-hidden">
          {!isChannel && <ToggleRow label={tr("Anonymous voting")} checked={anonymous} onChange={setAnonymous} />}
          {!quiz && <ToggleRow label={tr("Multiple answers")} checked={multiple} onChange={setMultiple} />}
          <ToggleRow label={tr("Quiz mode")} checked={quiz} onChange={(v) => { setQuiz(v); if (v) setMultiple(false) }} />
        </div>
        {quiz && (
          <input className="input mt-3" maxLength={200} placeholder={tr("Explanation (optional)")} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
        )}
        {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
        <button className="btn-primary mt-4 w-full justify-center" onClick={() => void submit()} disabled={busy}>
          {busy && <Spinner className="h-4 w-4" />} {tr("Create")}
        </button>
      </div>
    </Modal>
  )
}
