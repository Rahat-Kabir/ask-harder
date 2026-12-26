import asyncio
import uuid

import httpx
import openai
import pytest
from sqlalchemy import func, select

from app.auth.schemas import MAX_RESUME_CHARS
from app.db.models import (
    Interview,
    InterviewStatus,
    Question,
    QuestionEvaluation,
    User,
)
from app.db.session import new_session
from app.interviews.schemas import (
    MAX_ANSWER_CHARS,
    MAX_JD_CHARS,
    MAX_PRACTICE_TAG_CHARS,
)
from app.interviews.service import InterviewService, recover_orphaned_interviews
from app.llm.errors import LlmEmptyResponse
from app.llm.mock import MockBackend
from app.skills.service import to_hundred

pytestmark = pytest.mark.anyio

CREDENTIALS = {"email": "interview@example.com", "password": "correct-horse-9"}
OTHER_CREDENTIALS = {"email": "other@example.com", "password": "another-pass-1"}
JD = "Backend Engineer: Python, FastAPI, Postgres. API design and databases."

LONG_ANSWER = (
    "I designed a rate-limited API gateway with token buckets backed by Redis, "
    "chose fail-closed behavior under store outage, and measured p99 latency "
    "before and after adding covering indexes on the hot lookup path."
)


async def _register(client, credentials: dict[str, str] = CREDENTIALS) -> None:
    response = await client.post("/api/auth/register", json=credentials)
    assert response.status_code == 201


async def _create_interview(client, session_type: str = "screen") -> str:
    response = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": session_type},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "ready"
    return body["id"]


async def _answer_through_question(client, interview_id: str) -> None:
    # mock interviewer probes once on the first candidate answer per question
    probe = await client.post(
        f"/api/interviews/{interview_id}/answer",
        json={"text": "I did some work on it."},
    )
    assert probe.status_code == 200
    assert probe.json()["awaiting_answer"] is True
    assert any(turn["is_probe"] for turn in probe.json()["turns"])

    advance = await client.post(
        f"/api/interviews/{interview_id}/answer",
        json={"text": LONG_ANSWER},
    )
    assert advance.status_code == 200


async def test_create_requires_auth(client):
    response = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert response.status_code == 401


async def test_create_persists_questions(client):
    await _register(client)
    interview_id = await _create_interview(client, session_type="screen")

    async with new_session() as db:
        interview = (
            await db.execute(
                select(Interview).where(Interview.id == uuid.UUID(interview_id))
            )
        ).scalar_one()
        question_count = (
            await db.execute(
                select(func.count())
                .select_from(Question)
                .where(Question.interview_id == interview.id)
            )
        ).scalar_one()
    assert interview.status.value == "ready"
    assert question_count == 3


async def test_full_mock_interview_lifecycle(client):
    await _register(client)
    interview_id = await _create_interview(client, session_type="screen")

    start = await client.post(f"/api/interviews/{interview_id}/start")
    assert start.status_code == 200
    started = start.json()
    assert started["status"] == "in_progress"
    assert started["question_count"] == 3
    assert started["current_question_position"] == 0
    assert started["awaiting_answer"] is True
    assert started["current_question"]["text"]

    for _ in range(3):
        await _answer_through_question(client, interview_id)

    before_finish = await client.get(f"/api/interviews/{interview_id}")
    assert before_finish.json()["status"] == "in_progress"
    assert before_finish.json()["current_question_position"] == 2
    assert before_finish.json()["awaiting_answer"] is False

    finish = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finish.status_code == 200
    assert finish.json()["status"] == "complete"

    report = await client.get(f"/api/interviews/{interview_id}/report")
    assert report.status_code == 200
    report_body = report.json()
    assert report_body["status"] == "complete"
    assert len(report_body["questions"]) == 3
    assert report_body["questions"][0]["answer_key"]["required_points"]
    assert report_body["questions"][0]["evaluation"]["scores"]["correctness"] >= 1
    assert len(report_body["practice_priorities"]) == 2
    assert all(
        {"tag", "score", "reason"} <= priority.keys()
        for priority in report_body["practice_priorities"]
    )

    async with new_session() as db:
        evaluation_count = (
            await db.execute(
                select(func.count())
                .select_from(QuestionEvaluation)
                .where(QuestionEvaluation.interview_id == uuid.UUID(interview_id))
            )
        ).scalar_one()
    assert evaluation_count == 3


@pytest.mark.parametrize(
    ("session_type", "expected_questions"),
    [("screen", 3), ("round", 5), ("full_loop", 7)],
)
async def test_session_type_sets_question_count(
    client, session_type, expected_questions
):
    await _register(client)
    interview_id = await _create_interview(client, session_type=session_type)

    state = await client.get(f"/api/interviews/{interview_id}")
    assert state.status_code == 200
    assert state.json()["session_type"] == session_type
    assert state.json()["question_count"] == expected_questions


async def test_session_type_defaults_to_round(client):
    await _register(client)
    response = await client.post("/api/interviews", json={"jd_text": JD})
    assert response.status_code == 201

    state = await client.get(f"/api/interviews/{response.json()['id']}")
    assert state.json()["session_type"] == "round"
    assert state.json()["question_count"] == 5


async def test_invalid_session_type_is_422(client):
    await _register(client)
    response = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "marathon"},
    )
    assert response.status_code == 422


async def test_create_requires_exactly_one_of_jd_or_practice_tag(client):
    await _register(client)

    both = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "practice_tag": "databases/indexing"},
    )
    assert both.status_code == 422

    neither = await client.post("/api/interviews", json={})
    assert neither.status_code == 422


async def test_oversized_create_inputs_are_422(client):
    # every free-text input feeds a paid LLM prompt — none may be unbounded
    await _register(client)

    oversized_bodies = [
        {"jd_text": "x" * (MAX_JD_CHARS + 1)},
        {"jd_text": JD, "resume_text": "x" * (MAX_RESUME_CHARS + 1)},
        {"practice_tag": "x" * (MAX_PRACTICE_TAG_CHARS + 1)},
    ]
    for oversized_body in oversized_bodies:
        response = await client.post("/api/interviews", json=oversized_body)
        assert response.status_code == 422

    # rejected before any row is written, so no quota slot was used
    quota = await client.get("/api/quota")
    assert quota.json()["used_today"] == 0


async def _set_interview_status(interview_id: str, status: InterviewStatus) -> None:
    # only the backend sets these statuses — simulate them directly
    async with new_session() as db:
        interview = await db.get(Interview, uuid.UUID(interview_id))
        interview.status = status
        await db.commit()


async def _interview_status(interview_id: str) -> InterviewStatus:
    async with new_session() as db:
        interview = await db.get(Interview, uuid.UUID(interview_id))
        return interview.status


async def test_startup_sweep_releases_orphaned_interviews(client, monkeypatch):
    from app.config import settings

    # this test creates 4 interviews to cover each starting status
    monkeypatch.setattr(settings, "daily_interview_limit", 5)
    # every deploy restarts the dyno, killing in-flight background tasks
    await _register(client)
    expected_status_after_sweep = {
        InterviewStatus.preparing: InterviewStatus.abandoned,
        InterviewStatus.judging: InterviewStatus.in_progress,
        # rows no background task owns are left alone
        InterviewStatus.in_progress: InterviewStatus.in_progress,
        InterviewStatus.complete: InterviewStatus.complete,
    }
    interview_id_by_starting_status: dict[InterviewStatus, str] = {}
    for starting_status in expected_status_after_sweep:
        interview_id = await _create_interview(client)
        await _set_interview_status(interview_id, starting_status)
        interview_id_by_starting_status[starting_status] = interview_id

    async with new_session() as db:
        await recover_orphaned_interviews(db)

    for starting_status, expected_status in expected_status_after_sweep.items():
        interview_id = interview_id_by_starting_status[starting_status]
        assert await _interview_status(interview_id) == expected_status


class _DeepSeekDownBackend(MockBackend):
    """Intake fails the way a real DeepSeek outage does: with the OpenAI
    SDK's own exception, which is not an LlmError."""

    async def parse(self, jd_text: str, resume_text: str | None = None):
        raise openai.APIConnectionError(
            request=httpx.Request("POST", "https://api.deepseek.com/chat/completions")
        )


async def test_background_prepare_failure_abandons_and_refunds_quota(client):
    # regression: a provider error escaped the LlmError handler and left the
    # interview `preparing` forever, holding a quota slot
    await _register(client)
    interview_id = await _create_interview(client)
    await _set_interview_status(interview_id, InterviewStatus.preparing)

    service = InterviewService(llm=_DeepSeekDownBackend())
    await service._prepare_interview_background(uuid.UUID(interview_id))

    assert await _interview_status(interview_id) == InterviewStatus.abandoned
    quota = await client.get("/api/quota")
    assert quota.json()["used_today"] == 0


async def test_concurrent_start_presents_first_question_once(client):
    # regression: both requests passed the `ready` check and the second
    # crashed on the duplicate turn sequence (500)
    await _register(client)
    interview_id = await _create_interview(client)

    first, second = await asyncio.gather(
        client.post(f"/api/interviews/{interview_id}/start"),
        client.post(f"/api/interviews/{interview_id}/start"),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]

    state = await client.get(f"/api/interviews/{interview_id}")
    assert len(state.json()["turns"]) == 1


async def test_concurrent_finish_judges_once(client, judging_logs):
    # regression: both requests started judging — the judge was paid twice
    # and every evaluation (and skill score) was stored twice
    await _register(client)
    interview_id = await _create_interview(client, session_type="screen")
    await client.post(f"/api/interviews/{interview_id}/start")
    for _ in range(3):
        await _answer_through_question(client, interview_id)

    first, second = await asyncio.gather(
        client.post(f"/api/interviews/{interview_id}/finish"),
        client.post(f"/api/interviews/{interview_id}/finish"),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]

    async with new_session() as db:
        evaluation_count = (
            await db.execute(
                select(func.count())
                .select_from(QuestionEvaluation)
                .where(QuestionEvaluation.interview_id == uuid.UUID(interview_id))
            )
        ).scalar_one()
    assert evaluation_count == 3
    completed_stages = [
        message
        for message in judging_logs.messages
        if f"interview_id={interview_id}" in message
        and "event=end outcome=ok" in message
    ]
    assert sum("stage=run " in message for message in completed_stages) == 1
    for position in range(3):
        assert any(
            "stage=question " in message and f"position={position} " in message
            for message in completed_stages
        )


class _JudgeFailsOnSecondQuestionBackend(MockBackend):
    """The judge errors on one question the way a provider outage would."""

    async def evaluate(self, question, turns):
        if question.position == 1:
            raise LlmEmptyResponse("Anthropic judge returned no parsed output")
        return await super().evaluate(question, turns)


async def test_oversized_answer_is_422(client):
    await _register(client)
    interview_id = await _create_interview(client)
    await client.post(f"/api/interviews/{interview_id}/start")

    response = await client.post(
        f"/api/interviews/{interview_id}/answer",
        json={"text": "x" * (MAX_ANSWER_CHARS + 1)},
    )
    assert response.status_code == 422


async def test_practice_interview_full_lifecycle(client):
    await _register(client)
    response = await client.post(
        "/api/interviews",
        json={"practice_tag": "databases/indexing", "session_type": "screen"},
    )
    assert response.status_code == 201
    interview_id = response.json()["id"]

    state = await client.get(f"/api/interviews/{interview_id}")
    assert state.json()["practice_tag"] == "databases/indexing"
    assert state.json()["question_count"] == 3

    await client.post(f"/api/interviews/{interview_id}/start")
    for _ in range(3):
        await _answer_through_question(client, interview_id)
    finish = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finish.status_code == 200

    report = await client.get(f"/api/interviews/{interview_id}/report")
    assert report.status_code == 200
    body = report.json()
    assert body["practice_tag"] == "databases/indexing"
    assert body["profile"] is None
    # every drilled question carries the practiced tag — its judged
    # answers all feed that skill
    assert all(
        question["tags"] == ["databases/indexing"] for question in body["questions"]
    )

    skills = await client.get("/api/skills")
    indexing = next(
        item for item in skills.json()["skills"] if item["tag"] == "databases/indexing"
    )
    assert indexing["evaluation_count"] == 3

    history = await client.get("/api/interviews")
    summary = history.json()["interviews"][0]
    assert summary["practice_tag"] == "databases/indexing"
    assert summary["role"] is None


async def test_state_includes_parsed_profile_for_jd_interview(client):
    await _register(client)
    interview_id = await _create_interview(client)

    state = await client.get(f"/api/interviews/{interview_id}")
    assert state.status_code == 200
    profile = state.json()["profile"]
    assert profile is not None
    assert profile["role"]
    assert profile["seniority"]
    assert isinstance(profile["stack"], list)


async def test_state_profile_is_null_for_practice(client):
    await _register(client)
    response = await client.post(
        "/api/interviews",
        json={"practice_tag": "databases/indexing", "session_type": "screen"},
    )
    state = await client.get(f"/api/interviews/{response.json()['id']}")
    assert state.json()["profile"] is None


async def test_skip_advances_to_next_question(client):
    await _register(client)
    interview_id = await _create_interview(client)
    await client.post(f"/api/interviews/{interview_id}/start")

    skipped = await client.post(f"/api/interviews/{interview_id}/skip")
    assert skipped.status_code == 200
    state = skipped.json()
    assert state["current_question_position"] == 1
    assert state["awaiting_answer"] is True
    skip_turns = [turn for turn in state["turns"] if turn["is_skip"]]
    assert len(skip_turns) == 1
    assert skip_turns[0]["role"] == "candidate"


async def test_skip_before_start_is_409(client):
    await _register(client)
    interview_id = await _create_interview(client)

    response = await client.post(f"/api/interviews/{interview_id}/skip")
    assert response.status_code == 409


async def test_fully_skipped_question_is_judged_deterministically(client):
    await _register(client)
    interview_id = await _create_interview(client)
    await client.post(f"/api/interviews/{interview_id}/start")

    # skip all three questions, then finish
    for _ in range(3):
        skipped = await client.post(f"/api/interviews/{interview_id}/skip")
        assert skipped.status_code == 200
    finish = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finish.status_code == 200

    report = await client.get(f"/api/interviews/{interview_id}/report")
    assert report.status_code == 200
    for question in report.json()["questions"]:
        evaluation = question["evaluation"]
        assert evaluation["judge_model"] == "skipped"
        assert evaluation["evidence"] == []
        assert all(value == 1 for value in evaluation["scores"].values())
        # the full frozen key is what was missed
        assert evaluation["missing_points"] == question["answer_key"]["required_points"]

    # skipping isn't free — floor scores feed the skill tags
    skills = await client.get("/api/skills")
    assert all(
        item["average"] == pytest.approx(to_hundred(1.0))
        for item in skills.json()["skills"]
    )


async def test_skipping_only_the_probe_still_uses_the_judge(client):
    await _register(client)
    interview_id = await _create_interview(client)
    await client.post(f"/api/interviews/{interview_id}/start")

    # real answer → mock interviewer probes → skip the follow-up
    answer = await client.post(
        f"/api/interviews/{interview_id}/answer",
        json={"text": LONG_ANSWER},
    )
    assert answer.status_code == 200
    assert answer.json()["awaiting_answer"] is True
    skipped = await client.post(f"/api/interviews/{interview_id}/skip")
    assert skipped.status_code == 200
    assert skipped.json()["current_question_position"] == 1

    for _ in range(2):
        await _answer_through_question(client, interview_id)
    await client.post(f"/api/interviews/{interview_id}/finish")

    report = await client.get(f"/api/interviews/{interview_id}/report")
    first = report.json()["questions"][0]
    # the real answer was judged normally; only fully-skipped questions
    # take the deterministic path
    assert first["evaluation"]["judge_model"] == "mock"


async def test_retake_copies_jd_and_session_type(client):
    await _register(client)
    source_id = await _create_interview(client, session_type="round")

    retake = await client.post(f"/api/interviews/{source_id}/retake")
    assert retake.status_code == 201
    new_id = retake.json()["id"]
    assert new_id != source_id

    state = await client.get(f"/api/interviews/{new_id}")
    assert state.json()["session_type"] == "round"
    assert state.json()["question_count"] == 5
    # same JD reparsed — the profile comes out the same
    assert state.json()["profile"]["role"] == "Backend Engineer"


async def test_retake_of_practice_copies_tag(client):
    await _register(client)
    source = await client.post(
        "/api/interviews",
        json={"practice_tag": "databases/indexing", "session_type": "screen"},
    )
    source_id = source.json()["id"]

    retake = await client.post(f"/api/interviews/{source_id}/retake")
    assert retake.status_code == 201

    state = await client.get(f"/api/interviews/{retake.json()['id']}")
    assert state.json()["practice_tag"] == "databases/indexing"


async def test_retake_requires_ownership(client):
    await _register(client)
    source_id = await _create_interview(client)

    await client.post("/api/auth/logout")
    await _register(client, OTHER_CREDENTIALS)

    response = await client.post(f"/api/interviews/{source_id}/retake")
    assert response.status_code == 404


async def test_retake_respects_quota(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 1)
    await _register(client)
    source_id = await _create_interview(client)

    blocked = await client.post(f"/api/interviews/{source_id}/retake")
    assert blocked.status_code == 429


async def _skip_through_interview(client, interview_id: str) -> None:
    # every question skipped → judged at the floor (all 1s, 0/100)
    await client.post(f"/api/interviews/{interview_id}/start")
    for _ in range(3):
        skipped = await client.post(f"/api/interviews/{interview_id}/skip")
        assert skipped.status_code == 200
    finish = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finish.status_code == 200


async def test_retake_report_compares_with_previous_attempt(client):
    await _register(client)
    source_id = await _create_interview(client)
    await _skip_through_interview(client, source_id)
    source_report = (await client.get(f"/api/interviews/{source_id}/report")).json()
    # a first attempt has nothing to compare against
    assert source_report["previous_attempt"] is None

    retake = await client.post(f"/api/interviews/{source_id}/retake")
    retake_id = retake.json()["id"]
    await _complete_interview(client, retake_id)
    retake_report = (await client.get(f"/api/interviews/{retake_id}/report")).json()

    previous_attempt = retake_report["previous_attempt"]
    assert previous_attempt["interview_id"] == source_id
    # matches what the source's own report showed
    assert previous_attempt["overall"] == source_report["verdict"]["overall"]
    assert previous_attempt["decision"] == source_report["verdict"]["decision"]
    assert previous_attempt["finished_at"] == source_report["finished_at"]

    # same JD → the mock plans the same tags, so every tag is comparable
    source_tags = {
        tag for question in source_report["questions"] for tag in question["tags"]
    }
    skill_changes = previous_attempt["skill_changes"]
    assert [change["tag"] for change in skill_changes] == sorted(source_tags)
    for change in skill_changes:
        assert change["previous_score"] == pytest.approx(to_hundred(1.0))
        assert change["current_score"] > change["previous_score"]


async def test_retake_of_deleted_interview_has_no_comparison(client):
    await _register(client)
    source_id = await _create_interview(client)
    await _skip_through_interview(client, source_id)
    retake = await client.post(f"/api/interviews/{source_id}/retake")
    retake_id = retake.json()["id"]
    await client.delete(f"/api/interviews/{source_id}")

    await _complete_interview(client, retake_id)
    report = await client.get(f"/api/interviews/{retake_id}/report")
    assert report.json()["previous_attempt"] is None


async def test_retake_of_unfinished_interview_has_no_comparison(client):
    await _register(client)
    # retaken while still `ready` — there are no scores to compare against
    source_id = await _create_interview(client)
    retake = await client.post(f"/api/interviews/{source_id}/retake")
    retake_id = retake.json()["id"]

    await _complete_interview(client, retake_id)
    report = await client.get(f"/api/interviews/{retake_id}/report")
    assert report.json()["previous_attempt"] is None


async def test_delete_interview_hides_it_everywhere(client):
    await _register(client)
    interview_id = await _create_interview(client)

    delete = await client.delete(f"/api/interviews/{interview_id}")
    assert delete.status_code == 204

    assert (await client.get(f"/api/interviews/{interview_id}")).status_code == 404
    listing = await client.get("/api/interviews")
    assert listing.json()["interviews"] == []

    # idempotence: deleting again is a 404, not a crash
    assert (await client.delete(f"/api/interviews/{interview_id}")).status_code == 404


async def test_delete_requires_ownership(client):
    await _register(client)
    interview_id = await _create_interview(client)

    await client.post("/api/auth/logout")
    await _register(client, OTHER_CREDENTIALS)

    assert (await client.delete(f"/api/interviews/{interview_id}")).status_code == 404


async def test_deleted_interview_still_counts_toward_quota(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 1)
    await _register(client)
    interview_id = await _create_interview(client)

    delete = await client.delete(f"/api/interviews/{interview_id}")
    assert delete.status_code == 204

    # the slot is NOT refunded — otherwise create→delete→create would
    # loop around the daily limit
    blocked = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert blocked.status_code == 429


async def test_quota_blocks_after_daily_limit(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 2)
    await _register(client)
    await _create_interview(client)
    await _create_interview(client)

    blocked = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert blocked.status_code == 429
    assert "limit" in blocked.json()["detail"].lower()


async def test_quota_endpoint_reports_usage(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 5)
    await _register(client)
    await _create_interview(client)

    quota = await client.get("/api/quota")
    assert quota.status_code == 200
    body = quota.json()
    assert body["limit"] == 5
    assert body["used_today"] == 1
    assert body["remaining"] == 4
    assert body["resets_at"]
    assert body["site_cap_reached"] is False


async def test_quota_refunds_abandoned_interviews(client, monkeypatch):
    from app.config import settings
    from app.db.models import InterviewStatus

    monkeypatch.setattr(settings, "daily_interview_limit", 1)
    await _register(client)
    interview_id = await _create_interview(client)

    blocked = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert blocked.status_code == 429

    # abandon the interview directly — only the backend can set this status
    async with new_session() as db:
        interview = (
            await db.execute(
                select(Interview).where(Interview.id == uuid.UUID(interview_id))
            )
        ).scalar_one()
        interview.status = InterviewStatus.abandoned
        await db.commit()

    # the slot is free again
    retry = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert retry.status_code == 201


async def test_quota_requires_auth(client):
    assert (await client.get("/api/quota")).status_code == 401


async def test_site_quota_blocks_across_users_and_reports_flag(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 5)
    monkeypatch.setattr(settings, "site_daily_interview_limit", 1)

    await _register(
        client,
        {"email": "first-candidate@example.com", "password": "strong-password-1"},
    )
    await _create_interview(client)
    await client.post("/api/auth/logout")

    # A brand-new account still hits the site-wide daily cap.
    await _register(
        client,
        {"email": "second-candidate@example.com", "password": "strong-password-2"},
    )
    quota_response = await client.get("/api/quota")
    assert quota_response.status_code == 200
    quota_body = quota_response.json()
    assert quota_body["used_today"] == 0
    assert quota_body["remaining"] == 5
    assert quota_body["site_cap_reached"] is True

    blocked_response = await client.post(
        "/api/interviews",
        json={"jd_text": JD, "session_type": "screen"},
    )
    assert blocked_response.status_code == 429
    assert "site" in blocked_response.json()["detail"].lower()


async def test_site_quota_zero_disables_cap(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "daily_interview_limit", 5)
    monkeypatch.setattr(settings, "site_daily_interview_limit", 0)

    await _register(
        client,
        {"email": "unlimited-site@example.com", "password": "strong-password-3"},
    )
    await _create_interview(client)

    quota_response = await client.get("/api/quota")
    assert quota_response.status_code == 200
    assert quota_response.json()["site_cap_reached"] is False


async def test_answer_before_start_is_409(client):
    await _register(client)
    interview_id = await _create_interview(client)

    response = await client.post(
        f"/api/interviews/{interview_id}/answer",
        json={"text": "Too early."},
    )
    assert response.status_code == 409


async def test_report_before_complete_is_409(client):
    await _register(client)
    interview_id = await _create_interview(client)
    await client.post(f"/api/interviews/{interview_id}/start")

    response = await client.get(f"/api/interviews/{interview_id}/report")
    assert response.status_code == 409


async def test_other_user_cannot_access_interview(client):
    await _register(client)
    interview_id = await _create_interview(client)

    await client.post("/api/auth/logout")
    await _register(client, OTHER_CREDENTIALS)

    for path in (
        f"/api/interviews/{interview_id}",
        f"/api/interviews/{interview_id}/start",
        f"/api/interviews/{interview_id}/report",
    ):
        if path.endswith("/start"):
            response = await client.post(path)
        else:
            response = await client.get(path)
        assert response.status_code == 404


async def _complete_interview(client, interview_id: str) -> None:
    start = await client.post(f"/api/interviews/{interview_id}/start")
    assert start.status_code == 200
    for _ in range(3):
        await _answer_through_question(client, interview_id)
    finish = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finish.status_code == 200


async def test_list_requires_auth(client):
    response = await client.get("/api/interviews")
    assert response.status_code == 401


async def test_list_newest_first_with_scores(client):
    await _register(client)
    completed_id = await _create_interview(client)
    await _complete_interview(client, completed_id)
    ready_id = await _create_interview(client)

    response = await client.get("/api/interviews")
    assert response.status_code == 200
    interviews = response.json()["interviews"]
    assert [item["id"] for item in interviews] == [ready_id, completed_id]

    ready, completed = interviews
    assert ready["status"] == "ready"
    assert ready["overall_score"] is None
    assert ready["finished_at"] is None
    assert ready["question_count"] == 3
    # mock intake parses the profile synchronously at create time
    assert ready["role"]

    assert completed["status"] == "complete"
    assert 0 <= completed["overall_score"] <= 100
    assert completed["finished_at"] is not None
    assert completed["question_count"] == 3


async def test_list_only_shows_own_interviews(client):
    await _register(client)
    await _create_interview(client)

    await client.post("/api/auth/logout")
    await _register(client, OTHER_CREDENTIALS)

    response = await client.get("/api/interviews")
    assert response.status_code == 200
    assert response.json()["interviews"] == []


async def test_delete_me_cascades_interviews(client):
    await _register(client)
    await _create_interview(client)

    delete = await client.delete("/api/me")
    assert delete.status_code == 204

    async with new_session() as db:
        interview_count = (
            await db.execute(select(func.count()).select_from(Interview))
        ).scalar_one()
        user_count = (
            await db.execute(select(func.count()).select_from(User))
        ).scalar_one()
    assert interview_count == 0
    assert user_count == 0

    # recreate user so the truncate-after-test cleanup still has a valid session
    await _register(client)


async def _complete_screen_interview(client, *, resume_text: str | None = None) -> str:
    payload: dict[str, str] = {"jd_text": JD, "session_type": "screen"}
    if resume_text is not None:
        payload["resume_text"] = resume_text
    created = await client.post("/api/interviews", json=payload)
    assert created.status_code == 201
    interview_id = created.json()["id"]

    start = await client.post(f"/api/interviews/{interview_id}/start")
    assert start.status_code == 200
    for _ in range(3):
        await _answer_through_question(client, interview_id)
    finished = await client.post(f"/api/interviews/{interview_id}/finish")
    assert finished.status_code == 200
    assert finished.json()["status"] == "complete"
    return interview_id


async def test_share_report_lifecycle_and_privacy(client):
    await _register(client)

    # unfinished interview cannot be shared
    unfinished_id = await _create_interview(client, session_type="screen")
    premature_share = await client.post(f"/api/interviews/{unfinished_id}/share")
    assert premature_share.status_code == 409

    # completed interview with resume highlights can be shared
    completed_id = await _complete_screen_interview(
        client, resume_text="Led payments migration at SecretCorp."
    )
    first_share = await client.post(f"/api/interviews/{completed_id}/share")
    assert first_share.status_code == 200
    share_token = first_share.json()["share_token"]
    assert len(share_token) >= 24

    # idempotent: sharing again keeps the same active token
    second_share = await client.post(f"/api/interviews/{completed_id}/share")
    assert second_share.status_code == 200
    assert second_share.json()["share_token"] == share_token

    # owner's report surfaces the active token
    owner_report = await client.get(f"/api/interviews/{completed_id}/report")
    assert owner_report.status_code == 200
    assert owner_report.json()["share_token"] == share_token

    # another user cannot share or revoke someone else's interview
    await client.post("/api/auth/logout")
    await _register(client, OTHER_CREDENTIALS)
    other_share = await client.post(f"/api/interviews/{completed_id}/share")
    assert other_share.status_code == 404
    other_revoke = await client.delete(f"/api/interviews/{completed_id}/share")
    assert other_revoke.status_code == 404

    # anonymous visitor can read the shared report without PII or resume claims
    await client.post("/api/auth/logout")
    public_response = await client.get(f"/api/shared/{share_token}")
    assert public_response.status_code == 200
    public_body = public_response.json()
    assert public_body["status"] == "complete"
    assert len(public_body["questions"]) == 3
    assert "id" not in public_body
    assert "share_token" not in public_body
    assert "previous_attempt" not in public_body
    assert public_body["profile"]["resume_claims"] == []

    # unknown token returns 404
    missing_response = await client.get("/api/shared/nonexistent-token-value")
    assert missing_response.status_code == 404

    # owner revokes the share link — public URL immediately stops resolving
    login = await client.post("/api/auth/login", json=CREDENTIALS)
    assert login.status_code == 200
    revoke = await client.delete(f"/api/interviews/{completed_id}/share")
    assert revoke.status_code == 204
    revoked_report = await client.get(f"/api/interviews/{completed_id}/report")
    assert revoked_report.json()["share_token"] is None

    await client.post("/api/auth/logout")
    after_revoke = await client.get(f"/api/shared/{share_token}")
    assert after_revoke.status_code == 404


async def test_deleting_shared_interview_invalidates_public_link(client):
    await _register(client)
    interview_id = await _complete_screen_interview(client)

    shared = await client.post(f"/api/interviews/{interview_id}/share")
    assert shared.status_code == 200
    share_token = shared.json()["share_token"]

    deleted = await client.delete(f"/api/interviews/{interview_id}")
    assert deleted.status_code == 204

    await client.post("/api/auth/logout")
    public_response = await client.get(f"/api/shared/{share_token}")
    assert public_response.status_code == 404
