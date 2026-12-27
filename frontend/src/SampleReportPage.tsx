import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { PublicHeader } from './PublicHeader'
import {
  RecoveryPlan,
  ReportHeader,
  ReportQuestionCard,
  ReportScorecard,
  VerdictBanner,
} from './ReportSections'
import { SAMPLE_REPORT } from './sampleReport'

export function SampleReportPage() {
  // the router keeps the previous page's scroll position, and most links here
  // sit in footers, so visitors would otherwise land mid-report
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  return (
    <div className="public-shell">
      <PublicHeader />
      <main className="page report-page">
        <header className="sample-report-banner">
          <div>
            <strong>Sample report · Fictional candidate · No account needed</strong>
            <p>
              Shown in the exact layout and scoring rules of a real Ask Harder
              report.
            </p>
          </div>
          <nav className="sample-report-links" aria-label="Sample report">
            <Link to="/register">Start your interview</Link>
            <Link to="/methodology">Read methodology</Link>
          </nav>
        </header>

        <VerdictBanner verdict={SAMPLE_REPORT.verdict} />
        <RecoveryPlan
          verdict={SAMPLE_REPORT.verdict}
          practicePriorities={SAMPLE_REPORT.practice_priorities}
        />
        <ReportHeader report={SAMPLE_REPORT} />
        <ReportScorecard
          verdict={SAMPLE_REPORT.verdict}
          questions={SAMPLE_REPORT.questions}
        />
        {SAMPLE_REPORT.questions.map((question) => (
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
