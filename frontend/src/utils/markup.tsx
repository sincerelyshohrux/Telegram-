/**
 * Lightweight Telegram-style text formatting, stored as markup in the message text:
 *   **bold**  __italic__  ~~strike~~  ||spoiler||  `code`  ```pre```  [label](https://link)
 * Plain URLs become links too.
 */
import { useState, type ReactNode } from 'react'
import { tr } from '../i18n'

export const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g

type Rule = { re: RegExp; render: (m: RegExpExecArray, key: string) => ReactNode }

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false)
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={shown ? undefined : tr("Spoiler, click to reveal")}
      onClick={(e) => { e.stopPropagation(); setShown(true) }}
      className={shown ? 'rounded bg-black/5 dark:bg-white/10' : 'spoiler cursor-pointer rounded'}
    >
      {children}
    </span>
  )
}

const link = (href: string, label: ReactNode, key: string) => (
  <a key={key} href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
    className="break-all text-brand-500 underline dark:text-brand-400">
    {label}
  </a>
)

const RULES: Rule[] = [
  { re: /```(?:\w*\n)?([\s\S]+?)```/, render: (m, k) => <pre key={k} className="my-1 overflow-x-auto rounded-lg bg-black/5 px-2 py-1 font-mono text-[0.9em] dark:bg-white/10">{m[1]}</pre> },
  { re: /`([^`\n]+)`/, render: (m, k) => <code key={k} className="rounded bg-black/5 px-1 font-mono text-[0.92em] text-rose-600 dark:bg-white/10 dark:text-rose-300">{m[1]}</code> },
  { re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/, render: (m, k) => link(m[2], parse(m[1], k), k) },
  { re: /\*\*([\s\S]+?)\*\*/, render: (m, k) => <strong key={k}>{parse(m[1], k)}</strong> },
  { re: /__([\s\S]+?)__/, render: (m, k) => <em key={k}>{parse(m[1], k)}</em> },
  { re: /~~([\s\S]+?)~~/, render: (m, k) => <s key={k}>{parse(m[1], k)}</s> },
  { re: /\|\|([\s\S]+?)\|\|/, render: (m, k) => <Spoiler key={k}>{parse(m[1], k)}</Spoiler> },
  { re: new RegExp(URL_RE.source), render: (m, k) => link(m[0], m[0], k) },
  // Bot commands: clicking sends them to the current chat
  {
    re: /(?<![\w/@])\/[a-zA-Z0-9_]{1,32}(?:@[a-zA-Z0-9_]{3,32})?(?![\w/])/,
    render: (m, k) => (
      <span key={k} role="button" tabIndex={0} className="cursor-pointer text-brand-500 hover:underline dark:text-brand-400"
        onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('chatgram:command', { detail: m[0] })) }}>
        {m[0]}
      </span>
    ),
  },
]

function parse(text: string, prefix = 'f'): ReactNode[] {
  const out: ReactNode[] = []
  let rest = text
  let n = 0
  while (rest) {
    let best: { rule: Rule; m: RegExpExecArray } | null = null
    for (const rule of RULES) {
      const m = rule.re.exec(rest)
      if (m && (best === null || m.index < best.m.index)) best = { rule, m }
    }
    if (!best) {
      out.push(rest)
      break
    }
    if (best.m.index > 0) out.push(rest.slice(0, best.m.index))
    out.push(best.rule.render(best.m, `${prefix}-${n++}`))
    rest = rest.slice(best.m.index + best.m[0].length)
  }
  return out
}

export function FormattedText({ text }: { text: string }) {
  return <>{parse(text)}</>
}

/** Text without markup (chat list previews, notifications, replies). */
export function stripMarkup(text: string): string {
  return text
    .replace(/```(?:\w*\n)?([\s\S]+?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
    .replace(/__([\s\S]+?)__/g, '$1')
    .replace(/~~([\s\S]+?)~~/g, '$1')
    .replace(/\|\|([\s\S]+?)\|\|/g, '░░░░')
}

export function firstUrl(text: string): string | null {
  const withoutCode = text.replace(/```[\s\S]+?```|`[^`\n]+`/g, '')
  const md = /\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\)/.exec(withoutCode)
  const plain = new RegExp(URL_RE.source).exec(withoutCode)
  if (md && (!plain || md.index <= plain.index)) return md[1]
  return plain ? plain[0] : null
}

/** Wrap the textarea selection with a marker (used by the formatting toolbar and shortcuts). */
export function wrapSelection(el: HTMLTextAreaElement, before: string, after = before): string {
  const { selectionStart: s, selectionEnd: e, value } = el
  const selected = value.slice(s, e)
  const next = value.slice(0, s) + before + selected + after + value.slice(e)
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(s + before.length, e + before.length)
  })
  return next
}
