import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type SharedReport } from './api'
import { LoadingState } from './LoadingState'
import {
  RecoveryPlan,
  ReportHeader,
  ReportQuestionCard,
  ReportScorecard,
  VerdictBanner,
} from './ReportSections'

type LoadState =
  | { token: string; status: 'loaded'; report: SharedReport }
  | { token: string; status: 'error'; message: string }

export function SharedReportPage() {
  const { token = '' } = useParams()
  const [loadState, setLoadState] = useState<LoadState | null>(null)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [token])

  useEffect(() => {
    if (!token) return
    let cancelled = false

    api
      .getSharedReport(token)
      .then((loadedReport) => {
        if (!cancelled) {
          setLoadState({ token, status: 'loaded', report: loadedReport })
        }
      })
      .catch((error) => {
        if (cancelled) return
        const message =
          error instanceof ApiError && error.status === 404
            ? 'This shared report does not exist or its link was revoked.'
            : error instanceof ApiError
              ? error.message
              : 'Could not load shared report.'
        setLoadState({ token, status: 'error', message })
      })

    return () => {
      cancelled = true
    }
  }, [token])

  const currentLoadState = loadState?.token === token ? loadState : null
  const errorMessage = !token
    ? 'This shared report link is invalid.'
    : currentLoadState?.status === 'error'
      ? currentLoadState.message
      : null

  if (errorMessage) {
    return (
      <main className="page report-page">
        <section className="report-question">
          <h1>Report unavailable</h1>
          <p className="error">{errorMessage}</p>
          <div className="report-actions">
            <Link to="/" className="primary-button">
              Run your own interview →
            </Link>
            <Link to="/sample" className="secondary-button">
              View sample report
            </Link>
          </div>
        </section>
      </main>
    )
  }

  if (!currentLoadState || currentLoadState.status !== 'loaded') {
    return (
      <main className="page report-page">
        <LoadingState label="Loading shared report…" />
      </main>
    )
  }

  const sharedReport = currentLoadState.report

  return (
    <main className="page report-page">
      <header className="sample-report-banner">
        <div>
          <strong>Shared report · Anonymous · No account needed</strong>
          <p>
            A real mock interview report shared read-only. Account and resume
            details are hidden.
          </p>
        </div>
        <nav className="sample-report-links" aria-label="Shared report">
          <Link to="/">Run your own interview →</Link>
          <Link to="/methodology">How we test the judge</Link>
        </nav>
      </header>

      <VerdictBanner verdict={sharedReport.verdict} />
      {sharedReport.practice_priorities.length > 0 && (
        <RecoveryPlan
          verdict={sharedReport.verdict}
          practicePriorities={sharedReport.practice_priorities}
        />
      )}
      <ReportHeader report={sharedReport} />
      <ReportScorecard
        verdict={sharedReport.verdict}
        questions={sharedReport.questions}
      />
      {sharedReport.questions.map((question) => (
        <ReportQuestionCard key={question.position} question={question} />
      ))}

      <div className="report-actions">
        <Link to="/" className="primary-button">
          Run your own interview →
        </Link>
        <Link to="/methodology" className="secondary-button">
          How we test the judge
        </Link>
      </div>
    </main>
  )
}
