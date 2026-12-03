/** Accent colours (like Telegram's theme colours). Values are "r g b" for CSS variables. */
export interface Accent {
  id: string
  name: string
  shades: { 50: string; 100: string; 400: string; 500: string; 600: string; 700: string }
  bubbleOutDark: string
}

export const ACCENTS: Accent[] = [
  { id: 'blue', name: 'Blue', shades: { 50: '238 247 254', 100: '216 236 252', 400: '79 169 236', 500: '51 144 236', 600: '43 127 212', 700: '35 104 174' }, bubbleOutDark: '43 82 120' },
  { id: 'red', name: 'Red', shades: { 50: '254 242 242', 100: '254 226 226', 400: '242 107 107', 500: '229 72 77', 600: '205 54 60', 700: '170 40 46' }, bubbleOutDark: '120 45 52' },
  { id: 'orange', name: 'Orange', shades: { 50: '255 247 237', 100: '255 237 213', 400: '251 146 60', 500: '242 124 40', 600: '219 104 25', 700: '180 83 18' }, bubbleOutDark: '120 70 35' },
  { id: 'green', name: 'Green', shades: { 50: '240 253 244', 100: '220 252 231', 400: '74 196 108', 500: '52 170 85', 600: '40 145 70', 700: '30 115 55' }, bubbleOutDark: '38 92 58' },
  { id: 'cyan', name: 'Cyan', shades: { 50: '236 254 255', 100: '207 250 254', 400: '56 189 220', 500: '28 165 205', 600: '20 140 178', 700: '18 112 143' }, bubbleOutDark: '28 88 110' },
  { id: 'violet', name: 'Violet', shades: { 50: '245 243 255', 100: '237 233 254', 400: '150 120 245', 500: '124 92 236', 600: '105 72 214', 700: '86 56 180' }, bubbleOutDark: '72 56 130' },
  { id: 'pink', name: 'Pink', shades: { 50: '253 242 248', 100: '252 231 243', 400: '240 110 170', 500: '226 80 150', 600: '200 60 128', 700: '165 45 105' }, bubbleOutDark: '115 45 85' },
]

export function applyAccent(id: string) {
  const accent = ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]
  const root = document.documentElement.style
  for (const [k, v] of Object.entries(accent.shades)) root.setProperty(`--brand-${k}`, v)
  root.setProperty('--bubble-out-dark', accent.bubbleOutDark)
  root.setProperty('--accent-100', accent.shades[100])
}

export const WALLPAPERS = [
  { id: 'default', name: 'Classic' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'sunset', name: 'Sunset' },
  { id: 'plain', name: 'Plain' },
] as const

export type WallpaperId = (typeof WALLPAPERS)[number]['id']

/** Telegram's 7 name colours (also used for folder tags). */
export const NAME_COLORS = [
  { name: 'Red', hex: '#e5484d' },
  { name: 'Orange', hex: '#f27c28' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Green', hex: '#34aa55' },
  { name: 'Cyan', hex: '#1ca5cd' },
  { name: 'Blue', hex: '#3390ec' },
  { name: 'Pink', hex: '#e2509a' },
]

export function nameColor(userId: number, chosen?: number | null): string {
  const i = chosen ?? userId % NAME_COLORS.length
  return NAME_COLORS[i]?.hex ?? NAME_COLORS[5].hex
}

export type ColorTheme = 'classic' | 'day' | 'night' | 'system'
export type AutoNight = 'off' | 'system' | 'scheduled'
export type FontChoice = 'default' | 'system' | 'rounded' | 'serif'

export const COLOR_THEMES: { id: ColorTheme; name: string }[] = [
  { id: 'classic', name: 'Day Classic' },
  { id: 'day', name: 'Day' },
  { id: 'night', name: 'Night Accent' },
  { id: 'system', name: 'System' },
]

export const FONTS: { id: FontChoice; name: string }[] = [
  { id: 'default', name: 'Inter (default)' },
  { id: 'system', name: 'System' },
  { id: 'rounded', name: 'Rounded' },
  { id: 'serif', name: 'Serif' },
]

export const APP_ICONS = [
  { id: 'default', name: 'Default', from: '#4fa9ec', to: '#2b7fd4' },
  { id: 'aqua', name: 'Aqua', from: '#5ee7c0', to: '#2aa1d4' },
  { id: 'twilight', name: 'Twilight', from: '#b28cf5', to: '#e47fb5' },
  { id: 'night', name: 'Night', from: '#3a4a5b', to: '#0e1621' },
  { id: 'sunset', name: 'Sunset', from: '#ffb35c', to: '#f2525a' },
  { id: 'forest', name: 'Forest', from: '#8bd46b', to: '#2f8f4e' },
]

export function appIconSvg(id: string): string {
  const icon = APP_ICONS.find((i) => i.id === id) ?? APP_ICONS[0]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${icon.from}"/><stop offset="1" stop-color="${icon.to}"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><path d="M32 16c-9.4 0-17 6.3-17 14.2 0 4.5 2.5 8.5 6.3 11.1L20 48l7.4-3.7c1.5.4 3 .6 4.6.6 9.4 0 17-6.3 17-14.2S41.4 16 32 16z" fill="#fff"/><circle cx="25" cy="30.5" r="2.4" fill="${icon.to}"/><circle cx="32" cy="30.5" r="2.4" fill="${icon.to}"/><circle cx="39" cy="30.5" r="2.4" fill="${icon.to}"/></svg>`
}

export function applyAppIcon(id: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.type = 'image/svg+xml'
  link.href = id === 'default' ? '/favicon.svg' : `data:image/svg+xml,${encodeURIComponent(appIconSvg(id))}`
}

/** Whether the app should be dark right now. */
export function isDarkNow(theme: ColorTheme, autoNight: AutoNight): boolean {
  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  if (theme === 'night') return true
  if (theme === 'system') return systemDark
  if (autoNight === 'system') return systemDark
  if (autoNight === 'scheduled') {
    const h = new Date().getHours()
    return h >= 22 || h < 7
  }
  return false
}
