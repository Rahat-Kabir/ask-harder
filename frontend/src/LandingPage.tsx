import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { ReportQuestion, Scores } from './api'
import { EvidenceList } from './EvidenceList'
import { formatTag } from './formatTag'
import { PublicHeader } from './PublicHeader'
import { QUESTION_TYPE_INTENT } from './qtypeMeta'
import { SAMPLE_REPORT } from './sampleReport'
import {
  dimensionAverages,
  overallOf,
  scoreBand,
  scoreLabel,
  SCORE_MAX,
} from './scoring'

const DIMENSIONS: { key: keyof Scores; label: string }[] = [
  { key: 'correctness', label: 'Correctness' },
  { key: 'depth', label: 'Depth' },
  { key: 'structure', label: 'Structure' },
  { key: 'communication', label: 'Communication' },
]

const SESSION_FORMATS = [
  {
    name: 'Screen',
    questions: '3 core questions',
    duration: '~15 min',
    use: 'Quick readiness check before investing a full hour',
  },
  {
    name: 'Round',
    questions: '5 core questions',
    duration: '~30 min',
    use: 'One standard technical round (default)',
  },
  {
    name: 'Full loop',
    questions: '7 core questions',
    duration: '~60 min',
    use: 'Multi-area pressure test covering warm-up, behavioral, technical, and system design',
  },
]

// Published numbers from backend/evals/results/anthropic.json (claude-sonnet-4-6, 2026-07-17)
const JUDGE_BENCHMARK_ROWS = [
  {
    property: 'Ordering',
    result: '10 / 10 fixtures',
    detail:
      'Bad answers score below mediocre, and mediocre below strong on every question.',
  },
  {
    property: 'Stability',
    result: '30 / 30 answers',
    detail:
      'Grading the same answer three times moves no dimension by more than ±0.5.',
  },
  {
    property: 'Grounding',
    result: '341 / 341 quotes (100%)',
    detail:
      'Every cited evidence quote appears verbatim in the candidate transcript.',
  },
  {
    property: 'Key adherence',
    result: '196 / 196 gaps (100%)',
    detail:
      'Every reported missing point matches a frozen answer-key criterion verbatim.',
  },
]

const SENIORITY_BARS = [
  { level: 'Junior', passBar: '50 / 100', borderlineBar: '30 / 100' },
  { level: 'Mid', passBar: '62.5 / 100', borderlineBar: '40 / 100' },
  { level: 'Senior', passBar: '75 / 100', borderlineBar: '50 / 100' },
  { level: 'Staff / Principal', passBar: '82.5 / 100', borderlineBar: '57.5 / 100' },
]

function questionShortLabel(question: ReportQuestion): string {
  if (question.tags.length > 0) {
    const rawSegment = question.tags[0].split('/').pop() ?? question.tags[0]
    const readable = rawSegment.replaceAll('-', ' ')
    return readable.charAt(0).toUpperCase() + readable.slice(1)
  }
  return question.qtype.replace('_', ' ')
}

function coveredCount(question: ReportQuestion): number {
  const missingSet = new Set(question.evaluation.missing_points)
  return question.answer_key.required_points.filter(
    (point) => !missingSet.has(point),
  ).length
}

export function LandingPage() {
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState(2)

  const sampleDimensions = dimensionAverages(
    SAMPLE_REPORT.questions.map((question) => question.evaluation.scores),
  )
  const heroQuestion = SAMPLE_REPORT.questions[2]
  const heroPrimaryGap = heroQuestion.evaluation.evidence.find(
    (item) => !item.supports,
  )
  const inspectedQuestion =
    SAMPLE_REPORT.questions[selectedQuestionIndex] ?? SAMPLE_REPORT.questions[0]
  const inspectedScore = overallOf(inspectedQuestion.evaluation.scores)
  const inspectedMissingSet = new Set(inspectedQuestion.evaluation.missing_points)
  const inspectedCovered = coveredCount(inspectedQuestion)

  const strongComparisonQuestion = SAMPLE_REPORT.questions[0]
  const strongComparisonScore = overallOf(
    strongComparisonQuestion.evaluation.scores,
  )
  const weakComparisonQuestion = SAMPLE_REPORT.questions[2]
  const weakComparisonScore = overallOf(weakComparisonQuestion.evaluation.scores)

  return (
    <div className="landing-page">
      <PublicHeader />

      <main className="landing-main">
        {/* 1. Opening (Decision): clear offer + matched source/result seam */}
        <section className="landing-opening" aria-labelledby="hero-heading">
          <div className="landing-hero-bar">
            <h1 id="hero-heading" className="landing-hero-title">
              Mock interviews graded on your transcript.
            </h1>
            <div className="landing-hero-right">
              <p className="landing-hero-context">
                Paste a job description, answer adaptive follow-up questions,
                and get a pass, borderline, or no verdict backed by verbatim
                quotes against a frozen answer key.
              </p>
              <div className="landing-hero-actions">
                <Link to="/register" className="ts-button">
                  <span>Start mock interview</span>
                </Link>
                <Link to="/sample" className="secondary-button">
                  Read sample report
                </Link>
              </div>
            </div>
          </div>

          <div className="landing-seam">
            <article
              className="seam-panel seam-source"
              aria-label="Sample candidate transcript"
            >
              <header className="seam-panel-header">
                <span className="seam-panel-title">Candidate transcript</span>
                <span className="seam-panel-meta">Sample · Q3 System design</span>
              </header>
              <div className="seam-turns">
                <div className="seam-turn seam-turn-interviewer">
                  <span className="seam-turn-role">Interviewer</span>
                  <p>{heroQuestion.turns[0].content}</p>
                </div>
                <div className="seam-turn seam-turn-probe">
                  <span className="seam-turn-role">Interviewer · follow-up</span>
                  <p>{heroQuestion.turns[2].content}</p>
                </div>
                <div className="seam-turn seam-turn-candidate seam-turn-cited">
                  <span className="seam-turn-role">
                    Candidate · cited in report
                  </span>
                  <p>{heroQuestion.turns[3].content}</p>
                </div>
              </div>
            </article>

            <article
              className="seam-panel seam-result"
              aria-label="Sample graded verdict"
            >
              <header className="seam-panel-header">
                <span className="seam-panel-title">Graded verdict</span>
                <span className="seam-panel-meta">
                  {SAMPLE_REPORT.profile?.role} ·{' '}
                  {SAMPLE_REPORT.profile?.seniority}
                </span>
              </header>

              <div className="seam-verdict-top">
                <div>
                  <span className="verdict-stamp verdict-stamp-no">No</span>
                  <p className="seam-verdict-headline">
                    {SAMPLE_REPORT.verdict.headline}
                  </p>
                </div>
                <div className="seam-verdict-score">
                  <strong>{Math.round(SAMPLE_REPORT.verdict.overall)}</strong>
                  <span>{SAMPLE_REPORT.verdict.bar} bar to pass</span>
                </div>
              </div>

              <div
                className="threshold-meter"
                role="img"
                aria-label={`Scored ${Math.round(SAMPLE_REPORT.verdict.overall)} out of ${SCORE_MAX} against a ${SAMPLE_REPORT.verdict.bar} passing bar`}
              >
                <div
                  className="threshold-fill band-low"
                  style={{ width: `${SAMPLE_REPORT.verdict.overall}%` }}
                />
                <div
                  className="threshold-pin"
                  style={{ left: `${SAMPLE_REPORT.verdict.bar}%` }}
                />
              </div>

              <div className="score-bars seam-score-bars">
                {DIMENSIONS.map((dimension) => {
                  const dimensionScore = sampleDimensions[dimension.key]
                  const band = scoreBand(dimensionScore)
                  return (
                    <div className="score-bar-row" key={dimension.key}>
                      <span className="score-bar-label">{dimension.label}</span>
                      <div className="score-bar-track">
                        <div
                          className={`score-bar-fill band-${band}`}
                          style={{ width: `${dimensionScore}%` }}
                        />
                      </div>
                      <span className={`score-bar-rating band-${band}`}>
                        {scoreLabel(dimensionScore)}
                      </span>
                    </div>
                  )
                })}
              </div>

              {heroPrimaryGap && (
                <div className="seam-evidence-callout">
                  <p className="seam-evidence-quote">
                    “{heroPrimaryGap.quote}”
                  </p>
                  <p className="seam-evidence-claim">{heroPrimaryGap.claim}.</p>
                </div>
              )}
            </article>
          </div>
        </section>

        <div className="ts-flow landing-flow">
          {/* 2. Scope: what goes in and how sessions are sized */}
          <section className="piece-2" aria-labelledby="scope-heading">
            <div className="context landing-copy-block">
              <h2 id="scope-heading" className="heading-inline">
                Built from the job description you paste, confirmed before the
                clock starts.
              </h2>
              <p>
                Drop in any role description—or pick one of three built-in
                sample JDs—and optionally add resume highlights you want probed.
                Before question one begins, Ask Harder shows the parsed role,
                seniority, and stack so you can catch a bad parse before
                investing your time.
              </p>
              <p>
                The interviewer never sees the answer key; only the judge does
                after you finish.
              </p>
            </div>
            <div className="work">
              <dl className="ledger-list">
                {SESSION_FORMATS.map((sessionFormat) => (
                  <div className="ledger-row" key={sessionFormat.name}>
                    <dt>
                      <strong>{sessionFormat.name}</strong>
                      <span>
                        {sessionFormat.questions} · {sessionFormat.duration}
                      </span>
                    </dt>
                    <dd>{sessionFormat.use}</dd>
                  </div>
                ))}
              </dl>
              <p className="ledger-footnote">
                Up to two follow-up probes per question when an answer stays
                vague.
              </p>
            </div>
          </section>

          {/* 3. Try it: interactive sample question & rubric inspector */}
          <section className="piece-3" aria-labelledby="try-heading">
            <div className="work sample-inspector">
              <div
                className="sample-selector"
                role="tablist"
                aria-label="Inspect a sample question"
              >
                {SAMPLE_REPORT.questions.map((question, index) => {
                  const questionScore = overallOf(question.evaluation.scores)
                  const band = scoreBand(questionScore)
                  const isSelected = index === selectedQuestionIndex
                  return (
                    <button
                      key={question.position}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={`sample-tab ${isSelected ? 'active' : ''}`}
                      onClick={() => setSelectedQuestionIndex(index)}
                    >
                      <span className="sample-tab-title">
                        Q{question.position + 1} · {questionShortLabel(question)}
                      </span>
                      <span className={`sample-tab-score band-${band}`}>
                        {questionScore} / {SCORE_MAX}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="inspector-body" role="tabpanel">
                <div className="inspector-question-head">
                  <div>
                    <h3>{inspectedQuestion.text}</h3>
                    <p className="qtype-intent">
                      {QUESTION_TYPE_INTENT[inspectedQuestion.qtype]}
                    </p>
                  </div>
                  <span
                    className={`question-score band-${scoreBand(inspectedScore)}`}
                  >
                    {inspectedScore} / {SCORE_MAX}
                  </span>
                </div>

                <div className="inspector-columns">
                  <div className="inspector-pane">
                    <h4>
                      Required points
                      <span className="rubric-tally">
                        {inspectedCovered} /{' '}
                        {inspectedQuestion.answer_key.required_points.length}{' '}
                        covered
                      </span>
                    </h4>
                    <ul className="rubric-list">
                      {inspectedQuestion.answer_key.required_points.map(
                        (point) => {
                          const hit = !inspectedMissingSet.has(point)
                          return (
                            <li
                              key={point}
                              className={`rubric-item ${hit ? 'rubric-hit' : 'rubric-miss'}`}
                            >
                              <span
                                className="rubric-mark"
                                aria-label={hit ? 'Covered' : 'Missed'}
                              >
                                {hit ? '✓' : '✗'}
                              </span>
                              <span>{point}</span>
                            </li>
                          )
                        },
                      )}
                    </ul>
                  </div>

                  <div className="inspector-pane">
                    <h4>Transcript evidence</h4>
                    <EvidenceList
                      evidence={inspectedQuestion.evaluation.evidence}
                    />
                  </div>
                </div>
              </div>
            </div>

            <h2 id="try-heading" className="heading">
              Every deduction traces to a frozen rubric point.
            </h2>
            <div className="action">
              <Link to="/sample" className="secondary-button">
                Open full sample report
              </Link>
            </div>
          </section>

          {/* 4. Evidence: published judge evaluation records */}
          <section className="piece-4" aria-labelledby="evidence-heading">
            <h2 id="evidence-heading" className="heading">
              Tested on raw judge output before validation.
            </h2>
            <div className="records">
              <p className="records-intro">
                Before production validation strips any bad quote or off-key
                gap, the judge (claude-sonnet-4-6) is tested on 10 fixed
                questions with bad, mediocre, and strong answers (90 gradings
                total, run 2026-07-17).
              </p>
              <dl className="ledger-list">
                {JUDGE_BENCHMARK_ROWS.map((row) => (
                  <div className="ledger-row" key={row.property}>
                    <dt>
                      <strong>{row.property}</strong>
                      <span className="ledger-metric">{row.result}</span>
                    </dt>
                    <dd>{row.detail}</dd>
                  </div>
                ))}
              </dl>
              <p className="records-link-row">
                <Link to="/methodology" className="landing-link">
                  Read full methodology and fixture table
                </Link>
              </p>
            </div>
          </section>

          {/* 5. Exception: one answer vs. the whole round & seniority bars */}
          <section className="piece-5" aria-labelledby="exception-heading">
            <div className="work exception-card">
              <h2 id="exception-heading" className="heading-inline">
                One broken invariant sinks a fluent round.
              </h2>
              <p>
                In the sample senior Backend Engineer screen, the candidate
                scored {strongComparisonScore}/{SCORE_MAX} on the ownership
                warm-up. On caching, they proposed charging checkout directly
                from Redis and falling back to Postgres at 50,000 reads/s—
                dropping the round to{' '}
                {Math.round(SAMPLE_REPORT.verdict.overall)}/{SCORE_MAX} against
                the {SAMPLE_REPORT.verdict.bar} senior bar.
              </p>
              <div className="exception-spread">
                {SAMPLE_REPORT.questions.map((question) => {
                  const score = overallOf(question.evaluation.scores)
                  const band = scoreBand(score)
                  return (
                    <div
                      className="exception-spread-row"
                      key={question.position}
                    >
                      <span>
                        Q{question.position + 1} ·{' '}
                        {questionShortLabel(question)}
                      </span>
                      <strong className={`band-${band}`}>
                        {score} / {SCORE_MAX}
                      </strong>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="other seniority-table-card">
              <h3>Passing bars by seniority</h3>
              <table className="methodology-table seniority-table">
                <thead>
                  <tr>
                    <th>Level</th>
                    <th>Pass</th>
                    <th>Borderline</th>
                  </tr>
                </thead>
                <tbody>
                  {SENIORITY_BARS.map((bar) => (
                    <tr key={bar.level}>
                      <td>{bar.level}</td>
                      <td>{bar.passBar}</td>
                      <td>{bar.borderlineBar}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="context">
              Verdicts are computed in deterministic Python from your stored
              per-question scores—never guessed by an extra LLM call.
            </p>
          </section>

          {/* 6. Alternative: strong vs. weak at the same scale */}
          <section className="piece-6" aria-labelledby="compare-heading">
            <h2 id="compare-heading" className="heading">
              Two answers from the same round, graded on one scale.
            </h2>
            <article className="work compare-card">
              <header className="compare-card-head">
                <span>{formatTag(strongComparisonQuestion.tags[0])}</span>
                <strong
                  className={`band-${scoreBand(strongComparisonScore)}`}
                >
                  {strongComparisonScore} / {SCORE_MAX}
                </strong>
              </header>
              <h3>{strongComparisonQuestion.text}</h3>
              <p className="compare-tally">
                {coveredCount(strongComparisonQuestion)} /{' '}
                {strongComparisonQuestion.answer_key.required_points.length}{' '}
                required points covered
              </p>
              <blockquote className="compare-quote">
                “{strongComparisonQuestion.evaluation.evidence[0].quote}”
              </blockquote>
              <p className="compare-note">
                Quantified the p95 drop and named their own queue decision;
                missed only what broke afterward and how they fixed it.
              </p>
            </article>

            <article className="other compare-card">
              <header className="compare-card-head">
                <span>{formatTag(weakComparisonQuestion.tags[0])}</span>
                <strong className={`band-${scoreBand(weakComparisonScore)}`}>
                  {weakComparisonScore} / {SCORE_MAX}
                </strong>
              </header>
              <h3>{weakComparisonQuestion.text}</h3>
              <p className="compare-tally">
                {coveredCount(weakComparisonQuestion)} /{' '}
                {weakComparisonQuestion.answer_key.required_points.length}{' '}
                required points covered
              </p>
              <blockquote className="compare-quote">
                “{weakComparisonQuestion.evaluation.evidence[1].quote}”
              </blockquote>
              <p className="compare-note">
                Named Redis cache-aside, but charged checkout from the cache and
                omitted invalidation, stampede control, and outage degradation.
              </p>
            </article>
          </section>

          {/* 7. Consequence: full-bleed stone band with centered inner container */}
          <section className="consequence-band" aria-labelledby="limits-heading">
            <div className="consequence-container">
              <div className="consequence-inner">
                <div className="consequence-column">
                  <h2 id="limits-heading" className="heading-inline">
                    Nothing resets between interviews.
                  </h2>
                  <p>
                    Every judged answer updates your running per-skill averages
                    and trends. Non-passing reports pick up to two weakest skill
                    tags to drill in 3 focused questions, and retaking an
                    interview compares your new score and shared skills against
                    your last attempt.
                  </p>
                </div>
                <div className="consequence-column">
                  <h3 className="consequence-subhead">
                    Limits worth knowing upfront
                  </h3>
                  <ul className="consequence-list">
                    <li>
                      The published eval uses 30 synthetic answers—real
                      candidate transcripts are messier than the benchmark.
                    </li>
                    <li>
                      Free accounts have a daily interview limit that resets at
                      midnight UTC. Abandoned interviews are refunded; a
                      site-wide daily cap also bounds LLM spend.
                    </li>
                    <li>
                      Browser dictation and question playback use the Web Speech
                      API when available; typing works everywhere.
                    </li>
                  </ul>
                </div>
              </div>
              <p className="consequence-caption">
                Share any completed report as an anonymous read-only link—your
                email and resume highlights are never included.
              </p>
            </div>
          </section>

          {/* 8. Continue: focused closing CTA to dedicated register / login pages */}
          <section className="closing-cta-section" aria-labelledby="closing-heading">
            <div className="closing-cta-box">
              <div className="closing-cta-copy">
                <h2 id="closing-heading" className="heading-inline">
                  Start your first interview.
                </h2>
                <p>
                  Create a free account to paste your own job description or run
                  a built-in sample role. Delete individual interviews or your
                  account anytime from your profile.
                </p>
              </div>
              <div className="closing-cta-actions">
                <Link to="/register" className="ts-button">
                  <span>Create free account</span>
                </Link>
                <Link to="/login" className="secondary-button">
                  Sign in
                </Link>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span>
            Ask Harder — technical mock interviews graded on your transcript.
          </span>
          <nav className="site-footer-links" aria-label="Footer">
            <Link to="/sample">Sample report</Link>
            <Link to="/methodology">Methodology</Link>
            <Link to="/login">Sign in</Link>
            <a
              href="https://github.com/Rahat-Kabir/ask-harder"
              target="_blank"
              rel="noreferrer"
            >
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
