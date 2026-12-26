import asyncio
import logging
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db.models import (
    Interview,
    InterviewStatus,
    InterviewTurn,
    Question,
    QuestionEvaluation,
    SessionType,
    TurnRole,
    User,
)
from app.db.session import new_session
from app.interviews.events import InterviewEventBus, StreamEventName, interview_events
from app.interviews.schemas import (
    CreateInterviewOut,
    EvaluationOut,
    InterviewListOut,
    InterviewStateOut,
    InterviewSummaryOut,
    PracticePriorityOut,
    PreviousAttemptOut,
    QuotaOut,
    ReportOut,
    ReportQuestionOut,
    SharedReportOut,
    ShareReportOut,
    SkillScoreChangeOut,
    TurnOut,
    VerdictOut,
)
from app.interviews.state_machine import (
    MAX_PROBES_PER_QUESTION,
    InvalidTransition,
    all_questions_answered,
    assert_status,
    awaiting_answer,
    probes_used_on_question,
    question_count,
)
from app.interviews.verdict import (
    QuestionResult,
    build_practice_priorities,
    build_skill_scores,
    build_verdict,
)
from app.llm.composite import CompositeLlmBackend
from app.llm.errors import LlmError
from app.llm.factory import build_llm_backend
from app.llm.interviewer_common import iter_text_chunks, parse_interviewer_output
from app.llm.judge_timing import time_judging_run, time_judging_stage
from app.llm.mock import MockBackend
from app.schemas import (
    AnswerKey,
    Evaluation,
    EvidenceItem,
    InterviewerReply,
    InterviewQuestion,
    PlannedQuestion,
    Profile,
    Scores,
    Turn,
)
from app.skills.service import (
    load_skill_profile,
    overall_score,
    recompute_skill_scores,
    record_skill_scores,
    skill_average,
    to_hundred,
)

logger = logging.getLogger(__name__)
LlmBackend = MockBackend | CompositeLlmBackend

# strong references to fire-and-forget preparation tasks (see create())
_background_tasks: set[asyncio.Task] = set()

# newest interviews returned by the history list — no pagination yet
HISTORY_LIMIT = 50


def _utc_day_bounds() -> tuple[datetime, datetime]:
    """Start of the current UTC calendar day, and the next midnight (reset)."""
    now = datetime.now(UTC)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return day_start, day_start + timedelta(days=1)


async def count_interviews_today(db: AsyncSession, user_id: uuid.UUID) -> int:
    """Quota usage, counted from the source of truth — no counter to drift.

    Abandoned interviews don't count: the user got nothing, the slot is
    refunded by exclusion. Soft-DELETED interviews DO count — otherwise
    create→delete→create would loop around the daily limit.
    """
    day_start, _ = _utc_day_bounds()
    return (
        await db.execute(
            select(func.count())
            .select_from(Interview)
            .where(
                Interview.user_id == user_id,
                Interview.created_at >= day_start,
                Interview.status != InterviewStatus.abandoned,
            )
        )
    ).scalar_one()


async def count_site_interviews_today(db: AsyncSession) -> int:
    """Total non-abandoned interviews across all users since UTC midnight.

    Used to enforce a site-wide daily LLM spend cap even if many accounts
    are created. Soft-deleted interviews still count for the same reason.
    """
    day_start, _ = _utc_day_bounds()
    return (
        await db.execute(
            select(func.count())
            .select_from(Interview)
            .where(
                Interview.created_at >= day_start,
                Interview.status != InterviewStatus.abandoned,
            )
        )
    ).scalar_one()


async def recover_orphaned_interviews(db: AsyncSession) -> None:
    """Startup sweep: hand back interviews whose background task died with
    the previous process.

    Preparation and judging run as asyncio tasks inside this process, so a
    restart (every deploy, Heroku's daily dyno cycle, a crash) kills them
    mid-flight and leaves the row stuck forever. The app runs as a single
    instance, so at startup no live task can own a `preparing` or `judging`
    row — every one is orphaned:
    - preparing → abandoned: the user got nothing, and abandoned interviews
      are excluded from the daily quota, so the slot is refunded
    - judging → in_progress: the answers are intact; the candidate presses
      Finish again
    """
    abandoned = await db.execute(
        update(Interview)
        .where(Interview.status == InterviewStatus.preparing)
        .values(status=InterviewStatus.abandoned)
    )
    reopened = await db.execute(
        update(Interview)
        .where(Interview.status == InterviewStatus.judging)
        .values(status=InterviewStatus.in_progress)
    )
    await db.commit()
    if abandoned.rowcount or reopened.rowcount:
        logger.warning(
            # ASCII arrows: a non-UTF-8 console prints "→" as "→"
            "Recovered orphaned interviews: %d preparing -> abandoned, "
            "%d judging -> in_progress",
            abandoned.rowcount,
            reopened.rowcount,
        )


def _skipped_model_answer(points: list[str]) -> str:
    """Build a readable prose sentence from required_points for a skipped question.
    Avoids the raw '; '.join() that reads like debug output."""
    if not points:
        return "This question was skipped."
    if len(points) == 1:
        return f"This question was skipped. A strong answer would cover: {points[0]}."
    *head, tail = points
    return (
        "This question was skipped. "
        f"A strong answer would cover: {', '.join(head)}, and {tail}."
    )


class InterviewService:
    def __init__(
        self,
        llm: LlmBackend | None = None,
        events: InterviewEventBus | None = None,
    ) -> None:
        self.llm = llm or build_llm_backend()
        self.events = events or interview_events

    async def create(
        self,
        db: AsyncSession,
        user: User,
        jd_text: str | None,
        resume_text: str | None,
        session_type: SessionType,
        practice_tag: str | None = None,
        retake_of_interview_id: uuid.UUID | None = None,
    ) -> CreateInterviewOut:
        # quota gates before any row or LLM spend; abandoned don't count
        if settings.site_daily_interview_limit > 0:
            site_used_today = await count_site_interviews_today(db)
            if site_used_today >= settings.site_daily_interview_limit:
                _, resets_at = _utc_day_bounds()
                raise SiteQuotaExceeded(resets_at)

        used_today = await count_interviews_today(db, user.id)
        if used_today >= settings.daily_interview_limit:
            _, resets_at = _utc_day_bounds()
            raise QuotaExceeded(resets_at)

        interview = Interview(
            user_id=user.id,
            status=InterviewStatus.preparing,
            jd_text=jd_text or "",
            resume_text=resume_text,
            session_type=session_type,
            practice_tag=practice_tag,
            retake_of_interview_id=retake_of_interview_id,
        )
        db.add(interview)
        await db.commit()
        await db.refresh(interview)

        if settings.llm_backend == "mock":
            await self._prepare_interview(db, interview.id)
            return CreateInterviewOut(id=interview.id, status="ready")

        task = asyncio.create_task(self._prepare_interview_background(interview.id))
        # the event loop holds tasks weakly — without a reference the task
        # can be garbage-collected mid-run
        _background_tasks.add(task)
        task.add_done_callback(_background_tasks.discard)
        return CreateInterviewOut(id=interview.id, status="preparing")

    async def _prepare_interview_background(self, interview_id: uuid.UUID) -> None:
        try:
            async with new_session() as db:
                await self._prepare_interview(db, interview_id)
        except Exception:
            logger.exception(
                "Background interview preparation failed for %s", interview_id
            )
            # _prepare_interview only abandons on LlmError; anything else (a
            # DeepSeek timeout or outage raises openai.APIError, not LlmError)
            # would leave the interview `preparing` forever, holding a quota
            # slot. Abandon it instead: the slot is refunded and the client's
            # readiness poll stops waiting.
            async with new_session() as db:
                interview = await db.get(Interview, interview_id)
                if (
                    interview is not None
                    and interview.status == InterviewStatus.preparing
                ):
                    interview.status = InterviewStatus.abandoned
                    await db.commit()

    async def _prepare_interview(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> None:
        interview = await db.get(Interview, interview_id)
        if interview is None or interview.status != InterviewStatus.preparing:
            return

        try:
            if interview.practice_tag is not None:
                # skill drill: no JD, no intake parse — plan straight
                # from the tag and the user's current average on it
                profile = None
                average = await skill_average(
                    db, interview.user_id, interview.practice_tag
                )
                plan = await self.llm.generate_practice(
                    interview.practice_tag,
                    average,
                    n_questions=question_count(interview.session_type),
                )
            else:
                profile = await self.llm.parse(interview.jd_text, interview.resume_text)
                skill_profile = await load_skill_profile(db, interview.user_id)
                plan = await self.llm.generate(
                    profile,
                    skill_profile=skill_profile,
                    n_questions=question_count(interview.session_type),
                )
        except LlmError:
            # covers IntakeParseError too — any provider failure during
            # preparation abandons the interview
            interview.status = InterviewStatus.abandoned
            await db.commit()
            return

        if profile is not None:
            interview.profile_json = profile.model_dump()
        for planned in plan.questions:
            db.add(
                Question(
                    interview_id=interview.id,
                    position=planned.position,
                    qtype=planned.qtype,
                    text=planned.text,
                    answer_key_json=planned.answer_key.model_dump(),
                    tags=planned.tags,
                )
            )

        interview.status = InterviewStatus.ready
        await db.commit()

    async def retake(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> CreateInterviewOut:
        """Fresh interview from a previous one's stored inputs — same JD
        (or drilled tag), same session type, new plan. Quota applies."""
        source = await self._load_owned_interview(db, interview_id, user)
        return await self.create(
            db,
            user,
            jd_text=source.jd_text or None,
            resume_text=source.resume_text,
            session_type=source.session_type,
            practice_tag=source.practice_tag,
            retake_of_interview_id=source.id,
        )

    async def delete_interview(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> None:
        """Soft delete + rebuild the affected skill averages so the
        dashboard keeps agreeing with the visible receipts."""
        interview = await self._load_owned_interview(db, interview_id, user)

        judged_tag_rows = (
            await db.execute(
                select(Question.tags)
                .join(
                    QuestionEvaluation,
                    QuestionEvaluation.question_id == Question.id,
                )
                .where(Question.interview_id == interview.id)
            )
        ).all()
        affected_tags = [tag for (tags,) in judged_tag_rows for tag in tags]

        interview.deleted_at = datetime.now(UTC)
        interview.share_token = None
        await db.flush()  # recompute below must see this interview as deleted
        await recompute_skill_scores(db, user.id, affected_tags)
        await db.commit()

    async def get_quota(self, db: AsyncSession, user: User) -> QuotaOut:
        used_today = await count_interviews_today(db, user.id)
        site_cap_reached = (
            settings.site_daily_interview_limit > 0
            and (await count_site_interviews_today(db))
            >= settings.site_daily_interview_limit
        )
        _, resets_at = _utc_day_bounds()
        return QuotaOut(
            limit=settings.daily_interview_limit,
            used_today=used_today,
            remaining=max(settings.daily_interview_limit - used_today, 0),
            resets_at=resets_at,
            site_cap_reached=site_cap_reached,
        )

    async def get_state(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> InterviewStateOut:
        interview = await self._load_owned_interview(db, interview_id, user)
        return await self._build_state(db, interview)

    async def start(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> InterviewStateOut:
        # locked: a double start would otherwise present Q1 twice and crash
        # on the duplicate turn sequence
        interview = await self._load_owned_interview(
            db, interview_id, user, lock_for_update=True
        )
        assert_status(interview, InterviewStatus.ready)

        questions = await self._load_questions(db, interview.id)
        first_question = questions[0]

        interview.status = InterviewStatus.in_progress
        interview.current_question_position = 0
        db.add(
            await self._new_turn(
                db,
                interview_id=interview.id,
                question_id=first_question.id,
                role=TurnRole.interviewer,
                content=first_question.text,
            )
        )
        await db.commit()
        await db.refresh(interview)
        await self._emit_interviewer_presentation(
            interview.id,
            position=first_question.position,
            qtype=first_question.qtype.value,
            text=first_question.text,
            is_probe=False,
            is_new_question=True,
        )
        return await self._build_state(db, interview)

    async def submit_answer(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
        text: str,
    ) -> InterviewStateOut:
        interview = await self._load_owned_interview(db, interview_id, user)
        assert_status(interview, InterviewStatus.in_progress)

        if interview.current_question_position is None:
            raise InvalidTransition("Interview has not been started")

        questions = await self._load_questions(db, interview.id)
        current_question = questions[interview.current_question_position]
        turns = await self._load_turns_for_question(db, current_question.id)

        if not awaiting_answer(turns):
            raise InvalidTransition("Not awaiting an answer on the current question")

        db.add(
            await self._new_turn(
                db,
                interview_id=interview.id,
                question_id=current_question.id,
                role=TurnRole.candidate,
                content=text,
            )
        )
        await db.flush()
        turns = await self._load_turns_for_question(db, current_question.id)

        probes_left = MAX_PROBES_PER_QUESTION - probes_used_on_question(turns)
        llm_turns = self._to_llm_turns(turns)
        public_question = InterviewQuestion(
            position=current_question.position,
            qtype=current_question.qtype,
            text=current_question.text,
        )
        reply = await self._stream_interviewer_reply(
            interview.id,
            public_question,
            llm_turns,
            probes_left,
            position=current_question.position,
            qtype=current_question.qtype.value,
            is_probe=True,
            is_new_question=False,
        )

        if not reply.done and reply.text and probes_left > 0:
            db.add(
                await self._new_turn(
                    db,
                    interview_id=interview.id,
                    question_id=current_question.id,
                    role=TurnRole.interviewer,
                    content=reply.text,
                    is_probe=True,
                )
            )
            await db.commit()
            return await self._build_state(db, interview)

        if interview.current_question_position < len(questions) - 1:
            interview.current_question_position += 1
            next_question = questions[interview.current_question_position]
            db.add(
                await self._new_turn(
                    db,
                    interview_id=interview.id,
                    question_id=next_question.id,
                    role=TurnRole.interviewer,
                    content=next_question.text,
                )
            )
            await db.commit()
            await self._emit_interviewer_presentation(
                interview.id,
                position=next_question.position,
                qtype=next_question.qtype.value,
                text=next_question.text,
                is_probe=False,
                is_new_question=True,
            )
            return await self._build_state(db, interview)

        await db.commit()
        return await self._build_state(db, interview)

    async def skip_question(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> InterviewStateOut:
        """Honest bail-out: record the skip and advance immediately — no
        probe, and (if the whole question was skipped) no judge call later."""
        interview = await self._load_owned_interview(db, interview_id, user)
        assert_status(interview, InterviewStatus.in_progress)

        if interview.current_question_position is None:
            raise InvalidTransition("Interview has not been started")

        questions = await self._load_questions(db, interview.id)
        current_question = questions[interview.current_question_position]
        turns = await self._load_turns_for_question(db, current_question.id)

        if not awaiting_answer(turns):
            raise InvalidTransition("Not awaiting an answer on the current question")

        db.add(
            await self._new_turn(
                db,
                interview_id=interview.id,
                question_id=current_question.id,
                role=TurnRole.candidate,
                content="(skipped)",
                is_skip=True,
            )
        )
        await db.flush()

        if interview.current_question_position < len(questions) - 1:
            interview.current_question_position += 1
            next_question = questions[interview.current_question_position]
            db.add(
                await self._new_turn(
                    db,
                    interview_id=interview.id,
                    question_id=next_question.id,
                    role=TurnRole.interviewer,
                    content=next_question.text,
                )
            )
            await db.commit()
            await self._emit_interviewer_presentation(
                interview.id,
                position=next_question.position,
                qtype=next_question.qtype.value,
                text=next_question.text,
                is_probe=False,
                is_new_question=True,
            )
            return await self._build_state(db, interview)

        await db.commit()
        return await self._build_state(db, interview)

    @staticmethod
    def _skipped_evaluation(question: Question) -> Evaluation:
        """Deterministic floor evaluation — skipping isn't free, but it
        wastes no judge call and is labeled as what it was."""
        key = AnswerKey.model_validate(question.answer_key_json)
        return Evaluation(
            scores=Scores(correctness=1, depth=1, structure=1, communication=1),
            evidence=[],
            missing_points=list(key.required_points),
            model_answer=_skipped_model_answer(key.required_points),
        )

    async def finish(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> InterviewStateOut:
        # locked: two concurrent finishes would both start judging — paying
        # the judge twice and counting every skill score twice
        interview = await self._load_owned_interview(
            db, interview_id, user, lock_for_update=True
        )
        assert_status(interview, InterviewStatus.in_progress)

        questions = await self._load_questions(db, interview.id)
        current_question = questions[interview.current_question_position or 0]
        current_turns = await self._load_turns_for_question(db, current_question.id)

        if not all_questions_answered(interview, len(questions), current_turns):
            raise InvalidTransition("Not all questions have been answered yet")

        # Judging every answer with the LLM judge takes longer than a single
        # HTTP request may run under (Heroku cuts requests at 30s), so mark the
        # interview judging, commit, and judge out-of-band. The client polls the
        # interview state (and watches the SSE stream) until the report is
        # ready. Mock judging is instant and deterministic, so it runs inline —
        # tests and local mock mode see a complete report immediately.
        interview.status = InterviewStatus.judging
        await db.commit()

        if settings.llm_backend == "mock":
            await self._judge_interview(db, interview.id)
            return await self._build_state(db, interview)

        task = asyncio.create_task(self._judge_interview_background(interview.id))
        _background_tasks.add(task)
        task.add_done_callback(_background_tasks.discard)
        return await self._build_state(db, interview)

    async def _judge_interview_background(self, interview_id: uuid.UUID) -> None:
        try:
            async with new_session() as db:
                await self._judge_interview(db, interview_id)
        except Exception:
            logger.exception("Background judging failed for %s", interview_id)
            # leave the recorded answers intact and hand the interview back so
            # the candidate can retry finishing instead of getting stuck judging
            async with new_session() as db:
                interview = await db.get(Interview, interview_id)
                if (
                    interview is not None
                    and interview.status == InterviewStatus.judging
                ):
                    interview.status = InterviewStatus.in_progress
                    await db.commit()

    async def _judge_interview(self, db: AsyncSession, interview_id: uuid.UUID) -> None:
        with time_judging_run(interview_id):
            await self._evaluate_and_store_interview(db, interview_id)

    async def _evaluate_and_store_interview(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> None:
        interview = await db.get(Interview, interview_id)
        if interview is None or interview.status != InterviewStatus.judging:
            return

        questions = await self._load_questions(db, interview.id)
        for question in questions:
            turns = await self._load_turns_for_question(db, question.id)
            candidate_turns = [t for t in turns if t.role == TurnRole.candidate]
            fully_skipped = bool(candidate_turns) and all(
                turn.is_skip for turn in candidate_turns
            )
            if fully_skipped:
                # nothing to judge — floor scores, no LLM call
                judge_model = "skipped"
                with time_judging_stage(
                    "question", position=question.position, model=judge_model
                ):
                    evaluation = self._skipped_evaluation(question)
            else:
                planned = self._to_planned_question(question)
                judge_model = self._judge_model_name()
                with time_judging_stage(
                    "question", position=question.position, model=judge_model
                ):
                    evaluation = await self.llm.evaluate(
                        planned, self._to_llm_turns(turns)
                    )
            db.add(
                QuestionEvaluation(
                    interview_id=interview.id,
                    question_id=question.id,
                    scores_json=evaluation.scores.model_dump(),
                    evidence_json=[item.model_dump() for item in evaluation.evidence],
                    missing_points_json=evaluation.missing_points,
                    model_answer=evaluation.model_answer,
                    judge_model=judge_model,
                )
            )
            await record_skill_scores(
                db,
                user_id=interview.user_id,
                tags=list(question.tags),
                scores=evaluation.scores,
            )

        interview.status = InterviewStatus.complete
        interview.finished_at = datetime.now(UTC)
        await db.commit()
        self.events.publish(
            interview.id,
            StreamEventName.interview_complete,
            {"interview_id": str(interview.id)},
        )
        self.events.close(interview.id)

    async def create_share_link(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> ShareReportOut:
        """Enable a public anonymous share link for a completed interview.
        Idempotent so clicking Share twice never invalidates an active link."""
        interview = await self._load_owned_interview(db, interview_id, user)
        if interview.status != InterviewStatus.complete:
            raise InvalidTransition("Only completed interviews can be shared")
        if interview.share_token is None:
            interview.share_token = secrets.token_urlsafe(24)
            await db.commit()
        return ShareReportOut(share_token=interview.share_token)

    async def revoke_share_link(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> None:
        """Disable the public share link for an owned interview."""
        interview = await self._load_owned_interview(db, interview_id, user)
        if interview.share_token is not None:
            interview.share_token = None
            await db.commit()

    async def get_shared_report(
        self,
        db: AsyncSession,
        share_token: str,
    ) -> SharedReportOut:
        """Load an anonymous public report by its share token."""
        result = await db.execute(
            select(Interview).where(
                Interview.share_token == share_token,
                Interview.deleted_at.is_(None),
                Interview.status == InterviewStatus.complete,
            )
        )
        interview = result.scalar_one_or_none()
        if interview is None:
            raise InterviewNotFound()

        (
            profile,
            verdict,
            practice_priorities,
            report_questions,
            _question_results,
        ) = await self._assemble_report_sections(db, interview)
        assert interview.finished_at is not None

        # strip personal resume claims before exposing a report publicly
        public_profile = (
            profile.model_copy(update={"resume_claims": []})
            if profile is not None
            else None
        )

        return SharedReportOut(
            status="complete",
            profile=public_profile,
            practice_tag=interview.practice_tag,
            session_type=interview.session_type,
            finished_at=interview.finished_at,
            verdict=verdict,
            practice_priorities=practice_priorities,
            questions=report_questions,
        )

    async def get_report(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> ReportOut:
        interview = await self._load_owned_interview(db, interview_id, user)
        if interview.status != InterviewStatus.complete:
            raise InvalidTransition("Report is not ready yet")

        (
            profile,
            verdict,
            practice_priorities,
            report_questions,
            question_results,
        ) = await self._assemble_report_sections(db, interview)
        assert interview.finished_at is not None

        previous_attempt = await self._build_previous_attempt(
            db, interview, question_results
        )

        return ReportOut(
            id=interview.id,
            status="complete",
            profile=profile,
            practice_tag=interview.practice_tag,
            session_type=interview.session_type,
            finished_at=interview.finished_at,
            verdict=verdict,
            practice_priorities=practice_priorities,
            questions=report_questions,
            previous_attempt=previous_attempt,
            share_token=interview.share_token,
        )

    async def _assemble_report_sections(
        self,
        db: AsyncSession,
        interview: Interview,
    ) -> tuple[
        Profile | None,
        VerdictOut,
        list[PracticePriorityOut],
        list[ReportQuestionOut],
        list[QuestionResult],
    ]:
        # practice drills have no profile; JD interviews must have one
        if interview.finished_at is None or (
            interview.profile_json is None and interview.practice_tag is None
        ):
            raise InvalidTransition("Interview data is incomplete")

        profile = (
            Profile.model_validate(interview.profile_json)
            if interview.profile_json is not None
            else None
        )
        questions = await self._load_questions(db, interview.id)
        all_turns = await self._load_all_turns(db, interview.id)
        evaluations = await self._load_evaluations(db, interview.id)
        eval_by_question = {
            evaluation.question_id: evaluation for evaluation in evaluations
        }

        report_questions: list[ReportQuestionOut] = []
        for question in questions:
            question_turns = [
                turn for turn in all_turns if turn.question_id == question.id
            ]
            stored_eval = eval_by_question[question.id]
            report_questions.append(
                ReportQuestionOut(
                    position=question.position,
                    qtype=question.qtype,
                    text=question.text,
                    tags=list(question.tags),
                    answer_key=AnswerKey.model_validate(question.answer_key_json),
                    turns=[
                        self._turn_out(turn, question.position)
                        for turn in question_turns
                    ],
                    evaluation=EvaluationOut(
                        scores=Scores.model_validate(stored_eval.scores_json),
                        evidence=[
                            EvidenceItem.model_validate(item)
                            for item in stored_eval.evidence_json
                        ],
                        missing_points=list(stored_eval.missing_points_json),
                        model_answer=stored_eval.model_answer,
                        judge_model=stored_eval.judge_model,
                    ),
                )
            )

        question_results = [
            QuestionResult(
                qtype=str(report_question.qtype),
                tags=report_question.tags,
                scores=report_question.evaluation.scores,
                missing_points=report_question.evaluation.missing_points,
            )
            for report_question in report_questions
        ]
        verdict = build_verdict(
            seniority=profile.seniority if profile is not None else None,
            role=profile.role if profile is not None else None,
            practice_tag=interview.practice_tag,
            results=question_results,
        )
        practice_priorities = build_practice_priorities(
            decision=verdict.decision,
            results=question_results,
        )
        return (
            profile,
            verdict,
            practice_priorities,
            report_questions,
            question_results,
        )

    async def _build_previous_attempt(
        self,
        db: AsyncSession,
        interview: Interview,
        current_question_results: list[QuestionResult],
    ) -> PreviousAttemptOut | None:
        """The "vs your last attempt" comparison for a retake. None when this
        isn't a retake, or the retaken interview is deleted or unfinished."""
        if interview.retake_of_interview_id is None:
            return None
        previous_interview = await db.get(Interview, interview.retake_of_interview_id)
        if (
            previous_interview is None
            or previous_interview.user_id != interview.user_id
            or previous_interview.deleted_at is not None
            or previous_interview.status != InterviewStatus.complete
            or previous_interview.finished_at is None
        ):
            return None

        previous_question_results = await self._load_question_results(
            db, previous_interview.id
        )
        if not previous_question_results:
            return None
        # judged against the previous attempt's own profile, so its verdict
        # matches what its own report showed
        previous_profile = (
            Profile.model_validate(previous_interview.profile_json)
            if previous_interview.profile_json is not None
            else None
        )
        previous_verdict = build_verdict(
            seniority=previous_profile.seniority if previous_profile else None,
            role=previous_profile.role if previous_profile else None,
            practice_tag=previous_interview.practice_tag,
            results=previous_question_results,
        )

        # a retake gets a fresh plan, so only skills both attempts tested
        # can be compared
        previous_skill_scores = build_skill_scores(previous_question_results)
        current_skill_scores = build_skill_scores(current_question_results)
        shared_tags = sorted(previous_skill_scores.keys() & current_skill_scores.keys())
        skill_changes = [
            SkillScoreChangeOut(
                tag=tag,
                previous_score=previous_skill_scores[tag],
                current_score=current_skill_scores[tag],
            )
            for tag in shared_tags
        ]

        return PreviousAttemptOut(
            interview_id=previous_interview.id,
            finished_at=previous_interview.finished_at,
            decision=previous_verdict.decision,
            overall=previous_verdict.overall,
            skill_changes=skill_changes,
        )

    async def _load_question_results(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> list[QuestionResult]:
        """Judged per-question results for an interview, in plan order —
        what the verdict and per-skill scores are computed from."""
        questions = await self._load_questions(db, interview_id)
        evaluations = await self._load_evaluations(db, interview_id)
        eval_by_question = {
            evaluation.question_id: evaluation for evaluation in evaluations
        }
        return [
            QuestionResult(
                qtype=str(question.qtype),
                tags=list(question.tags),
                scores=Scores.model_validate(eval_by_question[question.id].scores_json),
                missing_points=list(eval_by_question[question.id].missing_points_json),
            )
            for question in questions
            if question.id in eval_by_question
        ]

    async def list_interviews(self, db: AsyncSession, user: User) -> InterviewListOut:
        interviews = (
            (
                await db.execute(
                    select(Interview)
                    .where(
                        Interview.user_id == user.id,
                        Interview.deleted_at.is_(None),
                    )
                    .order_by(Interview.created_at.desc())
                    .limit(HISTORY_LIMIT)
                )
            )
            .scalars()
            .all()
        )
        interview_ids = [interview.id for interview in interviews]

        question_counts: dict[uuid.UUID, int] = {}
        scores_by_interview: dict[uuid.UUID, list[float]] = {}
        if interview_ids:
            count_rows = await db.execute(
                select(Question.interview_id, func.count())
                .where(Question.interview_id.in_(interview_ids))
                .group_by(Question.interview_id)
            )
            question_counts = dict(count_rows.all())

            evaluation_rows = await db.execute(
                select(
                    QuestionEvaluation.interview_id, QuestionEvaluation.scores_json
                ).where(QuestionEvaluation.interview_id.in_(interview_ids))
            )
            for interview_id, scores_json in evaluation_rows.all():
                scores_by_interview.setdefault(interview_id, []).append(
                    overall_score(Scores.model_validate(scores_json))
                )

        summaries: list[InterviewSummaryOut] = []
        for interview in interviews:
            profile = (
                Profile.model_validate(interview.profile_json)
                if interview.profile_json is not None
                else None
            )
            question_scores = scores_by_interview.get(interview.id)
            summaries.append(
                InterviewSummaryOut(
                    id=interview.id,
                    status=interview.status.value,
                    session_type=interview.session_type,
                    practice_tag=interview.practice_tag,
                    role=profile.role if profile else None,
                    seniority=profile.seniority if profile else None,
                    question_count=question_counts.get(interview.id, 0),
                    overall_score=(
                        to_hundred(sum(question_scores) / len(question_scores))
                        if question_scores
                        else None
                    ),
                    created_at=interview.created_at,
                    finished_at=interview.finished_at,
                )
            )
        return InterviewListOut(interviews=summaries)

    async def _load_owned_interview(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
        *,
        lock_for_update: bool = False,
    ) -> Interview:
        query = select(Interview).where(
            Interview.id == interview_id,
            Interview.user_id == user.id,
            Interview.deleted_at.is_(None),
        )
        if lock_for_update:
            # SELECT ... FOR UPDATE: a concurrent request on the same
            # interview waits here until this transaction commits, then
            # reads the NEW status and fails its status check cleanly
            query = query.with_for_update()
        result = await db.execute(query)
        interview = result.scalar_one_or_none()
        if interview is None:
            raise InterviewNotFound()
        return interview

    async def _load_questions(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> list[Question]:
        result = await db.execute(
            select(Question)
            .where(Question.interview_id == interview_id)
            .order_by(Question.position)
        )
        return list(result.scalars().all())

    async def _load_turns_for_question(
        self, db: AsyncSession, question_id: uuid.UUID
    ) -> list[InterviewTurn]:
        result = await db.execute(
            select(InterviewTurn)
            .where(InterviewTurn.question_id == question_id)
            .order_by(InterviewTurn.sequence)
        )
        return list(result.scalars().all())

    async def _load_all_turns(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> list[InterviewTurn]:
        result = await db.execute(
            select(InterviewTurn)
            .where(InterviewTurn.interview_id == interview_id)
            .order_by(InterviewTurn.sequence)
        )
        return list(result.scalars().all())

    async def _load_evaluations(
        self, db: AsyncSession, interview_id: uuid.UUID
    ) -> list[QuestionEvaluation]:
        result = await db.execute(
            select(QuestionEvaluation).where(
                QuestionEvaluation.interview_id == interview_id
            )
        )
        return list(result.scalars().all())

    async def _build_state(
        self, db: AsyncSession, interview: Interview
    ) -> InterviewStateOut:
        questions = await self._load_questions(db, interview.id)
        all_turns = await self._load_all_turns(db, interview.id)
        question_by_id = {question.id: question for question in questions}

        current_question: InterviewQuestion | None = None
        current_turns: list[InterviewTurn] = []
        if interview.current_question_position is not None and questions:
            current_db_question = questions[interview.current_question_position]
            current_question = InterviewQuestion(
                position=current_db_question.position,
                qtype=current_db_question.qtype,
                text=current_db_question.text,
            )
            current_turns = [
                turn for turn in all_turns if turn.question_id == current_db_question.id
            ]

        turn_outs = [
            self._turn_out(turn, question_by_id[turn.question_id].position)
            for turn in all_turns
        ]

        is_awaiting = (
            interview.status == InterviewStatus.in_progress
            and awaiting_answer(current_turns)
        )

        return InterviewStateOut(
            id=interview.id,
            status=interview.status.value,
            session_type=interview.session_type,
            practice_tag=interview.practice_tag,
            profile=(
                Profile.model_validate(interview.profile_json)
                if interview.profile_json is not None
                else None
            ),
            question_count=len(questions),
            current_question_position=interview.current_question_position,
            awaiting_answer=is_awaiting,
            current_question=current_question,
            turns=turn_outs,
        )

    async def _new_turn(
        self,
        db: AsyncSession,
        *,
        interview_id: uuid.UUID,
        question_id: uuid.UUID,
        role: TurnRole,
        content: str,
        is_probe: bool = False,
        is_skip: bool = False,
    ) -> InterviewTurn:
        turn_count = (
            await db.execute(
                select(func.count())
                .select_from(InterviewTurn)
                .where(InterviewTurn.interview_id == interview_id)
            )
        ).scalar_one()
        return InterviewTurn(
            interview_id=interview_id,
            question_id=question_id,
            sequence=turn_count,
            role=role,
            content=content,
            is_probe=is_probe,
            is_skip=is_skip,
        )

    @staticmethod
    def _turn_out(turn: InterviewTurn, question_position: int) -> TurnOut:
        return TurnOut(
            id=turn.id,
            role=turn.role.value,
            content=turn.content,
            is_probe=turn.is_probe,
            is_skip=turn.is_skip,
            question_position=question_position,
            created_at=turn.created_at,
        )

    @staticmethod
    def _to_llm_turns(turns: list[InterviewTurn]) -> list[Turn]:
        return [
            Turn(role=turn.role.value, content=turn.content)  # type: ignore[arg-type]
            for turn in turns
        ]

    def _judge_model_name(self) -> str:
        return self.llm.judge_model_name

    async def _stream_interviewer_reply(
        self,
        interview_id: uuid.UUID,
        question: InterviewQuestion,
        turns: list[Turn],
        probes_left: int,
        *,
        position: int,
        qtype: str,
        is_probe: bool,
        is_new_question: bool,
    ) -> InterviewerReply:
        if is_new_question:
            self.events.publish(
                interview_id,
                StreamEventName.question,
                {
                    "position": position,
                    "qtype": qtype,
                    "is_probe": False,
                },
            )

        if probes_left <= 0:
            self.events.publish(
                interview_id,
                StreamEventName.interviewer_done,
                {"question_position": position, "is_probe": is_probe},
            )
            return InterviewerReply(done=True)

        parts: list[str] = []
        async for token in self.llm.stream_respond(question, turns, probes_left):
            parts.append(token)
            self.events.publish(interview_id, StreamEventName.token, {"text": token})

        reply = parse_interviewer_output("".join(parts), probes_left)
        self.events.publish(
            interview_id,
            StreamEventName.interviewer_done,
            {"question_position": position, "is_probe": is_probe},
        )
        return reply

    async def _emit_interviewer_presentation(
        self,
        interview_id: uuid.UUID,
        *,
        position: int,
        qtype: str,
        text: str,
        is_probe: bool,
        is_new_question: bool,
    ) -> None:
        if is_new_question:
            self.events.publish(
                interview_id,
                StreamEventName.question,
                {
                    "position": position,
                    "qtype": qtype,
                    "is_probe": False,
                },
            )
        for chunk in iter_text_chunks(text):
            self.events.publish(interview_id, StreamEventName.token, {"text": chunk})
        self.events.publish(
            interview_id,
            StreamEventName.interviewer_done,
            {"question_position": position, "is_probe": is_probe},
        )

    async def assert_streamable(
        self,
        db: AsyncSession,
        interview_id: uuid.UUID,
        user: User,
    ) -> Interview:
        interview = await self._load_owned_interview(db, interview_id, user)
        if interview.status not in (
            InterviewStatus.ready,
            InterviewStatus.in_progress,
            # a page reloaded mid-judging waits on this stream's
            # interview_complete event — refusing it left the page stuck
            # on "Lost connection" instead of showing the judging state
            InterviewStatus.judging,
            InterviewStatus.complete,
        ):
            raise InvalidTransition(
                f"Cannot stream interview in status {interview.status.value}"
            )
        return interview

    @staticmethod
    def _to_planned_question(question: Question) -> PlannedQuestion:
        return PlannedQuestion(
            position=question.position,
            qtype=question.qtype,
            text=question.text,
            tags=list(question.tags),
            answer_key=AnswerKey.model_validate(question.answer_key_json),
        )


class InterviewNotFound(Exception):
    pass


class QuotaExceeded(Exception):
    def __init__(self, resets_at: datetime) -> None:
        self.resets_at = resets_at
        super().__init__("Daily interview limit reached")


class SiteQuotaExceeded(QuotaExceeded):
    """Raised when the site-wide daily interview cap is reached across all users."""
