import { useEffect, useState } from 'react'
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import { api, type User } from './api'
import { AuthPage } from './AuthPage'
import { HistoryPage } from './HistoryPage'
import { Home } from './Home'
import { IntakePage } from './IntakePage'
import { InterviewPage } from './InterviewPage'
import { LandingPage } from './LandingPage'
import { Layout } from './Layout'
import { LoadingState } from './LoadingState'
import { MethodologyPage } from './MethodologyPage'
import { ProfilePage } from './ProfilePage'
import { ReportPage } from './ReportPage'
import { SampleReportPage } from './SampleReportPage'
import { SharedReportPage } from './SharedReportPage'
import { SkillDetailPage } from './SkillDetailPage'
import { SkillsPage } from './SkillsPage'

type AuthState = 'checking' | { user: User } | 'anonymous'

// Page-specific browser-tab titles so multiple open tabs are distinguishable.
// Keyed by route; dynamic pages (report, skill detail) get a generic label —
// the data they show isn't loaded at routing time.
function titleForPath(pathname: string): string {
  const exact: Record<string, string> = {
    '/': 'Ask Harder',
    '/login': 'Sign in · Ask Harder',
    '/register': 'Create account · Ask Harder',
    '/interviews': 'History · Ask Harder',
    '/interviews/new': 'New interview · Ask Harder',
    '/skills': 'Skills · Ask Harder',
    '/profile': 'Profile · Ask Harder',
    '/methodology': 'Methodology · Ask Harder',
    '/sample': 'Sample report · Ask Harder',
  }
  if (exact[pathname]) return exact[pathname]
  if (pathname.startsWith('/r/')) return 'Shared report · Ask Harder'
  if (pathname.endsWith('/report')) return 'Report · Ask Harder'
  if (pathname.startsWith('/skills/')) return 'Skill · Ask Harder'
  if (pathname.startsWith('/interviews/')) return 'Interview · Ask Harder'
  return 'Ask Harder'
}

function TitleSync() {
  const { pathname } = useLocation()
  useEffect(() => {
    document.title = titleForPath(pathname)
  }, [pathname])
  return null
}

export default function App() {
  const [auth, setAuth] = useState<AuthState>('checking')

  useEffect(() => {
    api
      .me()
      .then((user) => setAuth({ user }))
      .catch(() => setAuth('anonymous'))
  }, [])

  if (auth === 'checking') {
    return (
      <div className="app-loading">
        <LoadingState label="Checking session…" />
      </div>
    )
  }

  return (
    <BrowserRouter>
      <TitleSync />
      <Routes>
        {/* public — the eval results, sample report, and shared reports need no account */}
        <Route path="methodology" element={<MethodologyPage />} />
        <Route path="sample" element={<SampleReportPage />} />
        <Route path="r/:token" element={<SharedReportPage />} />
        {auth === 'anonymous' ? (
          <>
            <Route index element={<LandingPage />} />
            <Route
              path="login"
              element={
                <AuthPage
                  mode="login"
                  onAuthed={(user) => setAuth({ user })}
                />
              }
            />
            <Route
              path="register"
              element={
                <AuthPage
                  mode="register"
                  onAuthed={(user) => setAuth({ user })}
                />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </>
        ) : (
          <Route
            element={
              <Layout user={auth.user} onLogout={() => setAuth('anonymous')} />
            }
          >
            <Route index element={<Home />} />
            <Route path="interviews" element={<HistoryPage />} />
            <Route path="interviews/new" element={<IntakePage />} />
            <Route path="interviews/:id" element={<InterviewPage />} />
            <Route path="interviews/:id/report" element={<ReportPage />} />
            <Route path="skills" element={<SkillsPage />} />
            {/* splat, not :tag — tags contain slashes (databases/indexing) */}
            <Route path="skills/*" element={<SkillDetailPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </BrowserRouter>
  )
}
