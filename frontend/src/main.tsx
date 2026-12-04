import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { registerMediaCache } from './utils/mediaCache'
import { captureInstallPrompt } from './utils/install'
import { loadLanguage } from './i18n'
import { useAuthStore } from './store/auth'
import { setSecretUser } from './utils/secret'

registerMediaCache()
captureInstallPrompt()
// Secret-chat keys are per account on this device
setSecretUser(useAuthStore.getState().user?.id ?? null)
useAuthStore.subscribe((s) => setSecretUser(s.user?.id ?? null))

// The interface language is loaded before the first render
void loadLanguage().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  )
})
