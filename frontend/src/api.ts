export type User = {
  id: string
  email: string
  created_at: string
  resume_text: string | null
}

export type QuestionType =
  | 'warmup'
  | 'behavioral'
  | 'technical'
  | 'system_design'

export type SessionType = 'screen' | 'round' | 'full_loop'

export type Profile = {
  role: string
  seniority: string
  stack: string[]
  competencies: string[]
  resume_claims: string[]
}

export type InterviewQuestion = {
  position: number
  qtype: QuestionType
  text: string
}

export type Turn = {
  id: string
  role: 'interviewer' | 'candidate'
  content: string
  is_probe: boolean
  is_skip: boolean
  question_position: number
  created_at: string
}

export type InterviewState = {
  id: string
  status: string
  session_type: SessionType
  practice_tag: string | null
  // null for practice drills and while preparing
  profile: Profile | null
  question_count: number
  current_question_position: number | null
  awaiting_answer: boolean
  current_question: InterviewQuestion | null
  turns: Turn[]
}

// Text size caps — mirror MAX_*_CHARS in the backend schemas (these inputs
// go into paid LLM prompts). Textareas use them as maxLength so the UI
// can't send something the API would reject.
export const MAX_JD_CHARS = 20_000
export const MAX_RESUME_CHARS = 20_000
export const MAX_ANSWER_CHARS = 10_000

// exactly one of jd_text / practice_tag
export type CreateInterviewInput = {
  jd_text?: string
  practice_tag?: string
  resume_text?: string
  session_type?: SessionType
}

export type Scores = {
  correctness: number
  depth: number
  structure: number
  communication: number
}

export type EvidenceItem = {
  claim: string
  quote: string
  // true when the quote earns credit toward the rubric, false when it exposes
  // a gap or weakness; older evidence without the field loads as credit
  supports: boolean
}

export type AnswerKey = {
  required_points: string[]
  strong_signals: string[]
  red_flags: string[]
}

export type ReportQuestion = {
  position: number
  qtype: QuestionType
  text: string
  tags: string[]
  answer_key: AnswerKey
  turns: Turn[]
  evaluation: {
    scores: Scores
    evidence: EvidenceItem[]
    missing_points: string[]
    model_answer: string
    judge_model: string
  }
}

export type Verdict = {
  decision: 'pass' | 'borderline' | 'no'
  headline: string
  rationale: string
  // pass threshold and achieved overall, both on the 0-100 scale (the 1-5
  // dimension scores mapped via (avg-1)/4*100); bar rises with seniority
  bar: number
  overall: number
}

export type PracticePriority = {
  tag: string
  score: number
  reason: string
}

export type SkillScoreChange = {
  tag: string
  previous_score: number
  current_score: number
}

// The interview a retake retook. A retake gets fresh questions, so attempts
// compare by overall and by skill tags both tested — never question by question.
export type PreviousAttempt = {
  interview_id: string
  finished_at: string
  decision: Verdict['decision']
  overall: number
  // only tags both attempts tested, sorted by tag
  skill_changes: SkillScoreChange[]
}

export type Report = {
  id: string
  status: 'complete'
  // null for practice drills
  profile: Profile | null
  practice_tag: string | null
  session_type: SessionType
  finished_at: string
  verdict: Verdict
  practice_priorities: PracticePriority[]
  questions: ReportQuestion[]
  // null unless this is a retake of a still-visible, completed interview
  previous_attempt: PreviousAttempt | null
  // null unless the owner opted into a public share link
  share_token: string | null
}

// Anonymous public report returned by GET /api/shared/:token (no private IDs)
export type SharedReport = Omit<
  Report,
  'id' | 'previous_attempt' | 'share_token'
>

export type InterviewSummary = {
  id: string
  status: string
  session_type: SessionType
  practice_tag: string | null
  role: string | null
  seniority: string | null
  question_count: number
  // mean of the per-question scores, on the 0-100 scale; null until judged
  overall_score: number | null
  created_at: string
  finished_at: string | null
}

export type Quota = {
  limit: number
  used_today: number
  remaining: number
  resets_at: string
  site_cap_reached: boolean
}

export type Skill = {
  tag: string
  // running average on the 0-100 scale
  average: number
  evaluation_count: number
  updated_at: string
  // latest-interview average minus previous (0-100 scale); null until 2 interviews
  trend: number | null
}

export type SkillAnswer = {
  interview_id: string
  interview_created_at: string
  position: number
  qtype: QuestionType
  question_text: string
  candidate_answers: string[]
  scores: Scores
  evidence: EvidenceItem[]
  missing_points: string[]
  judge_model: string
}

export type SkillDetail = {
  tag: string
  average: number
  evaluation_count: number
  answers: SkillAnswer[]
}

// one answer's judged runs — run index ("0", "1", ...) → values; spread is
// per-dimension max−min, present only when the stability suite ran (≥2 runs)
export type FixtureAnswerRuns = {
  overall_by_run: Record<string, number>
  scores_by_run: Record<string, Record<string, number>>
  spread?: Record<string, number>
}

export type FixtureResults = {
  ordering_ok?: boolean
  bad?: FixtureAnswerRuns
  mediocre?: FixtureAnswerRuns
  strong?: FixtureAnswerRuns
}

export type JudgeResults = {
  judge_backend: string
  judge_model: string
  generated_at: string
  evaluations: number
  grounding: { quotes_total: number; quotes_grounded: number; rate: number | null }
  key_adherence: { points_total: number; points_matched: number; rate: number | null }
  fixtures: Record<string, FixtureResults>
}

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  })
  if (!response.ok) {
    let detail = response.statusText
    try {
      const body = await response.json()
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      // non-JSON error body; keep statusText
    }
    throw new ApiError(response.status, detail)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  me: () => request<User>('/api/me'),

  register: (email: string, password: string) =>
    request<User>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  login: (email: string, password: string) =>
    request<User>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),

  // permanent: cascades interviews, evaluations, skills, sessions
  deleteMe: () => request<void>('/api/me', { method: 'DELETE' }),

  // blank clears the saved resume
  saveResume: (resumeText: string) =>
    request<User>('/api/me/resume', {
      method: 'PUT',
      body: JSON.stringify({ resume_text: resumeText }),
    }),

  createInterview: (input: CreateInterviewInput) =>
    request<{ id: string; status: 'ready' | 'preparing' }>('/api/interviews', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  waitUntilInterviewReady: async (
    id: string,
    options?: { intervalMs?: number; timeoutMs?: number },
  ): Promise<InterviewState> => {
    const intervalMs = options?.intervalMs ?? 1000
    const timeoutMs = options?.timeoutMs ?? 120_000
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const state = await api.getInterview(id)
      if (state.status === 'ready') return state
      if (state.status === 'abandoned') {
        throw new ApiError(
          422,
          'Could not prepare the interview from that job description.',
        )
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }

    throw new ApiError(504, 'Interview preparation timed out.')
  },

  // judging runs server-side after finish (too slow for one request), so poll
  // the interview state until the report is ready
  waitUntilJudged: async (
    id: string,
    options?: { intervalMs?: number; timeoutMs?: number },
  ): Promise<void> => {
    const intervalMs = options?.intervalMs ?? 1500
    const timeoutMs = options?.timeoutMs ?? 180_000
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const state = await api.getInterview(id)
      if (state.status === 'complete') return
      // background judging failed and handed the interview back
      if (state.status === 'in_progress') {
        throw new ApiError(500, 'Judging failed — please finish again.')
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }

    throw new ApiError(504, 'Judging timed out.')
  },

  getQuota: () => request<Quota>('/api/quota'),

  // fresh interview from a previous one's stored JD/tag, same session type
  retakeInterview: (id: string) =>
    request<{ id: string; status: 'ready' | 'preparing' }>(
      `/api/interviews/${id}/retake`,
      { method: 'POST' },
    ),

  listInterviews: () =>
    request<{ interviews: InterviewSummary[] }>('/api/interviews'),

  getInterview: (id: string) =>
    request<InterviewState>(`/api/interviews/${id}`),

  startInterview: (id: string) =>
    request<InterviewState>(`/api/interviews/${id}/start`, { method: 'POST' }),

  submitAnswer: (id: string, text: string) =>
    request<InterviewState>(`/api/interviews/${id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  // honest bail-out: advances immediately, judged at floor scores
  skipQuestion: (id: string) =>
    request<InterviewState>(`/api/interviews/${id}/skip`, { method: 'POST' }),

  finishInterview: (id: string) =>
    request<InterviewState>(`/api/interviews/${id}/finish`, { method: 'POST' }),

  getReport: (id: string) => request<Report>(`/api/interviews/${id}/report`),

  shareReport: (id: string) =>
    request<{ share_token: string }>(`/api/interviews/${id}/share`, {
      method: 'POST',
    }),

  revokeReportShare: (id: string) =>
    request<void>(`/api/interviews/${id}/share`, { method: 'DELETE' }),

  getSharedReport: (shareToken: string) =>
    request<SharedReport>(`/api/shared/${encodeURIComponent(shareToken)}`),

  // soft delete: hidden everywhere, skill averages recomputed server-side
  deleteInterview: (id: string) =>
    request<void>(`/api/interviews/${id}`, { method: 'DELETE' }),

  getSkills: () => request<{ skills: Skill[] }>('/api/skills'),

  // tag contains a slash ("databases/indexing") — passed through raw,
  // matched server-side by the {tag:path} route
  getSkillDetail: (tag: string) => request<SkillDetail>(`/api/skills/${tag}`),

  methodology: () =>
    request<{ results: JudgeResults[] }>('/api/methodology'),
}
