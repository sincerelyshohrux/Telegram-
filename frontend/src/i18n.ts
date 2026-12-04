/**
 * Interface language. Texts are keyed by their English wording, so anything not
 * translated yet simply shows in English. Changing the language reloads the app.
 */
export type Lang = 'en' | 'uz' | 'ru'

const KEY = 'chatgram-lang'
export const LANGUAGES: { code: Lang; name: string; english: string }[] = [
  { code: 'en', name: 'English', english: 'English' },
  { code: 'uz', name: "O'zbekcha", english: 'Uzbek' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
]

let lang: Lang = 'en'
let dict: Record<string, string> = {}

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'uz' || saved === 'ru') return saved
  } catch {
    /* private mode */
  }
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase()
  return nav === 'uz' || nav === 'ru' ? nav : 'en'
}

/** Load the dictionary before the first render (see main.tsx). */
export async function loadLanguage(): Promise<void> {
  lang = detect()
  document.documentElement.lang = lang
  if (lang === 'uz') dict = (await import('./locales/uz')).default
  else if (lang === 'ru') dict = (await import('./locales/ru')).default
}

export function currentLanguage(): Lang {
  return lang
}

export function setLanguage(next: Lang) {
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* ignore */
  }
  window.location.reload()
}

/** Translate an English UI text. `{name}` placeholders are filled from params. */
export function tr(text: string, params?: Record<string, string | number>): string {
  let out = dict[text] ?? text
  if (params) for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v))
  return out
}

/** Locale for dates and numbers. */
export function locale(): string {
  return lang === 'uz' ? 'uz-Latn-UZ' : lang === 'ru' ? 'ru-RU' : 'en-US'
}
