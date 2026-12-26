# Tech Spec (as-built)

What actually exists, updated as it changes.

## Stack (as of milestone 1)

- Python 3.13 (pinned in `backend/.python-version`), uv-managed.
- FastAPI + uvicorn. Single package, src layout: project `ask-harder-backend`,
  import name `app` (`uvicorn app.main:app`).
- Postgres 17 via docker-compose (dev: only postgres is containerized; the
  app runs natively with `uvicorn --reload`).
- Config: pydantic-settings (`app/config.py`) reads the **repo-root** `.env`;
  in prod the file is absent and real env vars take over. `DATABASE_URL` is
  required — startup fails fast without it. DeepSeek model ids are per-role
  (`DEEPSEEK_INTAKE_MODEL`, `DEEPSEEK_PLAN_MODEL`, `DEEPSEEK_INTERVIEWER_MODEL`);
  v4 thinking is one global switch (`DEEPSEEK_THINKING`, `DEEPSEEK_REASONING_EFFORT`).
  Anthropic judge model via `ANTHROPIC_JUDGE_MODEL`. See `.env.example`.
- DB: SQLAlchemy 2.0 typed ORM (`Mapped[]`), async engine on asyncpg.
  `app/db/base.py` defines `Base` with a constraint **naming convention**;
  `app/db/session.py` exposes `get_session()` (one session per request,
  `expire_on_commit=False`). Models in `app/db/models.py`.
- Migrations: Alembic (async template) in `backend/alembic/`. `env.py` pulls
  the URL from app settings and metadata from `Base` — `alembic.ini` holds no
  URL. Every schema change ships as a migration; no `create_all`.
- Tests: pytest + FastAPI TestClient, in `backend/tests/`.
- Frontend: Vite +   React 19 + TypeScript in `frontend/`. `api.ts` is the
  single typed fetch wrapper. Dev: Vite proxies `/api` → `127.0.0.1:8000`
  (same-origin, cookies work, no CORS). `react-router-dom` routes:
  `/`, `/interviews/new`, `/interviews/:id`, `/interviews/:id/report`,
  `/r/:token` (public anonymous read-only shared report),
  `/skills`, `/skills/*` (splat, not `:tag` — tags contain slashes),
  `/profile` (account stats client-side from existing endpoints + delete
  account via `DELETE /api/me`; header email links here).
  Chat page uses `EventSource` on `/api/interviews/:id/stream`.
- URL scheme: **all API routes under `/api`**; `/health` unprefixed (infra
  probes). Page routes and API routes must never share a path — prod serves
  the SPA and API from one origin.

## LLM components

- All LLM I/O is typed (`app/schemas.py`); no raw-string parsing anywhere.
- Four components as `@runtime_checkable` Protocols
  (`app/llm/interfaces.py`): IntakeParser, PlanGenerator, Interviewer,
  Judge. `LLM_BACKEND` config (`mock`|`deepseek`): mock = all four on
  `MockBackend`; deepseek = `DeepSeekIntakeParser` + `DeepSeekPlanGenerator`
  (OpenAI-compatible API, JSON mode, Pydantic validation) wired through
  `CompositeLlmBackend` with `DeepSeekInterviewer` + `AnthropicJudge`
  (Claude Sonnet 4.6, `messages.parse()`). DeepSeek v4 thinking mode
  (`extra_body.thinking`, `reasoning_effort`) is built in `deepseek_common.py`
  and applied to intake, plan, and interviewer from env.
- Context starvation is type-enforced: Interviewer receives
  `InterviewQuestion` (no answer_key field), Judge receives
  `PlannedQuestion` (with key). `PlannedQuestion.public()` strips the key.
- Interviewer: `stream_respond()` yields token deltas; `respond()` accumulates.
  DeepSeek uses `[[DONE]]` to signal advance; backend `parse_interviewer_output()`
  enforces max 2 probes. Planned questions stream in fixed-size chunks on
  `start`/advance (no LLM call).
- Judge: `AnthropicJudge` calls `messages.parse(output_format=Evaluation)` with
  adaptive thinking. Post-validation in `judge_common`: evidence quotes must be
  verbatim substrings of candidate turns (one retry, then strip invalid quotes);
  `missing_points` filtered to answer-key strings. `judge_model` column stores
  the Anthropic model id (e.g. `claude-sonnet-4-6`).
- Evidence polarity: each `EvidenceItem` carries `supports` (bool) — true when
  the grounded quote earns credit toward the key, false when it exposes a gap.
  The judge is prompted to return both kinds. Defaults `True`, so evidence
  stored before the field existed loads as credit. Rendered as +/− in the
  report and skill-detail evidence lists (`frontend/src/EvidenceList.tsx`).
- Report legibility (frontend-only, no contract change): each report question
  shows its `required_points` as a ✓/✗ checklist (covered vs. in
  `missing_points`) with an `n/m covered` tally, plus any missed strong
  signals — so a deduction reads as a rubric tally, not the judge's opinion.
  A per-`qtype` intent line (`frontend/src/qtypeMeta.ts`) names the axis the
  question is scored on (story / ownership / correctness / trade-offs), shown
  live above the answer box and on the report. Category-level only — never the
  frozen key.
- Scoring scale: the judge scores each answer 1–5 on four dimensions
  (correctness, depth, structure, communication) — the honest resolution an
  LLM can reproduce, and what storage (`scores_json`, `skill_scores.score_sum`)
  and the eval harness keep. Everything user-facing (overall, verdict
  `bar`/`overall`, skill `average`/`trend`) is mapped to 0–100 only at the
  output boundary via `to_hundred` in `app/skills/service.py`:
  `25 × avg − 25` (1→0, 3→50, 5→100). The map is affine, so a stored running
  average converts directly (`25 × score_sum/count − 25`) and a trend scales
  ×25 — no migration, and pre-existing 1–5 data renders correctly. Per-
  dimension chips stay 1–5 in the UI.
- Eval harness (`backend/evals/`): four suites (ordering,
  stability, grounding, key adherence) over 10 committed fixtures (question
  + answer key + bad/mediocre/strong answers). Judge selected via
  `EVAL_JUDGE` env (`mock` default, `anthropic`). Evals assert on
  `evaluate_raw()` — one un-validated model call — because the production
  `evaluate()` pipeline would make grounding/adherence pass by construction.
  Each session writes `evals/results/<judge>.json` (the `/methodology` data
  source). Stability is marker-gated (`-m "not stability"` skips its 60
  extra calls). See `docs/testing.md` for how to run.

## Auth

- Passwords: argon2 via argon2-cffi (rehash-on-login when params change).
- Sessions: DB-backed. Cookie holds a random 256-bit token; the `sessions`
  table stores its **sha256** (a DB leak yields no usable tokens). Cookie is
  HTTP-only, SameSite=lax, `secure` outside dev, TTL 14 days
  (`SESSION_TTL_DAYS`).
- `get_current_user` dependency: cookie → sha256 → join to user, expiry
  checked in SQL. Login failures are a generic 401 (no email enumeration).

## Data model (as-built)

- `users`: `id` UUID pk (client-generated uuid4), `email` varchar(255)
  unique, `password_hash` varchar(255), `created_at` timestamptz
  `server_default now()`.
- `sessions`: `id` UUID pk, `token_hash` char-64 unique, `user_id` FK →
  users **ON DELETE CASCADE**, `created_at`, `expires_at` timestamptz.
  Cascade is the model for all future user-owned tables.
- `interviews`: `id` UUID pk, `user_id` FK → users CASCADE, `status`
  enum (`preparing|ready|in_progress|judging|complete|abandoned`),
  `jd_text`, `resume_text`, `profile_json` JSONB,
  `session_type` enum (`screen|round|full_loop`, default `round`),
  `practice_tag` text nullable (set for skill drills instead of jd_text),
  `deleted_at` timestamptz nullable (soft delete),
  `share_token` varchar(64) unique nullable (opt-in anonymous public report link;
  cleared on revoke or soft delete),
  `retake_of_interview_id` FK → interviews **SET NULL**, nullable (the
  interview a retake retook; null for first attempts),
  `current_question_position` int nullable, `created_at`, `finished_at`.
- `questions`: `id` UUID pk, `interview_id` FK CASCADE, `position` int,
  unique `(interview_id, position)`, `qtype` enum, `text`, `answer_key_json`
  JSONB, `tags` TEXT[].
- `turns`: `id` UUID pk, `interview_id` + `question_id` FKs CASCADE,
  `role` enum (`interviewer|candidate`), `content`, `is_probe` bool,
  `created_at` (set explicitly on insert when multiple turns share a request).
- `evaluations`: `id` UUID pk, `interview_id` + `question_id` FKs CASCADE,
  `scores_json`, `evidence_json`, `missing_points_json` JSONB,
  `model_answer`, `judge_model`, `created_at`.
- `skill_scores`: `id` UUID pk, `user_id` FK → users CASCADE, `tag` text,
  `score_sum` float, `evaluation_count` int, `updated_at` timestamptz;
  unique `(user_id, tag)`. Running sum + count — average on read. Updated
  in `finish()` per judged answer (full overall score per tag).

## Interview flow (as-built)

- Backend-owned state machine in `app/interviews/state_machine.py` +
  `InterviewService`. Mock path runs intake + plan inline on create
  (`preparing→ready`), judge inline on finish (`judging→complete`).
- Per question: ASK → AWAIT_ANSWER → (PROBE → AWAIT_ANSWER)×≤2 → NEXT.
  Interviewer reply is advisory; backend enforces probe cap and index.
- Session types (named like real hiring stages): `screen` = 3 questions,
  `round` = 5 (default), `full_loop` = 7. Planner prompt mixes per count.
  Question count from plan only. (Replaced the old `dev_mode` bool —
  migration `d4e5f6a7b8c9` backfilled true→screen, false→full_loop.)

## Endpoints

- `GET /health` → `{status, env}` — liveness probe / smoke test.
- `POST /api/auth/register` → 201 UserOut + session cookie (auto-login);
  409 duplicate email; 422 invalid email / password < 8 chars; 429 over
  5 registrations/hour per IP.
- `POST /api/auth/login` → 200 UserOut + session cookie; 401 invalid;
  429 (+ `Retry-After`) over 5 *failed* attempts per email per 5 min
  (reset on success) or 20 attempts per IP per 5 min. The per-email lock
  is checked *before* the password, so a locked email rejects even the
  correct password until the window ends. Limits live in
  `app/auth/rate_limit.py` — in-memory fixed windows, per process
  (single-instance app); per-IP keys use the leftmost X-Forwarded-For entry.
- `POST /api/auth/logout` → 204, deletes session row, clears cookie
  (idempotent).
- `GET /api/me` → 200 UserOut; 401 without valid session.
- `DELETE /api/me` → 204, deletes user (sessions cascade), clears cookie.
- `PUT /api/me/resume` → 200 UserOut; saves `users.resume_text` (blank/null
  clears); 422 over 20,000 chars. UserOut now carries `resume_text`; the intake form prefills an
  untouched resume field from it.
- `POST /api/interviews` → 201 `{id, status: "ready"}` (mock) or 202
  `{id, status: "preparing"}` (deepseek, background intake+plan); body
  body has exactly one of `jd_text` / `practice_tag` (422 otherwise), plus
  `resume_text?`, `session_type?`. Size caps (422 over, checked before any
  row or quota use): `jd_text` / `resume_text` 20,000 chars, `practice_tag`
  100; the answer `text` on `/answer` is capped at 10,000. Every free-text
  input feeds a paid LLM prompt, so none is unbounded; frontend textareas
  mirror the caps as `maxLength`. A `practice_tag` interview is a skill
  drill: intake parsing is skipped (profile stays null), the planner gets
  the tag + the user's current average (`generate_practice` on the
  PlanGenerator protocol), and every generated question carries the drilled
  tag (enforced server-side). Intake/plan failure → `abandoned`.
  429 when the daily quota is spent (`DAILY_INTERVIEW_LIMIT`, default 5
  per UTC calendar day) — counted from the interviews table itself, so
  abandoned interviews are refunded by exclusion; checked before any LLM
  call. Known race: concurrent creates at the boundary can exceed by one.
- `DELETE /api/interviews/{id}` → 204; **soft** delete (`deleted_at`) —
  hidden from history/state/report/skills, but still counted by the quota
  (a hard delete would allow create→delete→create loops around the daily
  limit). Affected skill_scores are rebuilt from surviving evaluations
  (`recompute_skill_scores`) so averages keep matching the receipts.
- `POST /api/interviews/{id}/retake` → fresh interview from the source's
  stored `jd_text`/`practice_tag` + `resume_text` + `session_type`, new
  plan; same 201/202 shape as create; 404 not owned, 429 quota. Stores
  the source in `retake_of_interview_id`.
- `GET /api/quota` → 200 `{limit, used_today, remaining, resets_at}`;
  401 without session. Rendered on intake (counter + disabled submit at
  zero) and profile.
- `GET /api/interviews` → 200 `{interviews: [...]}` — the caller's
  interviews newest-first (cap 50, no pagination yet). Each summary:
  `{id, status, session_type, practice_tag, role, seniority, question_count, overall_score,
  created_at, finished_at}`; `role`/`seniority` null until intake parses,
  `overall_score` (mean of per-question score averages, on the 0–100 scale)
  null until judged.
  Rendered by the `/interviews` history page.
- `GET /api/interviews/{id}` → interview state (status, current question,
  turns, `awaiting_answer`, parsed `profile` — null for drills/preparing);
  404 if not owned. The SPA shows a pre-start confirmation card from this
  (parsed role/stack or drilled tag) — interviews no longer auto-start on
  page load; the user clicks Start explicitly.
- `POST /api/interviews/{id}/start` → `ready→in_progress`, presents Q1;
  409 on wrong status. `start` and `finish` load the interview with
  `SELECT … FOR UPDATE`, so a concurrent duplicate waits, then gets 409
  instead of presenting Q1 twice or judging twice. `/answer` and `/skip`
  are deliberately not locked: a lock would turn a concurrent duplicate
  into a silently recorded second answer (today it fails on the unique
  turn sequence and the data stays clean).
- `POST /api/interviews/{id}/answer` → body `{text}`; stores answer, may
  probe or advance; 409 if not awaiting answer.
- `POST /api/interviews/{id}/finish` → marks `in_progress→judging` and
  returns immediately; real-backend judging runs out-of-band (one HTTP
  request can't span all judge calls under Heroku's 30s router timeout),
  moving `judging→complete`. The client polls interview state (and watches
  the SSE stream for `interview_complete`) until the report is ready; if
  background judging fails it reverts `judging→in_progress` so finish can be
  retried. Mock judges inline and returns `complete` directly. 409 if not all
  questions answered.
- **Orphan recovery.** Background prepare/judge tasks live in the web
  process, so a restart (every deploy, Heroku's daily cycle, a crash) kills
  them. A FastAPI `lifespan` startup sweep (`recover_orphaned_interviews`)
  moves every `preparing` row to `abandoned` (quota refunded) and every
  `judging` row back to `in_progress` (Finish again) — safe only because the
  app runs as a single instance. Any exception in background preparation
  (not just `LlmError`; DeepSeek outages raise `openai.APIError`) also
  abandons the interview. DeepSeek clients use a 120s httpx timeout — the
  max silence between bytes, not a total cap.
- `POST /api/interviews/{id}/skip` → records a candidate turn flagged
  `is_skip` ("(skipped)") and advances immediately — no probe. At finish,
  a question whose only candidate turns are skips is judged
  deterministically (floor scores, no evidence, missing = full key,
  `judge_model="skipped"`) with no LLM call; skipping only a probe after
  a real answer still goes to the real judge. Floor scores feed skill
  tags — skipping isn't free, but it's labeled as what it was.
- `POST /api/interviews/{id}/share` → 200 `{share_token}` (idempotent for
  completed owned interviews; 409 if not `complete`, 404 if not owned).
  `DELETE /api/interviews/{id}/share` → 204 (revokes the token).
  `GET /api/shared/{share_token}` → public (no auth), 200 anonymous report
  omitting `id`, `previous_attempt`, `share_token`, and `profile.resume_claims`;
  404 if missing, revoked, or deleted.
- `GET /api/interviews/{id}/report` → full report with answer keys; 409
  until `complete`. Includes a `verdict` (`pass`|`borderline`|`no` +
  headline + grounded rationale + `bar`/`overall`) synthesized
  deterministically from the per-question scores in `app/interviews/verdict.py`
  — no LLM call, no stored column. Banding runs on the native 1–5 average;
  `bar`/`overall` are surfaced on the 0–100 scale (see Scoring scale). Pass/
  borderline thresholds rise with seniority (junior 3.0/2.2 → 50/30, senior
  4.0/3.0 → 75/50, staff/principal 4.3/3.3 → 82.5/57.5); drills and unknown
  seniority use the mid bar (3.5/2.6 → 62.5/40). The rationale names the
  weakest question (by tag) and the weakest scoring dimension. Non-passing
  reports also include up to two deterministic `practice_priorities`
  (`tag`, 0–100 `score`, grounded `reason`), ranked by the current interview's
  per-tag average. Reasons name the weakest dimension and missed rubric-point
  count. They are derived at read time with no LLM call or stored column.
  Retakes also include `previous_attempt` (`interview_id`, `finished_at`,
  `decision`, 0–100 `overall`, `skill_changes: [{tag, previous_score,
  current_score}]`), recomputed at read time from the retaken interview's
  stored scores and its own profile. A retake has a fresh plan, so it
  compares overall and the tags both attempts tested — never question by
  question. Null for first attempts, or when the retaken interview is
  deleted or not complete.
- `GET /api/interviews/{id}/stream` → SSE (`text/event-stream`). Events:
  `question`, `token`, `interviewer_done`, `interview_complete`. Probes
  stream one `token` per LLM delta; planned questions chunk text. `InterviewEventBus` (in-process)
  bridges REST mutations to open streams; complete interviews replay
  `interview_complete` and close. Streamable statuses: `ready`,
  `in_progress`, `judging` (a page reloaded mid-judging waits here for
  `interview_complete`), `complete`; 409 otherwise. The endpoint closes its
  DB session before streaming — FastAPI would otherwise keep it (and a
  pooled connection) until the tab closes.
- `GET /api/methodology` → public (no auth): committed judge-eval artifacts
  from `backend/evals/results/*.json`, validated against `JudgeResults`,
  real judges sorted before the mock self-test. Rendered by the
  `/methodology` page (also public — the SPA router wraps both auth states).
- `GET /api/skills` → 200 `{skills: [{tag, average, evaluation_count,
  updated_at, trend}]}` sorted weakest-first; 401 without session. Populated
  when interviews finish. `average`/`trend` are on the 0–100 scale.
  `trend` = latest-interview average minus the previous interview's on that
  tag (computed from evaluations, then scaled ×25 onto 0–100); null until
  the tag is judged in two interviews.
- `GET /api/skills/{tag}` → 200 `{tag, average, evaluation_count, answers: [...]}` —
  every judged answer on the tag (question, candidate turns, scores, evidence,
  missing points, judge model, interview id/date), newest interview first.
  `{tag:path}` route because tags contain slashes; 404 when the user has no
  score for the tag. Answers predating skill tracking can appear without
  being counted in `evaluation_count` (dev-data artifact only).

## Run

```powershell
docker compose up -d postgres

# from backend/
uv sync
uv run alembic upgrade head               # apply migrations
uv run uvicorn app.main:app --reload      # http://127.0.0.1:8000
uv run pytest

# new migration after model changes
uv run alembic revision --autogenerate -m "describe change"

# from frontend/  (dev server proxies /api to the backend)
npm install
npm run dev                               # http://localhost:5173
npm run build                             # type-check + production build
```

## Judging timing logs

Filter the API server logs by `judging stage=` and `interview_id`. Each stage emits start and end records.
Run duration includes database work through completion publication. Question duration covers scoring,
including the deterministic skipped-question path. Each Anthropic SDK call records its question position,
application attempt number, and reason. Any internal SDK transport retries are included in that call's
elapsed time. End records carry elapsed milliseconds and an outcome. Only timing and identifiers are logged.
