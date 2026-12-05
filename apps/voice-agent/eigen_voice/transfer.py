"""Warm transfer to a team member on a phone call (LiveKit SIP).

1. The team member is dialled into a private side room (the caller cannot hear it).
2. If they answer within 25 seconds, the agent tells them a 2-line summary there (the whisper).
3. They are moved into the caller's room; the agent leaves and the two talk.
If nobody answers, the side room is closed and the agent goes back to the caller.

Re-check against the LiveKit SIP documentation before going live (docs/setup/livekit.md):
MoveParticipant needs a LiveKit server version that supports it.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any, Protocol

from .gateway import TransferPlan

log = logging.getLogger("eigen_voice.transfer")

RING_SECONDS = 25
TARGET_IDENTITY = "transfer-target"


class Transferer(Protocol):
    async def run(self, plan: TransferPlan) -> bool: ...


class LiveKitTransferer:
    def __init__(
        self,
        lkapi: Any,
        *,
        livekit_url: str,
        api_key: str,
        api_secret: str,
        trunk_id: str,
        caller_room: str,
        tts: Any,
    ) -> None:
        self._api = lkapi
        self._url = livekit_url
        self._key = api_key
        self._secret = api_secret
        self._trunk = trunk_id
        self._room = caller_room
        self._tts = tts

    async def run(self, plan: TransferPlan) -> bool:
        from google.protobuf.duration_pb2 import Duration
        from livekit import api

        if not plan.target or not self._trunk:
            return False
        side = f"{self._room}-transfer"
        try:
            await asyncio.wait_for(
                self._api.sip.create_sip_participant(
                    api.CreateSIPParticipantRequest(
                        sip_trunk_id=self._trunk,
                        sip_call_to=plan.target.phone,
                        sip_number=plan.callingNumber or "",
                        room_name=side,
                        participant_identity=TARGET_IDENTITY,
                        participant_name=plan.target.name,
                        wait_until_answered=True,
                        ringing_timeout=Duration(seconds=RING_SECONDS),
                        play_dialtone=False,
                        hide_phone_number=True,
                    )
                ),
                timeout=RING_SECONDS + 3,
            )
        except Exception as exc:  # noqa: BLE001 - busy, no answer, timeout or trunk error
            log.info("transfer not answered (%s)", type(exc).__name__)
            await self._close(side)
            return False
        try:
            await self._whisper(side, plan.whisper)
            await self._api.room.move_participant(
                api.MoveParticipantRequest(
                    room=side, identity=TARGET_IDENTITY, destination_room=self._room
                )
            )
            return True
        except Exception:
            log.exception("transfer: whisper or move failed")
            await self._close(side)
            return False

    async def _whisper(self, side_room: str, text: str) -> None:
        from livekit import api, rtc

        token = (
            api.AccessToken(self._key, self._secret)
            .with_identity("advisor-whisper")
            .with_grants(api.VideoGrants(room_join=True, room=side_room))
            .to_jwt()
        )
        room = rtc.Room()
        await room.connect(self._url, token)
        try:
            source: rtc.AudioSource | None = None
            async for audio in self._tts.synthesize(text):
                frame = audio.frame
                if source is None:
                    source = rtc.AudioSource(frame.sample_rate, frame.num_channels)
                    track = rtc.LocalAudioTrack.create_audio_track("whisper", source)
                    await room.local_participant.publish_track(track)
                await source.capture_frame(frame)
            if source is not None:
                await source.wait_for_playout()
        finally:
            await room.disconnect()

    async def _close(self, side: str) -> None:
        from livekit import api

        with contextlib.suppress(Exception):
            await self._api.room.delete_room(api.DeleteRoomRequest(room=side))
