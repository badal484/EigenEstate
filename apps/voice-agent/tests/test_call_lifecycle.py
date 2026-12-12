"""How a call's job ends: the real AgentSession (text mode) and the real HTTP gateway client,
with a fake LiveKit job and a fake API server.

The fake job behaves like LiveKit 1.9: `shutdown()` runs every shutdown callback at the same
time (job_proc_lazy_main creates one task per callback). The fake API answers the opening line
and records the end-of-call report; it answers the report slowly, like a busy API, so a
connection closed too early shows up as a lost report.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Callable, Coroutine
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from livekit.agents import AgentSession
from livekit.agents.voice.events import CloseReason

from eigen_voice.agent import AdvisorAgent, CallRuntime
from eigen_voice.brain import CallBrain, Say
from eigen_voice.gateway import HttpGateway
from eigen_voice.lifecycle import CallLifecycle, report_end
from eigen_voice.model import GatewayFakeModel, gateway_only_llm

from .fakes import CALL_ID, start_info

END_DELAY_S = 0.3


class FakeJob:
    """A LiveKit JobContext as far as ending the job goes."""

    def __init__(self) -> None:
        self._callbacks: list[Callable[[], Coroutine[Any, Any, None]]] = []
        self.reasons: list[str] = []
        self.done = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    def add_shutdown_callback(self, callback: Callable[[], Coroutine[Any, Any, None]]) -> None:
        self._callbacks.append(callback)

    def shutdown(self, reason: str = "user requested") -> None:
        self.reasons.append(reason)
        if self._task is None:
            self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        tasks = [asyncio.create_task(cb()) for cb in self._callbacks]
        await asyncio.gather(*tasks, return_exceptions=True)
        self.done.set()


class FakeApi:
    def __init__(self, log: list[str]) -> None:
        self.log = log
        self.ends: list[dict[str, object]] = []
        self.events: list[str] = []
        app = web.Application()
        app.router.add_post("/api/v1/internal/voice/calls/{id}/end", self._end)
        app.router.add_post("/api/v1/internal/voice/calls/{id}/events", self._event)
        app.router.add_post("/api/v1/internal/voice/{tail:.*}", self._other)
        self.server = TestServer(app)

    async def _end(self, req: web.Request) -> web.Response:
        assert req.match_info["id"] == CALL_ID
        assert req.headers["x-call-token"] == "call-token-for-this-call"
        body = await req.json()
        await asyncio.sleep(END_DELAY_S)
        self.ends.append(body)
        self.log.append("api: end saved")
        return web.json_response({"ok": True})

    async def _event(self, req: web.Request) -> web.Response:
        self.events.append((await req.json())["kind"])
        return web.json_response({"ok": True})

    async def _other(self, _req: web.Request) -> web.Response:
        return web.json_response({})


class LoggedGateway(HttpGateway):
    def __init__(self, api_url: str, log: list[str]) -> None:
        super().__init__(api_url, "service-token-for-tests")
        self.log = log

    async def aclose(self) -> None:
        self.log.append("agent: gateway closed")
        await super().aclose()


class LiveCall:
    """The entrypoint's wiring (main.py), minus LiveKit's room."""

    def __init__(self, api_url: str, log: list[str]) -> None:
        self.job = FakeJob()
        self.gateway = LoggedGateway(api_url, log)
        start = start_info()
        self.gateway.bind(start)
        self.brain = CallBrain(start, self.gateway, GatewayFakeModel(self.gateway))

        async def hang_up(_leave_only: bool) -> None:
            self.job.shutdown("call over")

        self.rt = CallRuntime(
            self.brain,
            self.gateway,
            text_mode=True,
            transferer=None,
            hang_up=hang_up,
            recorder=None,
        )
        self.session = AgentSession(llm=gateway_only_llm())
        self.rt.attach(self.session, None)
        lifecycle = CallLifecycle(self.job, self.gateway)
        lifecycle.watch(self.session)
        lifecycle.before_close(report_end(self.rt, self.brain))

    def caller_leaves(self) -> None:
        # Exactly what LiveKit's RoomIO does when the linked participant disconnects.
        self.session._close_soon(reason=CloseReason.PARTICIPANT_DISCONNECTED)  # pyright: ignore[reportPrivateUsage]


@pytest.fixture
async def api() -> AsyncIterator[tuple[FakeApi, list[str]]]:
    log: list[str] = []
    fake = FakeApi(log)
    await fake.server.start_server()
    yield fake, log
    await fake.server.close()


async def _started_call(fake: FakeApi, log: list[str]) -> LiveCall:
    call = LiveCall(str(fake.server.make_url("/api/v1")), log)
    await call.session.start(AdvisorAgent(call.rt))
    return call


async def test_the_job_ends_and_the_call_is_completed_when_the_caller_leaves(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    call.caller_leaves()

    # Without the session "close" handler the job would run on with nobody in the room and
    # the end of the call would never be reported (the call stuck IN_PROGRESS).
    await asyncio.wait_for(call.job.done.wait(), timeout=5)
    assert call.job.reasons == ["session closed"]
    assert len(fake.ends) == 1
    assert fake.ends[0]["status"] == "COMPLETED"
    assert call.brain.ended


async def test_the_end_report_reaches_the_api_before_the_gateway_closes(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    call.caller_leaves()
    await asyncio.wait_for(call.job.done.wait(), timeout=5)

    # The API saved the report (it answers only after END_DELAY_S) before the agent closed
    # its connection; with the two shutdown steps running side by side the connection was
    # closed first and the report was lost.
    assert log == ["api: end saved", "agent: gateway closed"]
    assert json.loads(json.dumps(fake.ends[0]["usage"])) == {
        "sttSeconds": 0.0,
        "ttsCharacters": call.rt.tts_characters,
        "speechProvider": "fake",
    }


async def test_hanging_up_by_the_agent_still_reports_once(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    await call.brain.finish("COMPLETED", "DONT_CALL", stt_seconds=0, tts_characters=0)
    call.job.shutdown("call over")
    await asyncio.wait_for(call.job.done.wait(), timeout=5)

    # The end was already reported by the agent: shutting down does not report it again.
    assert [e["reason"] for e in fake.ends] == ["DONT_CALL"]
    assert log[-1] == "agent: gateway closed"


async def test_a_caller_who_hangs_up_is_noted_in_the_transcript(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    call.caller_leaves()
    await asyncio.wait_for(call.job.done.wait(), timeout=5)

    # Owner, 11 Dec: "if the client hangs up by their own, how do we know?"
    assert fake.events[-1] == "CALLER_HUNG_UP"
    assert "ADVISOR_ENDED" not in fake.events


async def test_the_advisor_ending_the_call_is_noted_not_as_a_hang_up(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    await call.rt.close(status="COMPLETED", reason=None)
    await asyncio.wait_for(call.job.done.wait(), timeout=5)

    assert "ADVISOR_ENDED" in fake.events
    assert "CALLER_HUNG_UP" not in fake.events
    assert len(fake.ends) == 1


async def test_nothing_is_said_or_prompted_after_the_caller_hangs_up(
    api: tuple[FakeApi, list[str]],
) -> None:
    fake, log = api
    call = await _started_call(fake, log)

    # Owner, 11 Dec (Raj's call): "Hello? Are you still there?" two seconds after he hung up.
    said: list[str] = []
    call.session.say = lambda text, **_kw: said.append(text)  # type: ignore[method-assign]
    call.rt.mark_caller_left()
    await call.rt.speak([Say("Hello? Are you still there?", "phrase")])
    await asyncio.wait_for(call.rt.watch_timers(), timeout=2)  # returns at once

    assert "Hello? Are you still there?" not in said
    assert "SILENCE_PROMPT" not in fake.events


def test_end_of_turn_ms_reads_the_livekit_1_9_name() -> None:
    from eigen_voice.agent import end_of_turn_ms

    assert end_of_turn_ms({"end_of_turn_delay": 0.734}) == 734
    assert end_of_turn_ms({"end_of_utterance_delay": 1.2}) == 1200
    assert end_of_turn_ms({}) is None
