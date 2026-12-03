import { useState } from 'react'
import { useSettings } from '../../store/settings'
import { useUiStore } from '../../store/ui'
import { ACCENTS, WALLPAPERS } from '../../utils/theme'
import { notificationsSupported, playMessageSound } from '../../utils/notify'
import { Ticks } from '../Icons'
import { RadioRow, Row, Section, SettingsPage, ToggleRow } from './ui'

export function GeneralPage({ onBack }: { onBack: () => void }) {
  const s = useSettings()
  return (
    <SettingsPage title="General Settings" onBack={onBack}>
      <Section title="Keyboard">
        <RadioRow label="Send with Enter" sub="Shift+Enter for a new line" checked={s.sendWithEnter} onSelect={() => s.set('sendWithEnter', true)} />
        <RadioRow label="Send with Ctrl+Enter" sub="Enter for a new line (⌘+Enter on Mac)" checked={!s.sendWithEnter} onSelect={() => s.set('sendWithEnter', false)} />
      </Section>
      <Section title="Emoji">
        <ToggleRow label="Large Emoji" sub="Show messages with only a few emoji in a big size" checked={s.largeEmoji} onChange={(v) => s.set('largeEmoji', v)} />
      </Section>
      <Section title="Shortcuts" footer="These work anywhere in the app.">
        <Row label="Search chats" value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">⌘/Ctrl + K</kbd>} />
        <Row label="Edit your last message" value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">↑</kbd>} />
        <Row label="Cancel reply / edit" value={<kbd className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-night-600">Esc</kbd>} />
      </Section>
    </SettingsPage>
  )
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

  return (
    <SettingsPage title="Notifications" onBack={onBack}>
      {permission !== 'granted' && (
        <div className="card mt-4">
          <div className="px-4 py-3">
            <p className="flex items-center gap-2 font-medium">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs text-white">!</span>
              Allow Notifications
            </p>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {permission === 'unsupported'
                ? "This browser doesn't support notifications."
                : permission === 'denied'
                  ? 'Notifications are blocked. Allow them for this site in your browser settings.'
                  : "Don't miss important messages from your family and friends."}
            </p>
          </div>
          {permission === 'default' && (
            <button className="w-full border-t border-slate-100 px-4 py-3 text-left text-brand-500 hover:bg-slate-50 dark:border-night-600 dark:hover:bg-night-600/60" onClick={ask}>
              Allow in browser
            </button>
          )}
        </div>
      )}

      <Section title="Message notifications">
        <ToggleRow label="Private Chats" checked={s.notifyPrivate} onChange={(v) => s.set('notifyPrivate', v)} />
        <ToggleRow label="Group Chats" checked={s.notifyGroups} onChange={(v) => s.set('notifyGroups', v)} />
      </Section>

      <Section
        title="On this device"
        footer="These settings apply only to this browser. Notifications appear when Chatgram is in the background or another chat is open."
      >
        <ToggleRow label="Notifications" checked={s.notifications} onChange={(v) => s.set('notifications', v)} />
        <ToggleRow label="Show Message Text" checked={s.showMessageText} onChange={(v) => s.set('showMessageText', v)} />
        <ToggleRow label="Sound" checked={s.sound} onChange={(v) => s.set('sound', v)} />
        <Row label="Play test sound" onClick={() => playMessageSound()} chevron={false} />
      </Section>
    </SettingsPage>
  )
}

export function AppearancePage({ onBack }: { onBack: () => void }) {
  const s = useSettings()
  const { theme, setTheme } = useUiStore()

  return (
    <SettingsPage title="Appearance" onBack={onBack}>
      <h3 className="section-title">Color theme</h3>
      <div className="card">
        <div className="chat-bg space-y-2 p-4">
          <div className="flex justify-end">
            <span className="text-msg rounded-2xl rounded-br-md bg-bubble-out px-3 py-1.5 shadow-sm dark:bg-bubble-outdark">
              Good morning! 👋 <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-emerald-700/80 dark:text-sky-200/70">09:18 <Ticks read className="text-brand-500 dark:text-sky-300" /></span>
            </span>
          </div>
          <div className="flex">
            <span className="text-msg max-w-[80%] rounded-2xl rounded-bl-md bg-bubble-in px-3 py-1.5 shadow-sm dark:bg-bubble-indark">
              <span className="mb-1 block rounded-md border-l-[3px] border-brand-500 bg-brand-500/10 px-2 py-0.5 text-sm">
                <span className="block font-medium text-brand-600 dark:text-brand-400">You</span>Good morning! 👋
              </span>
              Do you know what time it is? <span className="ml-1 text-[11px] text-slate-400">09:20</span>
            </span>
          </div>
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
        <ToggleRow label="Dark Mode" checked={theme === 'dark'} onChange={(v) => setTheme(v ? 'dark' : 'light')} />
      </Section>

      <Section title="Chat wallpaper">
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

      <Section title="Text size">
        <div className="flex items-center gap-4 px-4 py-4">
          <span className="text-sm">A</span>
          <input type="range" min={13} max={20} step={1} value={s.textSize} onChange={(e) => s.set('textSize', Number(e.target.value))}
            className="flex-1 accent-[rgb(var(--brand-500))]" aria-label="Message text size" />
          <span className="text-xl">A</span>
          <span className="w-10 text-right text-sm text-slate-500">{s.textSize}px</span>
        </div>
      </Section>
    </SettingsPage>
  )
}
