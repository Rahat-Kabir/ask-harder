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
    pitch: 'Quick readiness check before investing a full hour',
  },
  {
    value: 'round',
    title: 'Round',
    questions: 5,
    minutes: 30,
    pitch: 'One standard technical round (default)',
  },
  {
    value: 'full_loop',
    title: 'Full loop',
    questions: 7,
    minutes: 60,
    pitch: 'Full multi-area interview across all question types',
  },
]

export function IntakePage() {
  const navigate = useNavigate()
  const [jdText, setJdText] = useState('')
  const [selectedSampleLabel, setSelectedSampleLabel] = useState<string | null>(
    null,
  )
  const [resumeText, setResumeText] = useState('')
  const [prefilledResume, setPrefilledResume] = useState(false)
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
        if (saved) {
          setResumeText((current) => {
            if (current) return current
            setPrefilledResume(true)
            return saved
          })
        }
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
    <main className="workspace-page intake-workspace">
      <form className="ts-spotlight intake-spotlight-form" onSubmit={submit}>
        <h1 className="title">New interview</h1>

        <div className="scope workspace-scope">
          {quota && !siteCapReached && (
            <span className="scope-pill">
              {quotaSpent
                ? 'Daily limit reached · resets 00:00 UTC'
                : `${quota.remaining} of ${quota.limit} interviews left today`}
            </span>
          )}
          {siteCapReached && (
            <span className="scope-pill scope-pill-warn">
              Site daily cap reached · resets 00:00 UTC
            </span>
          )}
        </div>

        <div className="work intake-fields">
          <div
            className="sample-jds"
            role="group"
            aria-label="Sample job descriptions"
          >
            <span className="sample-jds-label">No JD handy? Load a sample:</span>
            {SAMPLE_JOB_DESCRIPTIONS.map((sampleJobDescription) => (
              <button
                key={sampleJobDescription.label}
                type="button"
                className={
                  selectedSampleLabel === sampleJobDescription.label
                    ? 'sample-jd-button active'
                    : 'sample-jd-button'
                }
                onClick={() => {
                  setJdText(sampleJobDescription.jdText)
                  setSelectedSampleLabel(sampleJobDescription.label)
                }}
              >
                {sampleJobDescription.label}
              </button>
            ))}
          </div>

          <label>
            Job description
            <textarea
              value={jdText}
              onChange={(event) => {
                setJdText(event.target.value)
                setSelectedSampleLabel(null)
              }}
              rows={11}
              maxLength={MAX_JD_CHARS}
              placeholder="Paste the role summary, responsibilities, and required stack…"
              required
            />
          </label>

          <label>
            Resume (optional)
            <textarea
              value={resumeText}
              onChange={(event) => {
                setResumeText(event.target.value)
                setPrefilledResume(false)
              }}
              rows={5}
              maxLength={MAX_RESUME_CHARS}
              placeholder="Paste resume highlights — claims the interviewer can probe."
            />
            {prefilledResume && (
              <span className="field-hint">
                Prefilled from your saved profile resume.
              </span>
            )}
          </label>
        </div>

        <aside className="detail intake-sidebar" aria-label="Session settings">
          <fieldset className="session-picker">
            <legend>Session length</legend>
            <div className="session-options-vertical">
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
                  <span className="session-card-head">
                    <span className="session-card-title">{option.title}</span>
                    <span className="session-card-meta">
                      {option.questions} core · ~{option.minutes} min
                    </span>
                  </span>
                  <span className="session-card-pitch">{option.pitch}</span>
                </label>
              ))}
            </div>
            <p className="session-note">
              Up to two follow-up probes per question when an answer stays vague.
              You will confirm the parsed role, seniority, and stack before the
              timer starts.
            </p>
          </fieldset>

          {siteCapReached && (
            <p className="site-cap-banner" role="status">
              Today&apos;s site-wide interview cap has been reached and resets at
              midnight UTC.{' '}
              <Link to="/sample">Read the sample report</Link>.
            </p>
          )}
        </aside>

        <div className="actions intake-actions">
          {error && <p className="error intake-feedback">{error}</p>}

          {statusLine && (
            <p className="status-line lede intake-feedback" role="status">
              {statusLine}
            </p>
          )}

          <button
            type="submit"
            className="ts-button"
            disabled={busy || quotaSpent || siteCapReached}
          >
            <span>
              {busy ? 'Building interview…' : 'Create interview'}
            </span>
          </button>

          <Link to="/" className="secondary-button">
            Cancel
          </Link>

          {quota && !siteCapReached && (
            <span className="quota-inline">
              {quotaSpent
                ? 'Daily limit reached — resets at 00:00 UTC.'
                : `${quota.remaining} of ${quota.limit} left today`}
            </span>
          )}
        </div>
      </form>
    </main>
  )
}
