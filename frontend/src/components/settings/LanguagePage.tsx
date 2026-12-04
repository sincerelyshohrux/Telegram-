import { currentLanguage, LANGUAGES, setLanguage, tr } from '../../i18n'
import { RadioRow, Section, SettingsPage } from './ui'

/** Interface language (the app reloads to switch). */
export function LanguagePage({ onBack }: { onBack: () => void }) {
  const current = currentLanguage()
  return (
    <SettingsPage title="Language" onBack={onBack}>
      <Section title="Interface language" footer={tr('Message translation has its own setting in General Settings.')}>
        {LANGUAGES.map((l) => (
          <RadioRow key={l.code} label={l.name} sub={l.code === 'en' ? undefined : l.english} checked={current === l.code}
            onSelect={() => current !== l.code && setLanguage(l.code)} />
        ))}
      </Section>
    </SettingsPage>
  )
}
