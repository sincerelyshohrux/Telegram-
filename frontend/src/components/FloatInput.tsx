import { forwardRef, type InputHTMLAttributes } from 'react'
import { tr } from '../i18n'

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; error?: boolean }

/** Telegram-style input whose label floats into the border when focused or filled. */
const FloatInput = forwardRef<HTMLInputElement, Props>(function FloatInput({ label, error, className = '', ...props }, ref) {
  return (
    <label className={`relative block ${className}`}>
      <input
        {...props}
        ref={ref}
        placeholder=" "
        className={`peer h-14 w-full rounded-xl border bg-transparent px-4 text-[16px] outline-none transition
          focus:border-2 focus:px-[15px] disabled:opacity-60
          ${error ? 'border-red-500 focus:border-red-500' : 'border-slate-300 hover:border-brand-400 focus:border-brand-500 dark:border-night-600'}`}
      />
      <span
        className={`pointer-events-none absolute left-3 top-1/2 max-w-[calc(100%-1.5rem)] -translate-y-1/2 truncate bg-white px-1 text-[16px] transition-all
          dark:bg-night-800 ${error ? 'text-red-500' : 'text-slate-500 peer-focus:text-brand-500'}
          peer-focus:top-0 peer-focus:text-xs peer-[:not(:placeholder-shown)]:top-0 peer-[:not(:placeholder-shown)]:text-xs`}
      >
        {tr(label)}
      </span>
    </label>
  )
})

export default FloatInput
