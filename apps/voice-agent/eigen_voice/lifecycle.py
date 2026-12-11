"""How a call's job ends, kept apart from main.py so it can be tested with a fake job and room.

Two rules learnt on a live call:
1. When the caller leaves, LiveKit closes the AgentSession but does not end the job; the job
   must be ended by us, or the end of the call is never reported (status stays IN_PROGRESS).
2. LiveKit runs all shutdown callbacks at the same time. Reporting the end and closing the
   gateway connection must therefore be ONE callback that runs them in order, or the
   connection closes while the report is still being sent.
"""

from __future__ import annotations

import contextlib
from collections.abc import Awaitable, Callable, Coroutine
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from livekit.agents import AgentSession

    from .agent import CallRuntime
    from .brain import CallBrain


class JobLike(Protocol):
    def add_shutdown_callback(self, callback: Callable[[], Coroutine[Any, Any, None]]) -> None: ...
    def shutdown(self, reason: str = ...) -> None: ...


class Closable(Protocol):
    async def aclose(self) -> None: ...


class CallLifecycle:
    def __init__(self, ctx: JobLike, gateway: Closable) -> None:
        self._ctx = ctx
        self._gateway = gateway
        self._steps: list[Callable[[], Awaitable[None]]] = []
        ctx.add_shutdown_callback(self._shutdown_in_order)

    def before_close(self, step: Callable[[], Awaitable[None]]) -> None:
        """A step that still needs the gateway (e.g. reporting the end of the call)."""
        self._steps.append(step)

    async def _shutdown_in_order(self) -> None:
        for step in self._steps:
            with contextlib.suppress(Exception):
                await step()
        await self._gateway.aclose()

    def watch(self, session: AgentSession[Any]) -> None:
        """End the job when the session closes (the caller left, or the session failed)."""

        def _on_close(_ev: object) -> None:
            self._ctx.shutdown("session closed")

        session.on("close", _on_close)


def report_end(rt: CallRuntime, brain: CallBrain) -> Callable[[], Awaitable[None]]:
    """The caller hung up or the call dropped: the end is still reported, so the after-call
    summary is written. Not after a warm transfer (the call goes on without the agent)."""

    async def step() -> None:
        if rt.transferred or brain.ended:
            return
        rt.mark_caller_left()
        await rt.upload_recording()
        # The agent did not end it, so the caller's side did (owner, 11 Dec: "if the client
        # hangs up by their own, how do we know?"): a note in the transcript says so.
        if not rt.closing:
            with contextlib.suppress(Exception):
                await brain.gateway.event("CALLER_HUNG_UP")
        with contextlib.suppress(Exception):
            await brain.finish(
                "COMPLETED", None, stt_seconds=rt.stt_seconds, tts_characters=rt.tts_characters
            )

    return step
