"""The opening waits for the caller's audio (10 Dec: first words heard 8 s after answering)."""

from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

from livekit import rtc

from eigen_voice.agent import caller_audio_ready


def _room(*pubs: SimpleNamespace) -> SimpleNamespace:
    p = SimpleNamespace(track_publications={str(i): x for i, x in enumerate(pubs)})
    return SimpleNamespace(remote_participants={"caller": p})


async def test_speaks_as_soon_as_the_callers_audio_arrives() -> None:
    audio = SimpleNamespace(kind=rtc.TrackKind.KIND_AUDIO, subscribed=False)
    room = _room(audio)

    async def subscribe_later() -> None:
        await asyncio.sleep(0.1)
        audio.subscribed = True

    task = asyncio.ensure_future(subscribe_later())
    started = time.monotonic()
    assert await caller_audio_ready(room, wait_s=2.0, settle_s=0.0)  # type: ignore[arg-type]
    assert time.monotonic() - started < 1.0
    await task


async def test_never_waits_longer_than_the_limit() -> None:
    room = _room(SimpleNamespace(kind=rtc.TrackKind.KIND_VIDEO, subscribed=True))
    started = time.monotonic()
    assert not await caller_audio_ready(room, wait_s=0.2, settle_s=0.0)  # type: ignore[arg-type]
    assert time.monotonic() - started < 0.6
    assert not await caller_audio_ready(None)


# --- Outgoing calls greet after the person's "hello" (10 Dec: the line carried no sound for
# the first 5 s after "answered"; only the end of the greeting was heard).

import eigen_voice.agent as agent_mod  # noqa: E402
from eigen_voice.agent import AdvisorAgent  # noqa: E402


class _Session:
    def __init__(self) -> None:
        self.said: list[tuple[float, str]] = []
        self.cleared = 0

    def say(self, text: str, allow_interruptions: bool = True) -> None:
        self.said.append((time.monotonic(), text))

    def clear_user_turn(self) -> None:
        self.cleared += 1


def _caller(wait_for_hello: bool) -> SimpleNamespace:
    async def opening() -> SimpleNamespace:
        return SimpleNamespace(text="Hi, this is Sarvesh.")

    rt = SimpleNamespace(
        opened=False,
        record_played_speech=lambda: None,
        text_mode=False,
        room=_room(SimpleNamespace(kind=rtc.TrackKind.KIND_AUDIO, subscribed=True)),
        brain=SimpleNamespace(opening=opening),
        wait_for_hello=wait_for_hello,
        hello=asyncio.Event(),
        greeted_at=None,
        caller_left=False,
    )
    return SimpleNamespace(rt=rt, session=_Session())


async def test_outgoing_call_greets_right_after_the_hello(monkeypatch) -> None:
    monkeypatch.setattr(agent_mod, "HELLO_GAP_S", 0.0)
    me = _caller(wait_for_hello=True)
    started = time.monotonic()
    loop = asyncio.get_running_loop()
    loop.call_later(0.2, me.rt.hello.set)
    await AdvisorAgent.on_enter(me)  # type: ignore[arg-type]
    ((at, text),) = me.session.said
    assert 0.15 < at - started < 1.0
    assert text == "Hi, this is Sarvesh."
    assert me.session.cleared == 1 and me.rt.greeted_at is not None


async def test_outgoing_call_greets_anyway_if_the_person_stays_quiet(monkeypatch) -> None:
    monkeypatch.setattr(agent_mod, "HELLO_WAIT_S", 0.2)
    me = _caller(wait_for_hello=True)
    started = time.monotonic()
    await AdvisorAgent.on_enter(me)  # type: ignore[arg-type]
    ((at, _),) = me.session.said
    assert 0.15 < at - started < 1.0


async def test_other_calls_greet_at_once_and_only_once() -> None:
    me = _caller(wait_for_hello=False)
    started = time.monotonic()
    await AdvisorAgent.on_enter(me)  # type: ignore[arg-type]
    await AdvisorAgent.on_enter(me)  # type: ignore[arg-type]
    assert len(me.session.said) == 1
    assert me.session.said[0][0] - started < 0.2


def test_waiting_for_hello_is_off_unless_turned_on() -> None:
    from eigen_voice.config import load_settings

    assert load_settings({}).wait_for_hello is False
    assert load_settings({"VOICE_WAIT_FOR_HELLO": "1"}).wait_for_hello is True
