import type { ReactNode } from 'react'
import { BackIcon, CheckIcon, ChevronRightIcon } from '../Icons'
import { tr } from '../../i18n'

/** Right-hand settings page: back button, centred title, scrollable content. */
export function SettingsPage({ title, onBack, action, children }: {
  title: string
  onBack: () => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-night-900">
      <header className="relative flex h-16 shrink-0 items-center justify-center px-4">
        <button
          onClick={onBack}
          className="absolute left-3 flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-night-600 dark:bg-night-800 dark:text-slate-300 dark:hover:bg-night-700"
          aria-label={tr("Back")}
        >
          <BackIcon width={20} height={20} />
        </button>
        <h2 className="text-[17px] font-semibold">{typeof title === 'string' ? tr(title) : title}</h2>
        {action && <div className="absolute right-3">{action}</div>}
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-3 pb-10 sm:px-6">
        <div className="mx-auto w-full max-w-2xl">{children}</div>
      </div>
    </div>
  )
}

export function Section({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section>
      {title && <h3 className="section-title">{typeof title === 'string' ? tr(title) : title}</h3>}
      <div className="card divide-y divide-slate-100 dark:divide-night-600/70">{children}</div>
      {footer && <p className="px-4 pt-2 text-[13px] text-slate-500 dark:text-slate-400">{footer}</p>}
    </section>
  )
}

/** Coloured square icon like Telegram's settings list */
export function IconTile({ bg, children }: { bg: string; children: ReactNode }) {
  return (
    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white ${bg}`}>{children}</span>
  )
}

export function Row({ icon, label, sub, value, onClick, danger, chevron = !!onClick, active }: {
  icon?: ReactNode
  label: ReactNode
  sub?: ReactNode
  value?: ReactNode
  onClick?: () => void
  danger?: boolean
  chevron?: boolean
  active?: boolean
}) {
  const content = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[15px] ${danger ? 'text-red-500' : ''}`}>{typeof label === 'string' ? tr(label) : label}</span>
        {sub && <span className="block truncate text-[13px] text-slate-500 dark:text-slate-400">{sub}</span>}
      </span>
      {value !== undefined && <span className="shrink-0 text-[15px] text-slate-500 dark:text-slate-400">{value}</span>}
      {chevron && <ChevronRightIcon width={18} height={18} className="shrink-0 text-slate-400" />}
    </>
  )
  const cls = `flex w-full items-center gap-3 px-4 py-3 text-left transition ${
    active ? 'bg-brand-500 text-white [&_*]:!text-white' : onClick ? 'hover:bg-slate-50 dark:hover:bg-night-600/60' : ''
  }`
  return onClick ? (
    <button className={cls} onClick={onClick}>{content}</button>
  ) : (
    <div className={cls}>{content}</div>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[26px] w-[46px] shrink-0 rounded-full transition ${checked ? 'bg-brand-500' : 'bg-slate-300 dark:bg-night-500'}`}
    >
      <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[23px]' : 'left-[3px]'}`} />
    </button>
  )
}

export function ToggleRow({ label, sub, checked, onChange, icon }: {
  label: string
  sub?: string
  checked: boolean
  onChange: (v: boolean) => void
  icon?: ReactNode
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{typeof label === 'string' ? tr(label) : label}</span>
        {sub && <span className="block text-[13px] text-slate-500 dark:text-slate-400">{sub}</span>}
      </span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </label>
  )
}

export function RadioRow({ label, sub, checked, onSelect }: { label: string; sub?: string; checked: boolean; onSelect: () => void }) {
  return (
    <button onClick={onSelect} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-night-600/60" role="radio" aria-checked={checked}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{typeof label === 'string' ? tr(label) : label}</span>
        {sub && <span className="block text-[13px] text-slate-500 dark:text-slate-400">{sub}</span>}
      </span>
      {checked && <CheckIcon width={20} height={20} className="text-brand-500" />}
    </button>
  )
}
