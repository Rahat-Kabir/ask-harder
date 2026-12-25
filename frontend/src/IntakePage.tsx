import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  api,
  ApiError,
  MAX_JD_CHARS,
  MAX_RESUME_CHARS,
  type Quota,
  type SessionType,
} from './api'
import { SAMPLE_JOB_DESCRIPTIONS } from './sampleJobDescriptions'

const SESSION_OPTIONS: {
  value: SessionType
  title: string
  questions: number
  minutes: number
  pitch: string
}[] = [
  {
    value: 'screen',
    title: 'Screen',
    questions: 3,
    minutes: 15,
    pitch: 'A fast gut-check before you invest real time',
  },
  {
    value: 'round',
    title: 'Round',
    questions: 5,
    minutes: 30,
    pitch: 'One realistic interview round — the default',
  },
  {
    value: 'full_loop',
    title: 'Full loop',
    questions: 7,
    minutes: 60,
    pitch: 'The full gauntlet before the real thing',
  },
]

export function IntakePage() {
  const navigate = useNavigate()
  const [jdText, setJdText] = useState('')
  const [resumeText, setResumeText] = useState('')
  const [sessionType, setSessionType] = useState<SessionType>('round')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [statusLine, setStatusLine] = useState<string | null>(null)
  const [quota, setQuota] = useState<Quota | null>(null)

  useEffect(() => {
    // quota display is best-effort; creating still enforces server-side
    api.getQuota().then(setQuota).catch(() => setQuota(null))
    // prefill the saved resume — only into an untouched field
    api
      .me()
      .then((user) => {
        const saved = user.resume_text
        if (saved) setResumeText((current) => current || saved)
      })
      .catch(() => undefined)
  }, [])

  const quotaSpent = quota !== null && quota.remaining === 0
  const siteCapReached = quota?.site_cap_reached === true

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setStatusLine(null)
    try {
      const created = await api.createInterview({
        jd_text: jdText,
        resume_text: resumeText.trim() || undefined,
        session_type: sessionType,
      })
      if (created.status === 'preparing') {
        setStatusLine('Tailoring questions to the job description…')
        await api.waitUntilInterviewReady(created.id)
      }
      navigate(`/interviews/${created.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page intake-page">
      <h1>Paste the job description</h1>
      <p className="lede">
        We&apos;ll build a mock interview from the role requirements.
      </p>

      <form className="intake-form" onSubmit={submit}>
        <div className="sample-jds" role="group" aria-label="Sample job descriptions">
          <span className="sample-jds-label">No JD handy? Try a sample:</span>
          {SAMPLE_JOB_DESCRIPTIONS.map((sampleJobDescription) => (
            <button
              key={sampleJobDescription.label}
              type="button"
              className="sample-jd-button"
              onClick={() => setJdText(sampleJobDescription.jdText)}
            >
              {sampleJobDescription.label}
            </button>
          ))}
        </div>

        <label>
          Job description
          <textarea
            value={jdText}
            onChange={(event) => setJdText(event.target.value)}
            rows={10}
            maxLength={MAX_JD_CHARS}
            placeholder="Backend Engineer — Python, FastAPI, Postgres…"
            required
          />
        </label>

        <label>
          Resume (optional)
          <textarea
            value={resumeText}
            onChange={(event) => setResumeText(event.target.value)}
            rows={5}
            maxLength={MAX_RESUME_CHARS}
            placeholder="Paste resume highlights — claims we can probe in the interview."
          />
        </label>

        <fieldset className="session-picker">
          <legend>Session</legend>
          <div className="session-options">
            {SESSION_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={
                  sessionType === option.value
                    ? 'session-card selected'
                    : 'session-card'
                }
              >
                <input
                  type="radio"
                  name="session_type"
                  value={option.value}
                  checked={sessionType === option.value}
                  onChange={() => setSessionType(option.value)}
                />
                <span className="session-card-title">{option.title}</span>
                <span className="session-card-meta">
                  {option.questions} core questions · ~{option.minutes} min
                </span>
                <span className="session-card-pitch">{option.pitch}</span>
              </label>
            ))}
          </div>
          <p className="session-note">
            The interviewer may dig in with up to two follow-ups per question, so
            expect to go a little deeper than the number suggests.
          </p>
        </fieldset>

        {error && <p className="error">{error}</p>}

        {statusLine && (
          <p className="status-line lede" role="status">
            {statusLine}
          </p>
        )}

        {siteCapReached && (
          <p className="site-cap-banner" role="status">
            Today&apos;s site-wide interview cap has been reached — resets at
            midnight UTC.{' '}
            <Link to="/sample">Inspect a full sample report →</Link>
          </p>
        )}

        {quota && !siteCapReached && (
          <p className="quota-line">
            {quotaSpent
              ? 'Daily limit reached — resets at midnight UTC.'
              : `${quota.remaining} of ${quota.limit} interviews left today`}
          </p>
        )}

        <button
          type="submit"
          className="primary-button"
          disabled={busy || quotaSpent || siteCapReached}
        >
          {busy ? 'Building your interview…' : 'Create interview'}
        </button>
      </form>
    </main>
  )
}
