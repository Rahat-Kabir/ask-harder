import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  api,
  type InterviewSummary,
  type Quota,
  type Skill,
} from './api'
import { formatTag, SESSION_LABELS } from './formatTag'
import { SCORE_MAX } from './scoring'
import { useDrill } from './useDrill'

type Briefing = {
  skills: Skill[]
  quota: Quota | null
  interviews: InterviewSummary[]
}

// what to do today: a dropping skill beats the merely-weakest one
function suggestedAction(
  skills: Skill[],
): { skill: Skill; heading: string; reason: string } | null {
  const dropping = skills
    .filter((skill) => skill.trend !== null && skill.trend < 0)
    .sort((a, b) => (a.trend ?? 0) - (b.trend ?? 0))[0]
  if (dropping) {
    const dropAmount = Math.abs(Math.round(dropping.trend ?? 0))
    return {
      skill: dropping,
      heading: `Drill ${formatTag(dropping.tag)}`,
      reason: `Dropped ${dropAmount} ${dropAmount === 1 ? 'point' : 'points'} since your previous interview (now ${Math.round(dropping.average)} / ${SCORE_MAX}).`,
    }
  }
  const weakest = skills[0]
  if (weakest) {
    return {
      skill: weakest,
      heading: `Drill ${formatTag(weakest.tag)}`,
      reason: `Your lowest tracked skill at ${Math.round(weakest.average)} / ${SCORE_MAX} across ${weakest.evaluation_count} ${weakest.evaluation_count === 1 ? 'answer' : 'answers'}.`,
    }
  }
  return null
}

function interviewLabel(interview: InterviewSummary): string {
  if (interview.practice_tag) {
    return `Practice · ${formatTag(interview.practice_tag)}`
  }
  if (interview.role) {
    return `${interview.role} · ${interview.seniority}`
  }
  return SESSION_LABELS[interview.session_type]
}

export function Home() {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const { startDrill, drilling, drillError } = useDrill()

  useEffect(() => {
    Promise.all([api.getSkills(), api.getQuota(), api.listInterviews()])
      .then(([skillsData, quota, interviewsData]) =>
        setBriefing({
          skills: skillsData.skills,
          quota,
          interviews: interviewsData.interviews,
        }),
      )
      // overview degrades cleanly if any summary call fails
      .catch(() => setBriefing(null))
  }, [])

  const interviews = briefing?.interviews ?? []
  const skills = briefing?.skills ?? []
  const quota = briefing?.quota ?? null

  const activeInterview = interviews.find((interview) =>
    ['ready', 'in_progress', 'judging'].includes(interview.status),
  )
  const lastReport = interviews.find(
    (interview) =>
      interview.status === 'complete' && interview.overall_score !== null,
  )
  const completedCount = interviews.filter(
    (interview) => interview.status === 'complete',
  ).length
  const weakest = skills[0] ?? null
  const action = suggestedAction(skills)
  const hasActivity = interviews.length > 0
  const quotaBlocked =
    quota !== null && (quota.remaining === 0 || quota.site_cap_reached === true)

  return (
    <main className="workspace-page ts-spotlight home-workspace">
      <h1 className="title">
        {hasActivity ? 'Workspace' : 'Start your first interview'}
      </h1>

      <div className="scope workspace-scope">
        {quota && (
          <span className="scope-pill">
            {quota.site_cap_reached
              ? 'Site daily cap reached · resets 00:00 UTC'
              : `${quota.remaining} of ${quota.limit} interviews left today`}
          </span>
        )}
      </div>

      <div className="work workspace-main">
        {activeInterview && (
          <section className="workspace-card workspace-card-accent">
            <div className="workspace-card-head">
              <h2>Resume interview</h2>
              <span className={`status-badge status-${activeInterview.status}`}>
                {activeInterview.status.replace('_', ' ')}
              </span>
            </div>
            <p className="workspace-card-copy">
              {interviewLabel(activeInterview)} ·{' '}
              {SESSION_LABELS[activeInterview.session_type]}
            </p>
            <div className="workspace-card-actions">
              <Link
                to={`/interviews/${activeInterview.id}`}
                className="ts-button"
              >
                <span>Resume interview</span>
              </Link>
              <Link to="/interviews/new" className="secondary-button">
                Start a different interview
              </Link>
            </div>
          </section>
        )}

        {!activeInterview && action && (
          <section className="workspace-card">
            <h2>{action.heading}</h2>
            <p className="workspace-card-copy">{action.reason}</p>
            <p className="workspace-card-note">
              A focused 3-question drill targets this skill directly and updates
              your trend after grading.
            </p>
            {drillError && <p className="error">{drillError}</p>}
            <div className="workspace-card-actions">
              <button
                type="button"
                className="ts-button"
                onClick={() => startDrill(action.skill.tag)}
                disabled={drilling || quotaBlocked}
              >
                <span>
                  {drilling
                    ? 'Building drill…'
                    : `Drill ${formatTag(action.skill.tag)}`}
                </span>
              </button>
              <Link to="/interviews/new" className="secondary-button">
                New JD interview
              </Link>
            </div>
          </section>
        )}

        {!activeInterview && !action && (
          <section className="workspace-card">
            <h2>Paste a job description or pick a sample role</h2>
            <p className="workspace-card-copy">
              Ask Harder builds a tailored set of questions and a frozen answer
              key before question one begins. You confirm the parsed role and
              stack first, then answer with up to two adaptive follow-up probes
              per question.
            </p>
            <div className="workspace-card-actions">
              <Link to="/interviews/new" className="ts-button">
                <span>Start interview</span>
              </Link>
              <Link to="/sample" className="secondary-button">
                Read sample report
              </Link>
            </div>
          </section>
        )}
      </div>

      <aside className="detail workspace-rail" aria-label="Status and history">
        {hasActivity ? (
          <section className="workspace-rail-card">
            <h2>Current picture</h2>
            <dl className="rail-ledger">
              {lastReport && (
                <div className="rail-row">
                  <dt>Last report</dt>
                  <dd>
                    <Link to={`/interviews/${lastReport.id}/report`}>
                      <strong>
                        {Math.round(lastReport.overall_score ?? 0)} /{' '}
                        {SCORE_MAX}
                      </strong>{' '}
                      ·{' '}
                      {lastReport.practice_tag
                        ? 'Practice'
                        : SESSION_LABELS[lastReport.session_type]}
                    </Link>
                  </dd>
                </div>
              )}
              {weakest && (
                <div className="rail-row">
                  <dt>Weakest skill</dt>
                  <dd>
                    <Link to={`/skills/${weakest.tag}`}>
                      <strong>{formatTag(weakest.tag)}</strong> ·{' '}
                      {Math.round(weakest.average)}
                      {weakest.trend !== null && (
                        <span
                          className={
                            weakest.trend >= 0
                              ? 'skill-trend up'
                              : 'skill-trend down'
                          }
                        >
                          {' '}
                          {weakest.trend >= 0 ? '▲' : '▼'}
                          {Math.abs(Math.round(weakest.trend))}
                        </span>
                      )}
                    </Link>
                  </dd>
                </div>
              )}
              <div className="rail-row">
                <dt>Completed</dt>
                <dd>
                  <Link to="/interviews">
                    <strong>{completedCount}</strong>{' '}
                    {completedCount === 1 ? 'interview' : 'interviews'}
                  </Link>
                </dd>
              </div>
              <div className="rail-row">
                <dt>Tracked skills</dt>
                <dd>
                  <Link to="/skills">
                    <strong>{skills.length}</strong>{' '}
                    {skills.length === 1 ? 'skill' : 'skills'}
                  </Link>
                </dd>
              </div>
            </dl>
          </section>
        ) : (
          <section className="workspace-rail-card">
            <h2>How a session runs</h2>
            <dl className="rail-ledger">
              <div className="rail-row">
                <dt>Lengths</dt>
                <dd>Screen (3), Round (5), or Full loop (7) core questions</dd>
              </div>
              <div className="rail-row">
                <dt>Follow-ups</dt>
                <dd>Up to 2 probes per question when an answer stays vague</dd>
              </div>
              <div className="rail-row">
                <dt>Grading</dt>
                <dd>
                  Verbatim transcript quotes checked against a frozen rubric
                </dd>
              </div>
            </dl>
            <p className="rail-footer-link">
              <Link to="/methodology" className="landing-link">
                See how we test the judge
              </Link>
            </p>
          </section>
        )}
      </aside>
    </main>
  )
}
