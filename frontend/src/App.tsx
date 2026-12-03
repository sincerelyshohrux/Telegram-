import { useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import Auth from './pages/Auth'
import Main from './pages/Main'
import QrApprove from './pages/QrApprove'
import { useAuthStore } from './store/auth'
import Spinner from './components/Spinner'

const NEXT_KEY = 'chatgram-next'

function Protected({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status)
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'guest') {
    // Come back here after logging in (e.g. a scanned QR link)
    if (location.pathname !== '/') sessionStorage.setItem(NEXT_KEY, location.pathname + location.search)
    return <Navigate to="/login" replace />
  }
  return <>{children}</>
}

function GuestOnly({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status)
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'authenticated') {
    const next = sessionStorage.getItem(NEXT_KEY)
    sessionStorage.removeItem(NEXT_KEY)
    return <Navigate to={next && next.startsWith('/') ? next : '/'} replace />
  }
  return <>{children}</>
}

function FullScreenLoader() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner className="h-8 w-8 text-brand-500" />
    </div>
  )
}

export default function App() {
  const init = useAuthStore((s) => s.init)
  useEffect(() => {
    void init()
  }, [init])

  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><Auth /></GuestOnly>} />
      <Route path="/" element={<Protected><Main /></Protected>} />
      <Route path="/c/:chatId" element={<Protected><Main /></Protected>} />
      <Route path="/join/:username" element={<Protected><Main /></Protected>} />
      <Route path="/invite/:invite" element={<Protected><Main /></Protected>} />
      <Route path="/qr-login" element={<Protected><QrApprove /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
