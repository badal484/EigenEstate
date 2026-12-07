"""An outgoing call: the agent waits for the person to pick up, and stops waiting as soon as
the phone side has left the room (a cancelled call never changes its status)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any, cast

from eigen_voice import main

SIP = main.SIP_KIND


def participant(status: str) -> Any:
    return cast(Any, SimpleNamespace(kind=SIP, attributes={"sip.callStatus": status}))


def test_answered_call_starts() -> None:
    assert asyncio.run(main._wait_answered(participant("active"))) is True


def test_hung_up_call_does_not_start() -> None:
    assert asyncio.run(main._wait_answered(participant("hangup"))) is False


def test_stops_waiting_when_the_phone_side_left() -> None:
    ringing = participant("ringing")
    result = asyncio.run(asyncio.wait_for(main._wait_answered(ringing, lambda: False), 1.0))
    assert result is False


def test_browser_participants_need_no_answer() -> None:
    other = cast(Any, SimpleNamespace(kind=None, attributes={}))
    assert asyncio.run(main._wait_answered(other)) is True
