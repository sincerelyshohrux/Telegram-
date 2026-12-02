import type { ReactNode } from 'react'
import { useUiStore } from '../store/ui'
import { MoonIcon, SunIcon } from '../components/Icons'

export default function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { theme, toggleTheme } = useUiStore()
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-slate-50 px-4 py-10 dark:bg-night-900">
      <button className="icon-btn fixed right-4 top-4" onClick={toggleTheme} aria-label="Toggle theme">
        {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      </button>
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/favicon.svg" alt="" className="mb-5 h-24 w-24 drop-shadow-lg" />
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="mt-2 text-slate-500 dark:text-slate-400">{subtitle}</p>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-sm dark:bg-night-800">{children}</div>
      </div>
    </div>
  )
}
