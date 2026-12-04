import { useEffect, useState } from 'react'
import { useSettings } from '../../store/settings'
import { useUiStore } from '../../store/ui'
import { usersApi } from '../../api'
import { LANGUAGES } from '../../utils/translate'
import { useAuthStore } from '../../store/auth'
import { ACCENTS, APP_ICONS, appIconSvg, COLOR_THEMES, FONTS, NAME_COLORS, nameColor, WALLPAPERS, type ColorTheme } from '../../utils/theme'
import { notificationsSupported, playMessageSound } from '../../utils/notify'
import { disablePush, enablePush, pushStatus, type PushStatus } from '../../utils/push'
import { errorMessage } from '../../api/client'
import { Ticks } from '../Icons'
import { RadioRow, Row, Section, SettingsPage, ToggleRow } from './ui'
import { tr } from '../../i18n'

export function GeneralPage({ onBack }: { onBack: () => void }) {
  const s = useSettings()
  return (
    <SettingsPage title={tr("General Settings")} onBack={onBack}>
      <Section title={tr("Keyboard")}>
        <RadioRow label={tr("Send with Enter")} sub={tr("Shift+Enter for a new line")} checked={s.sendWithEnter} onSelect={() => s.set('sendWithEnter', true)} />
        <RadioRow label={tr("Send with Ctrl+Enter")} sub={tr("Enter for a new line (⌘+Enter on Mac)")} checked={!s.sendWithEnter} onSelect={() => s.set('sendWithEnter', false)} />
      </Section>
      <Section title={tr("Emoji")}>
        <ToggleRow label={tr("Large Emoji")} sub={tr("Show messages with only a few emoji in a big size")} checked={s.largeEmoji} onChange={(v) => s.set('largeEmoji', v)} />
      </Section>
      <Section title={tr("Translate messages")} footer={tr("Right-click a message and choose Translate.")}>
        <label className="flex items-center gap-3 px-4 py-3">
          <span className="flex-1 text-[15px]">{tr("Translate to")}</span>
          <select value={s.translateTo} onChange={(e) => s.set('translateTo', e.target.value)} aria-label={tr("Translate to")}
            className="rounded-lg bg-transparent text-[15px] text-brand-500 outline-none">
            <option value="">{tr("Browser language")}</option>
            {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
      </Section>
      <Section title={tr("Text formatting")} footer={tr("Select text in the message box to format it, or type the markers yourself.")}>
        <Row label={tr("Bold")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+B · **text**")}</kbd>} />
        <Row label={tr("Italic")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+I · __text__")}</kbd>} />
        <Row label={tr("Strikethrough")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+Shift+X · ~~text~~")}</kbd>} />
        <Row label={tr("Monospace")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+Shift+M · `text`")}</kbd>} />
        <Row label={tr("Spoiler")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+Shift+P · ||text||")}</kbd>} />
        <Row label={tr("Link")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Ctrl+Shift+K · [text](url)")}</kbd>} />
      </Section>
      <Section title={tr("Shortcuts")} footer={tr("These work anywhere in the app.")}>
        <Row label={tr("Search chats")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("⌘/Ctrl + K")}</kbd>} />
        <Row label={tr("Edit your last message")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">↑</kbd>} />
        <Row label={tr("Cancel reply / edit")} value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">{tr("Esc")}</kbd>} />
      </Section>
    </SettingsPage>
  )
}

const PUSH_NOTES: Record<PushStatus, string> = {
  on: 'You get notified about new messages and calls even when every Chatgram tab is closed. Muted chats stay quiet.',
  off: 'Get notified about new messages and calls even when every Chatgram tab is closed.',
  denied: 'Notifications are blocked for this site. Allow them in your browser settings first.',
  unsupported: "This browser doesn't support push notifications. On iPhone and iPad, add Chatgram to the Home Screen first (Share → Add to Home Screen).",
  insecure: 'Push notifications need a secure (https://) address. See "HTTPS" in the README.',
  'server-off': 'Push notifications are turned off on this server (PUSH_ENABLED).',
}

export function NotificationsPage({ onBack }: { onBack: () => void }) {
  const s = useSettings()
  const supported = notificationsSupported()
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    supported ? Notification.permission : 'unsupported',
  )

  const ask = async () => {
    if (!supported) return
    setPermission(await Notification.requestPermission())
  }

  const [push, setPush] = useState<PushStatus | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  useEffect(() => {
    void pushStatus().then(setPush)
  }, [])
  const togglePush = async (on: boolean) => {
    if (pushBusy) return
    setPushBusy(true)
    setPushError('')
    try {
      if (on) setPush(await enablePush(s.showMessageText))
      else {
        await disablePush()
        setPush('off')
      }
      if (supported) setPermission(Notification.permission)
    } catch (e) {
      setPushError(errorMessage(e, 'Could not turn on push notifications'))
    } finally {
      setPushBusy(false)
    }
  }

  return (
    <SettingsPage title={tr("Notifications")} onBack={onBack}>
      {permission !== 'granted' && (
        <div className="card mt-4">
          <div className="px-4 py-3">
            <p className="flex items-center gap-2 font-medium">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs text-white">!</span>
              {tr("Allow Notifications")}
            </p>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {permission === 'unsupported'
                ? tr("This browser doesn't support notifications.")
                : permission === 'denied'
                  ? tr("Notifications are blocked. Allow them for this site in your browser settings.")
                  : tr("Don't miss important messages from your family and friends.")}
            </p>
          </div>
          {permission === 'default' && (
            <button className="w-full border-t border-slate-100 px-4 py-3 text-left text-brand-500 hover:bg-slate-50 dark:border-night-600 dark:hover:bg-night-600/60" onClick={ask}>
              {tr("Allow in browser")}
            </button>
          )}
        </div>
      )}

      <Section title={tr("Message notifications")}>
        <ToggleRow label={tr("Private Chats")} checked={s.notifyPrivate} onChange={(v) => s.set('notifyPrivate', v)} />
        <ToggleRow label={tr("Group Chats")} checked={s.notifyGroups} onChange={(v) => s.set('notifyGroups', v)} />
      </Section>

      <Section
        title={tr("On this device")}
        footer={tr("These settings apply only to this browser. Notifications appear when Chatgram is in the background or another chat is open.")}
      >
        <ToggleRow label={tr("Notifications")} checked={s.notifications} onChange={(v) => s.set('notifications', v)} />
        <ToggleRow label={tr("Show Message Text")} checked={s.showMessageText} onChange={(v) => {
          s.set('showMessageText', v)
          if (push === 'on') void enablePush(v, { prompt: false }).catch(() => undefined)
        }} />
        <ToggleRow label={tr("Sound")} checked={s.sound} onChange={(v) => s.set('sound', v)} />
        <Row label={tr("Play test sound")} onClick={() => playMessageSound()} chevron={false} />
      </Section>

      <Section title={tr("When Chatgram is closed")} footer={PUSH_NOTES[push ?? 'off']}>
        <ToggleRow
          label={tr("Push Notifications")}
          sub={pushBusy ? tr("Setting up…") : push === 'on' ? tr("On for this device") : undefined}
          checked={push === 'on'}
          onChange={(v) => void togglePush(v)}
        />
      </Section>
      {pushError && <p className="px-4 pt-2 text-sm text-red-500">{pushError}</p>}
    </SettingsPage>
  )
}

export function AppearancePage({ onBack }: { onBack: () => void }) {
  const s = useSettings()
  const { theme, setTheme } = useUiStore()
  const me = useAuthStore((st) => st.user)
  const [sub, setSub] = useState<null | 'font' | 'autonight' | 'namecolor'>(null)
  const [nameBusy, setNameBusy] = useState(false)

  const setNameColor = async (c: number | null) => {
    if (!me) return
    setNameBusy(true)
    try {
      useAuthStore.getState().setUser(await usersApi.updateMe({ name_color: c }))
    } finally {
      setNameBusy(false)
    }
  }

  if (sub === 'font') {
    return (
      <SettingsPage title={tr("Font")} onBack={() => setSub(null)}>
        <Section>
          {FONTS.map((f) => (
            <RadioRow key={f.id} label={f.name} checked={s.font === f.id} onSelect={() => s.set('font', f.id)} />
          ))}
        </Section>
      </SettingsPage>
    )
  }
  if (sub === 'autonight') {
    return (
      <SettingsPage title={tr("Auto-Night Mode")} onBack={() => setSub(null)}>
        <Section footer={tr("Switch to the night theme automatically. Only used when the color theme is Day Classic or Day.")}>
          <RadioRow label={tr("Disabled")} checked={s.autoNight === 'off'} onSelect={() => s.set('autoNight', 'off')} />
          <RadioRow label={tr("System")} sub={tr("Follow your device's dark mode")} checked={s.autoNight === 'system'} onSelect={() => s.set('autoNight', 'system')} />
          <RadioRow label={tr("Scheduled")} sub={tr("From 22:00 to 07:00")} checked={s.autoNight === 'scheduled'} onSelect={() => s.set('autoNight', 'scheduled')} />
        </Section>
      </SettingsPage>
    )
  }
  if (sub === 'namecolor' && me) {
    const current = me.name_color ?? null
    return (
      <SettingsPage title={tr("Your Name Color")} onBack={() => setSub(null)}>
        <div className="card mt-4 p-4">
          <div className="chat-bg rounded-xl p-4">
            <span className="text-msg inline-block max-w-[80%] rounded-2xl rounded-bl-md bg-bubble-in px-3 py-1.5 shadow-sm dark:bg-bubble-indark">
              <span className="block text-sm font-semibold" style={{ color: nameColor(me.id, current) }}>{me.display_name}</span>
              {tr("Hi! This is how your name looks in groups.")}
            </span>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            {NAME_COLORS.map((c, i) => (
              <button key={c.name} aria-label={`Name color ${c.name}`} title={c.name} disabled={nameBusy} onClick={() => void setNameColor(i)}
                className={`h-10 w-10 rounded-full transition ${current === i ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-night-700' : ''}`}
                style={{ background: c.hex, ['--tw-ring-color' as string]: c.hex }} />
            ))}
            <button className="rounded-full px-3 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-night-600" disabled={nameBusy}
              onClick={() => void setNameColor(null)}>{tr("Automatic")}</button>
          </div>
        </div>
      </SettingsPage>
    )
  }

  const themePreview = (id: ColorTheme) => {
    const dark = id === 'night'
    const bg = id === 'classic' ? '#c8d9a8' : id === 'day' ? '#e6ebee' : id === 'night' ? '#0e1621' : 'linear-gradient(135deg,#e6ebee 50%,#0e1621 50%)'
    const out = id === 'classic' ? '#effdde' : id === 'day' ? 'rgb(var(--brand-100))' : 'rgb(var(--bubble-out-dark))'
    return (
      <span className="flex h-16 w-full flex-col justify-center gap-1.5 rounded-xl px-2" style={{ background: bg }}>
        <span className="h-3 w-3/5 rounded-full" style={{ background: dark ? '#182533' : '#fff' }} />
        <span className="ml-auto h-3 w-1/2 rounded-full" style={{ background: id === 'system' ? 'rgb(var(--brand-500))' : out }} />
      </span>
    )
  }

  return (
    <SettingsPage title={tr("Appearance")} onBack={onBack}>
      <h3 className="section-title">{tr("Color theme")}</h3>
      <div className="card">
        <div className="chat-bg space-y-2 p-4">
          <div className="flex justify-end">
            <span className="text-msg rounded-2xl rounded-br-md bg-bubble-out px-3 py-1.5 shadow-sm dark:bg-bubble-outdark">
              {tr("Good morning! 👋")} <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-emerald-700/80 dark:text-sky-200/70">09:18 <Ticks read className="text-brand-500 dark:text-sky-300" /></span>
            </span>
          </div>
          <div className="flex">
            <span className="text-msg max-w-[80%] rounded-2xl rounded-bl-md bg-bubble-in px-3 py-1.5 shadow-sm dark:bg-bubble-indark">
              <span className="mb-1 block rounded-md border-l-[3px] border-brand-500 bg-brand-500/10 px-2 py-0.5 text-sm">
                <span className="block font-medium text-brand-600 dark:text-brand-400">{tr("You")}</span>{tr("Good morning! 👋")}
              </span>
              {tr("Do you know what time it is?")} <span className="ml-1 text-[11px] text-slate-400">09:20</span>
            </span>
          </div>
          <div className="flex justify-end">
            <span className="text-msg rounded-2xl rounded-br-md bg-bubble-out px-3 py-1.5 shadow-sm dark:bg-bubble-outdark">
              {tr("It's morning in Tokyo 😎")} <span className="ml-1 text-[11px] text-emerald-700/80 dark:text-sky-200/70">09:22</span>
            </span>
          </div>
        </div>
        <div className="scroll-thin flex gap-3 overflow-x-auto px-4 pt-4">
          {COLOR_THEMES.map((t) => (
            <button key={t.id} onClick={() => s.set('colorTheme', t.id)} aria-label={`Theme ${t.name}`}
              className="flex w-24 shrink-0 flex-col items-center gap-1">
              <span className={`block w-full rounded-2xl border-2 p-0.5 ${s.colorTheme === t.id ? 'border-brand-500' : 'border-transparent'}`}>
                {themePreview(t.id)}
              </span>
              <span className={`text-xs ${s.colorTheme === t.id ? 'font-medium text-brand-500' : 'text-slate-500'}`}>{t.name}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 px-4 py-4">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              onClick={() => s.set('accent', a.id)}
              aria-label={a.name}
              title={a.name}
              className={`h-10 w-10 rounded-full transition ${s.accent === a.id ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-night-700' : ''}`}
              style={{ background: `rgb(${a.shades[500]})`, ['--tw-ring-color' as string]: `rgb(${a.shades[500]})` }}
            />
          ))}
        </div>
      </div>

      <Section>
        <ToggleRow label={tr("Dark Mode")} checked={theme === 'dark'} onChange={(v) => setTheme(v ? 'dark' : 'light')} />
        <ToggleRow label={tr("Bubble Mode")} checked={s.bubbleMode} onChange={(v) => s.set('bubbleMode', v)} />
        {me && (
          <Row label={tr("Your Name Color")} onClick={() => setSub('namecolor')}
            value={<span className="inline-block h-6 w-6 rounded-full" style={{ background: nameColor(me.id, me.name_color) }} />} />
        )}
      </Section>

      <Section title={tr("Chat wallpaper")}>
        <div className="grid grid-cols-4 gap-3 p-4">
          {WALLPAPERS.map((w) => (
            <button key={w.id} onClick={() => s.set('wallpaper', w.id)} className="text-center">
              <span
                data-preview={w.id}
                className={`wallpaper-preview block h-20 rounded-xl border-2 ${s.wallpaper === w.id ? 'border-brand-500' : 'border-transparent'}`}
              />
              <span className={`mt-1 block text-xs ${s.wallpaper === w.id ? 'text-brand-500' : 'text-slate-500'}`}>{w.name}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title={tr("Text size")}>
        <div className="flex items-center gap-4 px-4 py-4">
          <span className="text-sm">A</span>
          <div className="relative flex-1">
            <input type="range" min={13} max={20} step={1} value={s.textSize} onChange={(e) => s.set('textSize', Number(e.target.value))}
              className="w-full accent-[rgb(var(--brand-500))]" aria-label={tr("Message text size")} list="text-size-ticks" />
            <datalist id="text-size-ticks">{[13, 14, 15, 16, 17, 18, 19, 20].map((v) => <option key={v} value={v} />)}</datalist>
          </div>
          <span className="text-xl">A</span>
          <span className="w-10 text-right text-sm text-slate-500">{s.textSize}{tr("px")}</span>
        </div>
        <Row label={tr("Font")} value={FONTS.find((f) => f.id === s.font)?.name} onClick={() => setSub('font')} />
      </Section>

      <Section title={tr("Auto-Night Mode")}>
        <Row label={tr("Auto-Night Mode")} onClick={() => setSub('autonight')}
          value={s.autoNight === 'off' ? tr("Disabled") : s.autoNight === 'system' ? tr("System") : tr("Scheduled")} />
      </Section>

      <Section title={tr("App icon")} footer={tr("Changes the icon of the browser tab.")}>
        <div className="grid grid-cols-6 gap-3 p-4">
          {APP_ICONS.map((i) => (
            <button key={i.id} title={i.name} aria-label={`App icon ${i.name}`} onClick={() => s.set('appIcon', i.id)}
              className={`rounded-2xl p-1 ${s.appIcon === i.id ? 'ring-2 ring-brand-500' : ''}`}>
              <img src={`data:image/svg+xml,${encodeURIComponent(appIconSvg(i.id))}`} alt={i.name} className="h-full w-full" />
            </button>
          ))}
        </div>
      </Section>
    </SettingsPage>
  )
}
