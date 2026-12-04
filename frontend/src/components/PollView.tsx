import { useState } from 'react'
import { pollsApi } from '../api'
import { errorMessage } from '../api/client'
import { useMessagesStore } from '../store/messages'
import { useUiStore } from '../store/ui'
import type { Message, Poll, User } from '../types'
import Avatar from './Avatar'
import { CheckIcon, CloseIcon } from './Icons'
import Modal from './Modal'
import { tr } from '../i18n'

/** Poll / quiz inside a message bubble. */
export default function PollView({ message, mine }: { message: Message; mine: boolean }) {
  const poll = message.poll!
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [voters, setVoters] = useState<{ option: number; users: User[] }[] | null>(null)
  const showResults = poll.voted || poll.closed
  const setPoll = (p: Poll) => useMessagesStore.getState().setPoll(message.chat_id, message.id, p)

  const vote = async (ids: number[]) => {
    setBusy(true)
    try {
      setPoll(await pollsApi.vote(poll.id, ids))
      setPicked([])
    } catch (e) {
      useUiStore.getState().pushToast('Vote failed', errorMessage(e), 3000)
    } finally {
      setBusy(false)
    }
  }

  const click = (i: number) => {
    if (showResults || busy) return
    if (poll.multiple) setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))
    else void vote([i])
  }

  const kind = poll.quiz ? 'Quiz' : 'Poll'
  const label = `${poll.closed ? 'Final results' : poll.anonymous ? `Anonymous ${kind}` : `Public ${kind}`}`
  const max = Math.max(1, ...poll.options.map((o) => o.votes))

  return (
    <div className="min-w-[240px] max-w-[340px] py-1" data-testid="poll">
      <p className="font-semibold leading-snug">{poll.question}</p>
      <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">{label}{poll.multiple && !showResults ? tr(" · choose one or more") : ''}</p>
      <div className="space-y-2">
        {poll.options.map((o, i) => {
          const pct = poll.total_voters ? Math.round((o.votes / poll.total_voters) * 100) : 0
          const correct = poll.quiz && poll.correct_option === i
          const wrong = poll.quiz && o.chosen && poll.correct_option !== null && !correct
          return (
            <button key={i} disabled={showResults || busy} onClick={() => click(i)} aria-label={`Option ${o.text}`}
              className="block w-full text-left disabled:cursor-default">
              <div className="flex items-center gap-2 text-[15px]">
                {showResults ? (
                  <span className="w-9 shrink-0 text-right text-sm font-semibold">{pct}%</span>
                ) : (
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 ${poll.multiple ? 'rounded-md' : 'rounded-full'} ${
                    picked.includes(i) ? 'border-brand-500 bg-brand-500 text-white' : 'border-slate-400'}`}>
                    {picked.includes(i) && <CheckIcon width={12} height={12} />}
                  </span>
                )}
                <span className="min-w-0 flex-1 break-words">{o.text}</span>
                {showResults && o.chosen && !poll.quiz && <CheckIcon width={16} height={16} className="text-brand-500" />}
                {correct && <CheckIcon width={16} height={16} className="text-emerald-500" />}
                {wrong && <CloseIcon width={16} height={16} className="text-red-500" />}
              </div>
              {showResults && (
                <div className="ml-11 mt-1 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                  <div className={`h-full rounded-full ${correct ? 'bg-emerald-500' : wrong ? 'bg-red-500' : 'bg-brand-500'}`}
                    style={{ width: `${(o.votes / max) * 100}%` }} />
                </div>
              )}
            </button>
          )
        })}
      </div>
      {poll.explanation && <p className="mt-2 rounded-lg bg-black/5 px-2 py-1 text-sm dark:bg-white/10">💡 {poll.explanation}</p>}
      <div className="mt-2 flex items-center justify-between gap-2 text-sm">
        <span className="text-slate-500 dark:text-slate-400">
          {poll.total_voters === 0 ? tr("No votes yet") : `${poll.total_voters} ${poll.total_voters === 1 ? 'vote' : 'votes'}`}
        </span>
        <span className="flex gap-3">
          {poll.multiple && !showResults && picked.length > 0 && (
            <button className="font-semibold text-brand-500" onClick={() => void vote(picked)} disabled={busy}>{tr("Vote")}</button>
          )}
          {!poll.anonymous && poll.total_voters > 0 && (
            <button className="font-medium text-brand-500" onClick={() => void pollsApi.voters(poll.id).then(setVoters)}>{tr("View votes")}</button>
          )}
          {poll.voted && !poll.quiz && !poll.closed && (
            <button className="font-medium text-brand-500" onClick={() => void vote([])} disabled={busy}>{tr("Retract")}</button>
          )}
          {mine && !poll.closed && (
            <button className="font-medium text-red-500" disabled={busy}
              onClick={() => window.confirm('Stop the poll? Nobody will be able to vote anymore.') &&
                void pollsApi.close(poll.id).then(setPoll)}>
              {tr("Stop")}
            </button>
          )}
        </span>
      </div>
      {voters && (
        <Modal title={tr("Poll results")} onClose={() => setVoters(null)}>
          <div className="max-h-[60vh] overflow-y-auto p-3">
            {voters.map((v) => (
              <div key={v.option} className="mb-3">
                <p className="text-sm font-semibold text-brand-500">{poll.options[v.option].text} — {v.users.length}</p>
                {v.users.map((u) => (
                  <div key={u.id} className="flex items-center gap-2 py-1">
                    <Avatar id={u.id} name={u.display_name} url={u.avatar_url} size={30} />
                    <span>{u.display_name}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}
