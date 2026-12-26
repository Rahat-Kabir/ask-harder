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
import { Layout } from './Layout'
import { MethodologyPage } from './MethodologyPage'
import { ProfilePage } from './ProfilePage'
import { ReportPage } from './ReportPage'
import { SampleReportPage } from './SampleReportPage'
import { SharedReportPage } from './SharedReportPage'
import { LoadingState } from './LoadingState'
import { SkillDetailPage } from './SkillDetailPage'
import { SkillsPage } from './SkillsPage'

type AuthState = 'checking' | { user: User } | 'anonymous'

// Page-specific browser-tab titles so multiple open tabs are distinguishable.
// Keyed by route; dynamic pages (report, skill detail) get a generic label —
// the data they show isn't loaded at routing time.
function titleForPath(pathname: string): string {
  const exact: Record<string, string> = {
    '/': 'ask-harder',
    '/interviews': 'History · ask-harder',
    '/interviews/new': 'New interview · ask-harder',
    '/skills': 'Skills · ask-harder',
    '/profile': 'Profile · ask-harder',
    '/methodology': 'Methodology · ask-harder',
    '/sample': 'Sample report · ask-harder',
  }
  if (exact[pathname]) return exact[pathname]
  if (pathname.startsWith('/r/')) return 'Shared report · ask-harder'
  if (pathname.endsWith('/report')) return 'Report · ask-harder'
  if (pathname.startsWith('/skills/')) return 'Skill · ask-harder'
  if (pathname.startsWith('/interviews/')) return 'Interview · ask-harder'
  return 'ask-harder'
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
          <Route
            path="*"
            element={<AuthPage onAuthed={(user) => setAuth({ user })} />}
          />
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
