import { api } from '../api/client'

/** Built-in browser translator (Chrome 138+), or the server's LibreTranslate proxy. */
interface BrowserTranslator {
  translate(text: string): Promise<string>
}
interface TranslatorStatic {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>
  create(o: { sourceLanguage: string; targetLanguage: string }): Promise<BrowserTranslator>
}
interface DetectorStatic {
  create(): Promise<{ detect(text: string): Promise<{ detectedLanguage: string; confidence: number }[]> }>
}

let serverAvailable: Promise<boolean> | null = null

export function defaultTranslateTarget(): string {
  return (navigator.language || 'en').split('-')[0]
}

export async function translateText(text: string, target: string): Promise<string> {
  const g = globalThis as unknown as { Translator?: TranslatorStatic; LanguageDetector?: DetectorStatic }
  if (g.Translator && g.LanguageDetector) {
    try {
      const detector = await g.LanguageDetector.create()
      const [best] = await detector.detect(text)
      const source = best?.detectedLanguage
      if (source && source !== 'und') {
        if (source === target) return text
        const avail = await g.Translator.availability({ sourceLanguage: source, targetLanguage: target })
        if (avail !== 'unavailable') {
          const t = await g.Translator.create({ sourceLanguage: source, targetLanguage: target })
          return await t.translate(text)
        }
      }
    } catch {
      /* fall back to the server */
    }
  }
  serverAvailable ??= api.get<{ server: boolean }>('/api/translate/status').then((r) => r.data.server).catch(() => false)
  if (!(await serverAvailable)) {
    throw new Error('Translation is not available: use a recent Chrome, or set TRANSLATE_URL on the server.')
  }
  const r = await api.post<{ text: string }>('/api/translate', { text, target })
  return r.data.text
}

export const LANGUAGES = [
  ['uz', "O'zbekcha"], ['en', 'English'], ['ru', 'Русский'], ['tr', 'Türkçe'], ['kk', 'Қазақша'], ['ky', 'Кыргызча'],
  ['tg', 'Тоҷикӣ'], ['ar', 'العربية'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['zh', '中文'],
  ['ko', '한국어'], ['ja', '日本語'], ['hi', 'हिन्दी'],
] as const
