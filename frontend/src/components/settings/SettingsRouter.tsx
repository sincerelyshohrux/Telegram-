import { useUiStore } from '../../store/ui'
import { FolderEditPage, FoldersPage } from './FolderPages'
import { AppearancePage, GeneralPage, NotificationsPage } from './PreferencePages'
import { LanguagePage } from './LanguagePage'
import { BlockedPage, PrivacyPage, SessionsPage, TwoStepPage } from './PrivacyPages'
import { ProfileEditPage, ProfilePage } from './ProfilePages'
import { StickersPage } from './StickersPage'
import { StoragePage } from './StoragePage'

/** Shows the settings page chosen in the left panel. */
export default function SettingsRouter() {
  const page = useUiStore((s) => s.settingsPage)
  const openSettings = useUiStore((s) => s.openSettings)
  if (!page) return null

  const close = () => openSettings(null)
  switch (page) {
    case 'profile':
      return <ProfilePage onBack={close} />
    case 'profile-edit':
      return <ProfileEditPage onBack={() => openSettings('profile')} />
    case 'general':
      return <GeneralPage onBack={close} />
    case 'notifications':
      return <NotificationsPage onBack={close} />
    case 'privacy':
      return <PrivacyPage onBack={close} />
    case 'language':
      return <LanguagePage onBack={() => openSettings(null)} />
    case 'two-step':
      return <TwoStepPage onBack={() => openSettings('privacy')} />
    case 'blocked':
      return <BlockedPage onBack={() => openSettings('privacy')} />
    case 'sessions':
      return <SessionsPage onBack={close} />
    case 'appearance':
      return <AppearancePage onBack={close} />
    case 'stickers':
      return <StickersPage onBack={close} />
    case 'storage':
      return <StoragePage onBack={close} />
    case 'folders':
      return <FoldersPage onBack={close} />
    case 'folder-new':
      return <FolderEditPage key="new" folderId={null} onBack={() => openSettings('folders')} />
    default: {
      const id = Number(page.replace('folder-', ''))
      return <FolderEditPage key={id} folderId={id} onBack={() => openSettings('folders')} />
    }
  }
}
