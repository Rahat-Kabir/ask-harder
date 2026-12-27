import type { ReactNode } from 'react'
import type {
  PracticePriority,
  Report,
  ReportQuestion,
  Scores,
  Verdict,
} from './api'
import { EvidenceList } from './EvidenceList'
import { formatTag, SESSION_LABELS } from './formatTag'
import { QUESTION_TYPE_INTENT } from './qtypeMeta'
import {
  dimensionAverages,
  overallOf,
  scoreBand,
  scoreLabel,
  SCORE_MAX,
  toHundred,
} from './scoring'

// The read-only parts of a report, shared by the signed-in report page and
// the public sample so the sample always looks like the real thing.

const DIMENSIONS: { key: keyof Scores; label: string }[] = [
  { key: 'correctness', label: 'Correctness' },
  { key: 'depth', label: 'Depth' },
  { key: 'structure', label: 'Structure' },
  { key: 'communication', label: 'Communication' },
]

// A labeled 0-100 score as a color-banded bar — used both in the summary
// scorecard and per question.
function ScoreBar({ label, score }: { label: string; score: number }) {
  const band = scoreBand(score)
  return (
    <div className="score-bar-row">
      <span className="score-bar-label">{label}</span>
      <div className="score-bar-track">
        <div
          className={`score-bar-fill band-${band}`}
          style={{ width: `${score}%` }}
        />
      </div>
      <span className={`score-bar-rating band-${band}`}>
        {scoreLabel(score)}
      </span>
    </div>
  )
}

// The frozen required points as a hit/miss checklist, plus any missed strong
// signals. Makes the score self-justifying: every ✗ is a rubric point you
// didn't cover, every ✓ one you did — no criteria invented after the fact.
function RubricChecklist({
  requiredPoints,
  strongSignals,
  missingPoints,
}: {
  requiredPoints: string[]
  strongSignals: string[]
  missingPoints: string[]
}) {
  const missing = new Set(missingPoints)
  const covered = requiredPoints.filter((point) => !missing.has(point)).length
  const missedSignals = strongSignals.filter((signal) => missing.has(signal))

  return (
    <div className="report-block report-rubric">
      <h3>
        Required points
        <span className="rubric-tally">
          {covered} / {requiredPoints.length} covered
        </span>
      </h3>
      <ul className="rubric-list">
        {requiredPoints.map((point) => {
          const hit = !missing.has(point)
          return (
            <li
              key={point}
              className={`rubric-item ${hit ? 'rubric-hit' : 'rubric-miss'}`}
            >
              <span className="rubric-mark" aria-label={hit ? 'Covered' : 'Missed'}>
                {hit ? '✓' : '✗'}
              </span>
              <span>{point}</span>
            </li>
          )
        })}
      </ul>
      {missedSignals.length > 0 && (
        <p className="rubric-signals">
          Strong signals not hit: {missedSignals.join('; ')}
        </p>
      )}
    </div>
  )
}

// presentation → last candidate turn, from stored timestamps
function answeredIn(turns: Report['questions'][0]['turns']): string | null {
  if (turns.length === 0) return null
  const presented = new Date(turns[0].created_at).getTime()
  const candidateTimes = turns
    .filter((turn) => turn.role === 'candidate')
    .map((turn) => new Date(turn.created_at).getTime())
  if (candidateTimes.length === 0) return null
  const seconds = Math.max(
    0,
    Math.round((Math.max(...candidateTimes) - presented) / 1000),
  )
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function candidateTurns(turns: Report['questions'][0]['turns']) {
  return turns.filter((turn) => turn.role === 'candidate')
}

export function VerdictBanner({ verdict }: { verdict: Verdict }) {
  const decisionText =
    verdict.decision === 'pass'
      ? 'Pass'
      : verdict.decision === 'borderline'
        ? 'Borderline'
        : 'No'
  const fillBand =
    verdict.decision === 'pass'
      ? 'high'
      : verdict.decision === 'borderline'
        ? 'mid'
        : 'low'

  return (
    <section className={`verdict verdict-${verdict.decision}`}>
      <div className="verdict-top">
        <div>
          <span className="verdict-label">{decisionText}</span>
          <h2 className="verdict-headline">{verdict.headline}</h2>
        </div>
        <div className="verdict-score-summary">
          <strong>{Math.round(verdict.overall)}</strong>
          <span>
            / {SCORE_MAX} · {verdict.bar} to pass
          </span>
        </div>
      </div>
      <div
        className="threshold-meter verdict-threshold-meter"
        role="img"
        aria-label={`Scored ${Math.round(verdict.overall)} out of ${SCORE_MAX} against a ${verdict.bar} passing bar`}
      >
        <div
          className={`threshold-fill band-${fillBand}`}
          style={{ width: `${Math.min(100, Math.max(0, verdict.overall))}%` }}
        />
        <div
          className="threshold-pin"
          style={{ left: `${Math.min(100, Math.max(0, verdict.bar))}%` }}
        />
      </div>
      <p className="verdict-rationale">{verdict.rationale}</p>
    </section>
  )
}

export function RecoveryPlan({
  verdict,
  practicePriorities,
  drillError,
  renderPriorityAction,
}: {
  verdict: Verdict
  practicePriorities: PracticePriority[]
  drillError?: string | null
  renderPriorityAction?: (priority: PracticePriority) => ReactNode
}) {
  return (
    <section className="report-question report-cta recovery-plan">
      <h2>
        {verdict.decision === 'no'
          ? 'You are not ready for this role yet.'
          : 'You are close, but not ready to pass this round consistently.'}
      </h2>
      <p>
        {practicePriorities.length === 1
          ? 'Start with this skill.'
          : 'Here are the two things to practise first.'}
      </p>
      {drillError && <p className="error">{drillError}</p>}
      <div className="practice-priority-list">
        {practicePriorities.map((priority, index) => (
          <article key={priority.tag} className="practice-priority">
            <div className="practice-priority-heading">
              <span className="practice-priority-number">
                Priority {index + 1}
              </span>
              <span
                className={`practice-priority-score band-${scoreBand(priority.score)}`}
              >
                {Math.round(priority.score)} / {SCORE_MAX}
              </span>
            </div>
            <h3>{formatTag(priority.tag)}</h3>
            <p>{priority.reason}</p>
            {renderPriorityAction?.(priority)}
          </article>
        ))}
      </div>
    </section>
  )
}

export function ReportHeader({
  report,
}: {
  report: Pick<Report, 'practice_tag' | 'profile' | 'session_type'>
}) {
  return (
    <div className="report-header">
      <h1>Interview report</h1>
      <p className="lede">
        {report.practice_tag
          ? `Practice · ${formatTag(report.practice_tag)}`
          : `${report.profile?.role} · ${report.profile?.seniority}`}{' '}
        · {SESSION_LABELS[report.session_type]}
      </p>
      <details className="answer-key scoring-legend">
        <summary>How scoring works</summary>
        <p>
          Every answer is scored 1–5 on four dimensions, strictly against a
          rubric frozen before the interview began. The overall is those four
          mapped onto 0–100 (a 3/5 is 50, a 5/5 is 100):
        </p>
        <ul>
          <li>
            <strong>Correctness</strong> — is what you said technically
            right? Wrong claims score low even when said confidently.
          </li>
          <li>
            <strong>Depth</strong> — did you go past the surface:
            trade-offs, failure modes, the <em>why</em> behind the choice?
          </li>
          <li>
            <strong>Structure</strong> — did the answer have a shape
            (context → reasoning → conclusion), or did it ramble?
          </li>
          <li>
            <strong>Communication</strong> — was it clear and precise, with
            correct terms used correctly?
          </li>
        </ul>
        <p>
          Every evidence quote is verified verbatim against your transcript,
          and every "missing" point must come from the frozen answer key —
          the judge can't invent criteria after the fact.
        </p>
      </details>
    </div>
  )
}

export function ReportScorecard({
  verdict,
  questions,
}: {
  verdict: Verdict
  questions: ReportQuestion[]
}) {
  const dimensions = dimensionAverages(
    questions.map((question) => question.evaluation.scores),
  )

  return (
    <section className="report-scorecard">
      <div className="scorecard-overall">
        <span className="scorecard-overall-value">{verdict.overall}</span>
        <span className="scorecard-overall-max">/ {SCORE_MAX}</span>
        <span className="scorecard-overall-bar">{verdict.bar} to pass</span>
      </div>
      <div className="scorecard-bars">
        {DIMENSIONS.map((dimension) => (
          <ScoreBar
            key={dimension.key}
            label={dimension.label}
            score={dimensions[dimension.key]}
          />
        ))}
      </div>
    </section>
  )
}

export function ReportQuestionCard({ question }: { question: ReportQuestion }) {
  return (
    <section className="report-question">
      <header>
        <span className="question-index">Q{question.position + 1}</span>
        <span className="question-type">{question.qtype.replace('_', ' ')}</span>
        {question.evaluation.judge_model === 'skipped' && (
          <span className="skipped-badge">Skipped</span>
        )}
        {answeredIn(question.turns) && (
          <span className="question-time">
            {answeredIn(question.turns)}
          </span>
        )}
        <span
          className={`question-score band-${scoreBand(overallOf(question.evaluation.scores))}`}
        >
          {overallOf(question.evaluation.scores)} / {SCORE_MAX}
        </span>
      </header>

      <h2>{question.text}</h2>
      <p className="qtype-intent">{QUESTION_TYPE_INTENT[question.qtype]}</p>

      <div className="score-bars">
        {DIMENSIONS.map((dimension) => (
          <ScoreBar
            key={dimension.key}
            label={dimension.label}
            score={toHundred(question.evaluation.scores[dimension.key])}
          />
        ))}
      </div>

      {/* the rubric stays open — the gap against a frozen key is the point
          of the report. ✓/✗ shows the deduction came from the rubric, not
          an opinion invented after the fact. */}
      <RubricChecklist
        requiredPoints={question.answer_key.required_points}
        strongSignals={question.answer_key.strong_signals}
        missingPoints={question.evaluation.missing_points}
      />

      {candidateTurns(question.turns).length > 0 && (
        <details className="report-disclosure">
          <summary>Your answer</summary>
          {candidateTurns(question.turns).map((turn, index) => (
            <blockquote key={turn.id}>
              {turn.is_skip
                ? '(skipped)'
                : candidateTurns(question.turns).length > 1
                  ? `${index === 0 ? 'Initial answer' : 'Follow-up answer'}: ${turn.content}`
                  : turn.content}
            </blockquote>
          ))}
        </details>
      )}

      {question.evaluation.evidence.length > 0 && (
        <details className="report-disclosure">
          <summary>Evidence — what helped and what hurt</summary>
          <EvidenceList evidence={question.evaluation.evidence} />
        </details>
      )}

      <details className="report-disclosure">
        <summary>What a strong answer could include</summary>
        <p>{question.evaluation.model_answer}</p>
      </details>

      <details className="answer-key">
        <summary>Answer key (revealed after interview)</summary>
        <h4>Required</h4>
        <ul>
          {question.answer_key.required_points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        {question.answer_key.strong_signals.length > 0 && (
          <>
            <h4>Strong signals</h4>
            <ul>
              {question.answer_key.strong_signals.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </>
        )}
        {question.answer_key.red_flags.length > 0 && (
          <>
            <h4>Red flags</h4>
            <ul>
              {question.answer_key.red_flags.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </>
        )}
      </details>
    </section>
  )
}
