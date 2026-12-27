import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError, type User } from './api'

type Mode = 'login' | 'register'

export function AuthPage({
  mode,
  onAuthed,
}: {
  mode: Mode
  onAuthed: (user: User) => void
}) {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const call = mode === 'login' ? api.login : api.register
      const authedUser = await call(email, password)
      onAuthed(authedUser)
      navigate('/', { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-shell">
      <header className="public-header">
        <div className="public-header-inner">
          <Link to="/" rel="home" className="brand" aria-label="Ask Harder home">
            <img
              src="/logo-horizontal-light.svg"
              alt="Ask Harder"
              className="brand-logo"
            />
          </Link>
          <nav className="public-nav" aria-label="Public">
            <Link to="/sample">Sample report</Link>
            <Link to="/methodology">Methodology</Link>
            <Link to="/" className="public-nav-action">
              Back to home
            </Link>
          </nav>
        </div>
      </header>

      <main className="auth-page-main">
        <section className="auth-card" aria-labelledby="auth-heading">
          <h1 id="auth-heading" className="auth-card-title">
            {mode === 'login' ? 'Sign in to Ask Harder' : 'Create your account'}
          </h1>
          <p className="auth-card-sub">
            {mode === 'login'
              ? 'Return to your interview history, reports, and skill tracking.'
              : 'Free account with a daily interview allowance. No card required.'}
          </p>

          <nav className="mode-switch" aria-label="Account mode">
            <Link
              to="/register"
              className={mode === 'register' ? 'active' : ''}
              onClick={() => setError(null)}
            >
              Register
            </Link>
            <Link
              to="/login"
              className={mode === 'login' ? 'active' : ''}
              onClick={() => setError(null)}
            >
              Sign in
            </Link>
          </nav>

          <form onSubmit={submit}>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                autoFocus
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                minLength={mode === 'register' ? 8 : undefined}
                required
              />
              {mode === 'register' && (
                <span className="field-hint">At least 8 characters</span>
              )}
            </label>

            {error && <p className="error">{error}</p>}

            <button type="submit" className="ts-button" disabled={busy}>
              <span>
                {busy
                  ? mode === 'login'
                    ? 'Signing in…'
                    : 'Creating account…'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </span>
            </button>
          </form>

          <p className="auth-card-footer">
            Want to see what a report looks like first?{' '}
            <Link to="/sample" className="landing-link">
              Read the sample report
            </Link>
            .
          </p>
        </section>
      </main>
    </div>
  )
}
