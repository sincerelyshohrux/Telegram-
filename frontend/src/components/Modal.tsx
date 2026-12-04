import { useEffect, type ReactNode } from 'react'
import { BackIcon, CloseIcon } from './Icons'
import { tr } from '../i18n'

interface Props {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
  /** Sub-pages: a back arrow instead of nothing on the left */
  onBack?: () => void
  /** Extra header button(s) next to Close, e.g. "Edit" / "Done" */
  action?: ReactNode
}

export default function Modal({ title, onClose, children, footer, width = 'max-w-md', onBack, action }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (onBack ?? onClose)()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onBack])

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className={`flex max-h-[92vh] w-full ${width} flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-night-800 sm:rounded-2xl`}
      >
        <div className="flex items-center gap-1 border-b border-slate-200 px-4 py-3 dark:border-night-700">
          {onBack && (
            <button className="icon-btn -ml-2 h-9 w-9" onClick={onBack} aria-label={tr("Back")}>
              <BackIcon width={20} height={20} />
            </button>
          )}
          <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{tr(title)}</h2>
          {action}
          <button className="icon-btn h-9 w-9" onClick={onClose} aria-label={tr("Close")}>
            <CloseIcon width={20} height={20} />
          </button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="border-t border-slate-200 px-4 py-3 dark:border-night-700">{footer}</div>}
      </div>
    </div>
  )
}
