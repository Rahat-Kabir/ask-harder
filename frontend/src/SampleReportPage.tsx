import { useEffect } from 'react'
import { Link } from 'react-router-dom'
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
    <main className="page report-page">
      <header className="sample-report-banner">
        <div>
          <strong>Sample report · No account needed</strong>
          <p>
            A fictional candidate, shown in the same layout as a real report.
          </p>
        </div>
        <nav className="sample-report-links" aria-label="Sample report">
          <Link to="/">Run your own interview →</Link>
          <Link to="/methodology">How we test the judge</Link>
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
