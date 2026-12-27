import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type SharedReport } from './api'
import { LoadingState } from './LoadingState'
import { PublicHeader } from './PublicHeader'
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
      <div className="public-shell">
        <PublicHeader />
        <main className="page report-page">
          <section className="report-question">
            <h1>Report unavailable</h1>
            <p className="error">{errorMessage}</p>
            <div className="report-actions">
              <Link to="/register" className="ts-button">
                <span>Start your interview</span>
              </Link>
              <Link to="/sample" className="secondary-button">
                Read sample report
              </Link>
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!currentLoadState || currentLoadState.status !== 'loaded') {
    return (
      <div className="public-shell">
        <PublicHeader />
        <main className="page report-page">
          <LoadingState label="Loading shared report…" />
        </main>
      </div>
    )
  }

  const sharedReport = currentLoadState.report

  return (
    <div className="public-shell">
      <PublicHeader />
      <main className="page report-page">
        <header className="sample-report-banner">
          <div>
            <strong>Shared report · Anonymous · Read-only</strong>
            <p>
              A real mock interview report shared without login. Account and
              resume details are omitted.
            </p>
          </div>
          <nav className="sample-report-links" aria-label="Shared report">
            <Link to="/register">Start your interview</Link>
            <Link to="/methodology">Read methodology</Link>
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
          <Link to="/register" className="ts-button">
            <span>Start your interview</span>
          </Link>
          <Link to="/methodology" className="secondary-button">
            Read methodology
          </Link>
        </div>
      </main>
    </div>
  )
}
