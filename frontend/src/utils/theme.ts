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
}

export const WALLPAPERS = [
  { id: 'default', name: 'Classic' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'sunset', name: 'Sunset' },
  { id: 'plain', name: 'Plain' },
] as const

export type WallpaperId = (typeof WALLPAPERS)[number]['id']
