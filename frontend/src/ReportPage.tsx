import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  api,
  ApiError,
  type PreviousAttempt,
  type Report,
  type Verdict,
} from './api'
import { formatTag } from './formatTag'
import { LoadingState } from './LoadingState'
import {
  RecoveryPlan,
  ReportHeader,
  ReportQuestionCard,
  ReportScorecard,
  VerdictBanner,
} from './ReportSections'
import { overallOf, SCORE_MAX } from './scoring'
import { useDrill } from './useDrill'

// the lowest-scoring question's first tag — what to work on next
function weakestArea(
  questions: Report['questions'],
): { tag: string; score: number } | null {
  let weakest: Report['questions'][0] | null = null
  for (const question of questions) {
    if (question.tags.length === 0) continue
    if (
      weakest === null ||
      overallOf(question.evaluation.scores) <
        overallOf(weakest.evaluation.scores)
    ) {
      weakest = question
    }
  }
  if (!weakest) return null
  return { tag: weakest.tags[0], score: overallOf(weakest.evaluation.scores) }
}

function ShareReport({
  interviewId,
  initialShareToken,
}: {
  interviewId: string
  initialShareToken: string | null
}) {
  const [shareToken, setShareToken] = useState<string | null>(initialShareToken)
  const [working, setWorking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [shareError, setShareError] = useState<string | null>(null)

  const shareUrl = shareToken
    ? `${window.location.origin}/r/${shareToken}`
    : null

  async function copyShareUrl(urlToCopy: string) {
    try {
      await navigator.clipboard.writeText(urlToCopy)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard API can fail on unfocused tabs; the URL input stays selectable
      setCopied(false)
    }
  }

  async function enableShareLink() {
    setWorking(true)
    setShareError(null)
    try {
      const response = await api.shareReport(interviewId)
      setShareToken(response.share_token)
      const createdUrl = `${window.location.origin}/r/${response.share_token}`
      await copyShareUrl(createdUrl)
    } catch (error) {
      setShareError(
        error instanceof ApiError
          ? error.message
          : 'Could not create share link',
      )
    } finally {
      setWorking(false)
    }
  }

  async function revokeShareLink() {
    setWorking(true)
    setShareError(null)
    try {
      await api.revokeReportShare(interviewId)
      setShareToken(null)
      setCopied(false)
    } catch (error) {
      setShareError(
        error instanceof ApiError
          ? error.message
          : 'Could not revoke share link',
      )
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="report-question share-report">
      <h2>Share this report</h2>
      <p className="share-report-note">
        Creates an anonymous, read-only link anyone can view without logging in.
        Your email and resume highlights are never included.
      </p>
      {shareError && <p className="error">{shareError}</p>}
      {shareUrl ? (
        <div className="share-report-active">
          <div className="share-report-url-row">
            <input
              type="text"
              className="share-report-url"
              aria-label="Shareable report link"
              value={shareUrl}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className="ts-button"
              onClick={() => void copyShareUrl(shareUrl)}
              disabled={working}
            >
              <span>{copied ? 'Copied' : 'Copy link'}</span>
            </button>
          </div>
          <div className="report-actions">
            <Link to={`/r/${shareToken}`} className="secondary-button">
              Preview public link
            </Link>
            <button
              type="button"
              className="secondary-button"
              onClick={revokeShareLink}
              disabled={working}
            >
              {working ? 'Revoking…' : 'Revoke link'}
            </button>
          </div>
        </div>
      ) : (
        <div className="report-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={enableShareLink}
            disabled={working}
          >
            {working ? 'Creating link…' : 'Create public share link'}
          </button>
        </div>
      )}
    </section>
  )
}

function DeleteInterview({ id }: { id: string }) {
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function deleteInterview() {
    setDeleting(true)
    setError(null)
    try {
      await api.deleteInterview(id)
      navigate('/interviews')
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not delete the interview',
      )
      setDeleting(false)
    }
  }

  return (
    <div className="delete-interview">
      {error && <p className="error">{error}</p>}
      {confirming ? (
        <div className="report-actions">
          <button
            type="button"
            className="danger-button"
            onClick={deleteInterview}
            disabled={deleting}
          >
            {deleting ? 'Deleting…' : 'Yes, delete this interview'}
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
          className="delete-interview-link"
          onClick={() => setConfirming(true)}
        >
          Delete this interview — removes it from history and recalculates
          your skill averages
        </button>
      )}
    </div>
  )
}

const DECISION_LABELS: Record<Verdict['decision'], string> = {
  pass: 'Pass',
  borderline: 'Borderline',
  no: 'No',
}

function formatAttemptDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// Signed 0-100 change between attempts, colored like the skills dashboard trend.
function ScoreChange({
  previousScore,
  currentScore,
}: {
  previousScore: number
  currentScore: number
}) {
  const change = Math.round(currentScore) - Math.round(previousScore)
  if (change === 0) {
    return <span className="score-change-none">no change</span>
  }
  return (
    <span className={change > 0 ? 'skill-trend up' : 'skill-trend down'}>
      {change > 0 ? '▲' : '▼'} {Math.abs(change)}
    </span>
  )
}

// "Did the retake go better?" A retake gets fresh questions, so this compares
// the overall score, the verdict, and only the skills both attempts tested.
function PreviousAttemptComparison({
  previousAttempt,
  verdict,
}: {
  previousAttempt: PreviousAttempt
  verdict: Verdict
}) {
  return (
    <section className="report-question previous-attempt">
      <h2>Compared with your last attempt</h2>
      <p className="previous-attempt-note">
        This is a retake of your{' '}
        <Link to={`/interviews/${previousAttempt.interview_id}/report`}>
          interview on {formatAttemptDate(previousAttempt.finished_at)}
        </Link>
        . The questions were new, so only the overall score and the skills
        both attempts tested are compared.
      </p>
      <ul className="previous-attempt-rows">
        <li className="previous-attempt-row previous-attempt-row-overall">
          <span className="previous-attempt-label">Overall</span>
          <span className="previous-attempt-values">
            {Math.round(previousAttempt.overall)} → {Math.round(verdict.overall)}
          </span>
          <ScoreChange
            previousScore={previousAttempt.overall}
            currentScore={verdict.overall}
          />
        </li>
        <li className="previous-attempt-row">
          <span className="previous-attempt-label">Verdict</span>
          <span className="previous-attempt-values">
            {DECISION_LABELS[previousAttempt.decision]} →{' '}
            {DECISION_LABELS[verdict.decision]}
          </span>
          <span />
        </li>
        {previousAttempt.skill_changes.map((skillChange) => (
          <li key={skillChange.tag} className="previous-attempt-row">
            <span className="previous-attempt-label">
              {formatTag(skillChange.tag)}
            </span>
            <span className="previous-attempt-values">
              {Math.round(skillChange.previous_score)} →{' '}
              {Math.round(skillChange.current_score)}
            </span>
            <ScoreChange
              previousScore={skillChange.previous_score}
              currentScore={skillChange.current_score}
            />
          </li>
        ))}
      </ul>
      {previousAttempt.skill_changes.length === 0 && (
        <p className="previous-attempt-note">
          No skill was tested in both attempts this time.
        </p>
      )}
    </section>
  )
}

export function ReportPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retaking, setRetaking] = useState(false)
  const [retakeError, setRetakeError] = useState<string | null>(null)
  const [drillingPriorityTag, setDrillingPriorityTag] = useState<string | null>(
    null,
  )
  const { startDrill, drilling, drillError } = useDrill()

  function startPracticeDrill(tag: string) {
    setDrillingPriorityTag(tag)
    void startDrill(tag)
  }

  async function retake() {
    setRetaking(true)
    setRetakeError(null)
    try {
      const created = await api.retakeInterview(id)
      if (created.status === 'preparing') {
        await api.waitUntilInterviewReady(created.id)
      }
      navigate(`/interviews/${created.id}`)
    } catch (err) {
      setRetakeError(
        err instanceof ApiError ? err.message : 'Could not retake the interview',
      )
      setRetaking(false)
    }
  }

  useEffect(() => {
    if (!id) return
    api
      .getReport(id)
      .then(setReport)
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : 'Could not load report'),
      )
  }, [id])

  if (error) {
    return (
      <main className="page report-page">
        <p className="error">{error}</p>
        <Link to="/">Back home</Link>
      </main>
    )
  }

  if (!report) {
    return (
      <main className="page report-page">
        <LoadingState label="Loading report…" />
      </main>
    )
  }

  const weakest = weakestArea(report.questions)
  const { verdict } = report

  return (
    <main className="page report-page">
      <VerdictBanner verdict={verdict} />

      {report.practice_priorities.length > 0 && (
        <RecoveryPlan
          verdict={verdict}
          practicePriorities={report.practice_priorities}
          drillError={drillError}
          renderPriorityAction={(priority) => (
            <button
              type="button"
              className="ts-button"
              onClick={() => startPracticeDrill(priority.tag)}
              disabled={drilling}
            >
              <span>
                {drilling && drillingPriorityTag === priority.tag
                  ? 'Building drill…'
                  : 'Drill this skill'}
              </span>
            </button>
          )}
        />
      )}

      <ReportHeader report={report} />

      <ReportScorecard verdict={verdict} questions={report.questions} />

      {report.previous_attempt && (
        <PreviousAttemptComparison
          previousAttempt={report.previous_attempt}
          verdict={verdict}
        />
      )}

      {report.questions.map((question) => (
        <ReportQuestionCard key={question.position} question={question} />
      ))}

      {weakest && report.practice_priorities.length === 0 && (
        <section className="report-question report-cta">
          <h2>What to work on next</h2>
          <p>
            Your weakest area this interview:{' '}
            <strong>{formatTag(weakest.tag)}</strong> ({weakest.score} /{' '}
            {SCORE_MAX}).
          </p>
          {drillError && <p className="error">{drillError}</p>}
          <div className="report-actions">
            <button
              type="button"
              className="ts-button"
              onClick={() => startPracticeDrill(weakest.tag)}
              disabled={drilling}
            >
              <span>
                {drilling && drillingPriorityTag === weakest.tag
                  ? 'Building drill…'
                  : `Drill ${formatTag(weakest.tag)}`}
              </span>
            </button>
            <Link to={`/skills/${weakest.tag}`} className="secondary-button">
              Inspect skill history
            </Link>
          </div>
        </section>
      )}

      <ShareReport
        key={report.id}
        interviewId={report.id}
        initialShareToken={report.share_token}
      />

      {retakeError && <p className="error">{retakeError}</p>}
      <div className="report-actions">
        <button
          type="button"
          className="ts-button"
          onClick={retake}
          disabled={retaking}
        >
          <span>
            {retaking
              ? 'Building interview…'
              : report.practice_tag
                ? 'Drill this skill again'
                : 'Retake this interview'}
          </span>
        </button>
        <Link to="/interviews/new" className="secondary-button">
          New interview
        </Link>
        <Link to="/skills" className="secondary-button">
          All skills
        </Link>
      </div>

      <DeleteInterview id={report.id} />
    </main>
  )
}
