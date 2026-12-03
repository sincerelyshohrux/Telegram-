export interface Country {
  iso: string
  name: string
  dial: string // without "+"
  flag: string
  /** digit groups of the national number, used for formatting, e.g. [2,3,2,2] */
  groups: number[]
}

// Most used countries first in the region; the list is searchable in the picker
export const COUNTRIES: Country[] = [
  { iso: 'UZ', name: 'Uzbekistan', dial: '998', flag: '🇺🇿', groups: [2, 3, 2, 2] },
  { iso: 'KZ', name: 'Kazakhstan', dial: '7', flag: '🇰🇿', groups: [3, 3, 2, 2] },
  { iso: 'RU', name: 'Russia', dial: '7', flag: '🇷🇺', groups: [3, 3, 2, 2] },
  { iso: 'KG', name: 'Kyrgyzstan', dial: '996', flag: '🇰🇬', groups: [3, 3, 3] },
  { iso: 'TJ', name: 'Tajikistan', dial: '992', flag: '🇹🇯', groups: [2, 3, 2, 2] },
  { iso: 'TM', name: 'Turkmenistan', dial: '993', flag: '🇹🇲', groups: [2, 2, 2, 2] },
  { iso: 'AZ', name: 'Azerbaijan', dial: '994', flag: '🇦🇿', groups: [2, 3, 2, 2] },
  { iso: 'TR', name: 'Turkey', dial: '90', flag: '🇹🇷', groups: [3, 3, 2, 2] },
  { iso: 'AE', name: 'United Arab Emirates', dial: '971', flag: '🇦🇪', groups: [2, 3, 4] },
  { iso: 'SA', name: 'Saudi Arabia', dial: '966', flag: '🇸🇦', groups: [2, 3, 4] },
  { iso: 'US', name: 'United States', dial: '1', flag: '🇺🇸', groups: [3, 3, 4] },
  { iso: 'CA', name: 'Canada', dial: '1', flag: '🇨🇦', groups: [3, 3, 4] },
  { iso: 'GB', name: 'United Kingdom', dial: '44', flag: '🇬🇧', groups: [4, 6] },
  { iso: 'DE', name: 'Germany', dial: '49', flag: '🇩🇪', groups: [3, 4, 4] },
  { iso: 'FR', name: 'France', dial: '33', flag: '🇫🇷', groups: [1, 2, 2, 2, 2] },
  { iso: 'IT', name: 'Italy', dial: '39', flag: '🇮🇹', groups: [3, 3, 4] },
  { iso: 'ES', name: 'Spain', dial: '34', flag: '🇪🇸', groups: [3, 3, 3] },
  { iso: 'PL', name: 'Poland', dial: '48', flag: '🇵🇱', groups: [3, 3, 3] },
  { iso: 'UA', name: 'Ukraine', dial: '380', flag: '🇺🇦', groups: [2, 3, 2, 2] },
  { iso: 'BY', name: 'Belarus', dial: '375', flag: '🇧🇾', groups: [2, 3, 2, 2] },
  { iso: 'GE', name: 'Georgia', dial: '995', flag: '🇬🇪', groups: [3, 3, 3] },
  { iso: 'AM', name: 'Armenia', dial: '374', flag: '🇦🇲', groups: [2, 3, 3] },
  { iso: 'AF', name: 'Afghanistan', dial: '93', flag: '🇦🇫', groups: [2, 3, 4] },
  { iso: 'IR', name: 'Iran', dial: '98', flag: '🇮🇷', groups: [3, 3, 4] },
  { iso: 'PK', name: 'Pakistan', dial: '92', flag: '🇵🇰', groups: [3, 3, 4] },
  { iso: 'IN', name: 'India', dial: '91', flag: '🇮🇳', groups: [5, 5] },
  { iso: 'CN', name: 'China', dial: '86', flag: '🇨🇳', groups: [3, 4, 4] },
  { iso: 'KR', name: 'South Korea', dial: '82', flag: '🇰🇷', groups: [2, 4, 4] },
  { iso: 'JP', name: 'Japan', dial: '81', flag: '🇯🇵', groups: [2, 4, 4] },
  { iso: 'ID', name: 'Indonesia', dial: '62', flag: '🇮🇩', groups: [3, 4, 4] },
  { iso: 'MY', name: 'Malaysia', dial: '60', flag: '🇲🇾', groups: [2, 3, 4] },
  { iso: 'EG', name: 'Egypt', dial: '20', flag: '🇪🇬', groups: [3, 3, 4] },
  { iso: 'BR', name: 'Brazil', dial: '55', flag: '🇧🇷', groups: [2, 5, 4] },
  { iso: 'AU', name: 'Australia', dial: '61', flag: '🇦🇺', groups: [3, 3, 3] },
  { iso: 'NL', name: 'Netherlands', dial: '31', flag: '🇳🇱', groups: [1, 4, 4] },
  { iso: 'CZ', name: 'Czech Republic', dial: '420', flag: '🇨🇿', groups: [3, 3, 3] },
  { iso: 'LV', name: 'Latvia', dial: '371', flag: '🇱🇻', groups: [4, 4] },
  { iso: 'LT', name: 'Lithuania', dial: '370', flag: '🇱🇹', groups: [3, 5] },
  { iso: 'EE', name: 'Estonia', dial: '372', flag: '🇪🇪', groups: [4, 4] },
  { iso: 'IL', name: 'Israel', dial: '972', flag: '🇮🇱', groups: [2, 3, 4] },
]

export const DEFAULT_COUNTRY = COUNTRIES[0]

/** Find the country whose dial code matches the start of `digits` (longest code wins). */
export function countryFromDigits(digits: string, current?: Country): Country | null {
  if (current && digits.startsWith(current.dial)) return current
  let best: Country | null = null
  for (const c of COUNTRIES) {
    if (digits.startsWith(c.dial) && (!best || c.dial.length > best.dial.length)) best = c
  }
  // +7 7xx… is Kazakhstan, other +7 numbers are Russia
  if (best?.dial === '7') {
    const kz = COUNTRIES.find((c) => c.iso === 'KZ')!
    const ru = COUNTRIES.find((c) => c.iso === 'RU')!
    if (digits.length > 1) return digits[1] === '7' ? kz : ru
    return current?.dial === '7' ? current : ru
  }
  return best
}

/** "+998901234567" -> "+998 90 123 45 67" (formats as the user types). */
export function formatPhone(digits: string, country: Country | null): string {
  if (!digits) return '+'
  if (!country) return `+${digits}`
  const national = digits.slice(country.dial.length)
  const parts: string[] = []
  let i = 0
  for (const g of country.groups) {
    if (i >= national.length) break
    parts.push(national.slice(i, i + g))
    i += g
  }
  if (i < national.length) parts.push(national.slice(i))
  return `+${country.dial}${parts.length ? ' ' + parts.join(' ') : ''}`
}

/** Pretty-print a stored E.164 number. */
export function prettyPhone(e164: string | null | undefined): string {
  if (!e164) return ''
  const digits = e164.replace(/\D/g, '')
  return formatPhone(digits, countryFromDigits(digits))
}
