import { useEffect, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import {
  api,
  ApiError,
  MAX_RESUME_CHARS,
  type InterviewSummary,
  type Quota,
  type Skill,
} from './api'
import { formatTag } from './formatTag'
import type { LayoutContext } from './Layout'
import { LoadingState } from './LoadingState'
import { SCORE_MAX } from './scoring'

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

type Stats = {
  interviews: InterviewSummary[]
  skills: Skill[]
  quota: Quota
}

function StatsLedger({ interviews, skills, quota }: Stats) {
  const completed = interviews.filter((i) => i.status === 'complete')
  const scored = interviews.filter((i) => i.overall_score !== null)
  const overallAverage =
    scored.length > 0
      ? Math.round(
          scored.reduce((sum, i) => sum + (i.overall_score as number), 0) /
            scored.length,
        ) +
        ' / ' +
        SCORE_MAX
      : '—'
  const judgedAnswers = skills.reduce(
    (sum, skill) => sum + skill.evaluation_count,
    0,
  )
  // skills arrive weakest-first from the API
  const weakest = skills[0]
  const strongest = skills.length > 1 ? skills[skills.length - 1] : null

  return (
    <dl className="rail-ledger">
      <div className="rail-row">
        <dt>Interviews left today</dt>
        <dd>
          <strong>
            {quota.remaining} of {quota.limit}
          </strong>
        </dd>
      </div>
      <div className="rail-row">
        <dt>Interviews taken</dt>
        <dd>
          <strong>{interviews.length}</strong> ({completed.length} completed)
        </dd>
      </div>
      <div className="rail-row">
        <dt>Overall average</dt>
        <dd>
          <strong>{overallAverage}</strong>
        </dd>
      </div>
      <div className="rail-row">
        <dt>Judged answers</dt>
        <dd>
          <strong>{judgedAnswers}</strong>
        </dd>
      </div>
      <div className="rail-row">
        <dt>Weakest skill</dt>
        <dd>
          <strong>{weakest ? formatTag(weakest.tag) : '—'}</strong>
        </dd>
      </div>
      <div className="rail-row">
        <dt>Strongest skill</dt>
        <dd>
          <strong>{strongest ? formatTag(strongest.tag) : '—'}</strong>
        </dd>
      </div>
    </dl>
  )
}

function ResumeEditor({ initial }: { initial: string }) {
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const user = await api.saveResume(text)
      setText(user.resume_text ?? '')
      setSavedAt(Date.now())
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not save the resume',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="workspace-card">
      <h2>Saved resume</h2>
      <p className="profile-danger-warning">
        Prefilled into every new interview so questions can probe claims from
        your background. Leave blank and save to clear.
      </p>
      <label className="resume-label">
        Resume highlights
        <textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setSavedAt(null)
          }}
          rows={7}
          maxLength={MAX_RESUME_CHARS}
          placeholder="Paste resume highlights — claims an interviewer could probe."
        />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="report-actions">
        <button
          type="button"
          className="ts-button"
          onClick={save}
          disabled={saving}
        >
          <span>{saving ? 'Saving…' : 'Save resume'}</span>
        </button>
        {savedAt !== null && <p className="quota-line">Saved.</p>}
      </div>
    </section>
  )
}

function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function deleteAccount() {
    setDeleting(true)
    setError(null)
    try {
      await api.deleteMe()
      onDeleted()
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not delete the account',
      )
      setDeleting(false)
    }
  }

  return (
    <section className="workspace-card profile-danger">
      <h2>Delete account</h2>
      <p className="profile-danger-warning">
        Permanently deletes your account, interviews, reports, and skill
        history. This cannot be undone.
      </p>
      {error && <p className="error">{error}</p>}
      {confirming ? (
        <div className="report-actions">
          <button
            type="button"
            className="danger-button"
            onClick={deleteAccount}
            disabled={deleting}
          >
            {deleting ? 'Deleting…' : 'Yes, delete account'}
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => setConfirming(false)}
            disabled={deleting}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="danger-button"
          onClick={() => setConfirming(true)}
        >
          Delete account
        </button>
      )}
    </section>
  )
}

export function ProfilePage() {
  const { user, onLogout } = useOutletContext<LayoutContext>()
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([api.listInterviews(), api.getSkills(), api.getQuota()])
      .then(([interviewsData, skillsData, quota]) =>
        setStats({
          interviews: interviewsData.interviews,
          skills: skillsData.skills,
          quota,
        }),
      )
      .catch((err) =>
        setError(
          err instanceof ApiError ? err.message : 'Could not load profile',
        ),
      )
  }, [])

  return (
    <main className="workspace-page ts-spotlight profile-workspace">
      <h1 className="title">Profile</h1>

      <div className="scope workspace-scope">
        <span className="scope-pill">
          {user.email} · joined {formatDate(user.created_at)}
        </span>
      </div>

      <div className="work">
        <ResumeEditor initial={user.resume_text ?? ''} />
        <DeleteAccount onDeleted={onLogout} />
      </div>

      <aside className="detail workspace-rail" aria-label="Account summary">
        <section className="workspace-rail-card">
          <h2>Account summary</h2>
          {error && <p className="error">{error}</p>}
          {!error &&
            (stats ? (
              <StatsLedger
                interviews={stats.interviews}
                skills={stats.skills}
                quota={stats.quota}
              />
            ) : (
              <LoadingState label="Loading stats…" />
            ))}
          <div className="report-actions profile-rail-links">
            <Link to="/interviews" className="secondary-button">
              Interview history
            </Link>
            <Link to="/skills" className="secondary-button">
              Skill tracking
            </Link>
          </div>
        </section>
      </aside>
    </main>
  )
}
