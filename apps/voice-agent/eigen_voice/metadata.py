"""Room and dispatch metadata. Participants can read it, so it carries ONLY the call id.

The worker never trusts anything else found there: a token, phone number or company detail in
metadata is refused, so a mistake elsewhere cannot leak it into the agent's behaviour.
"""

from __future__ import annotations

import json
import re

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


class MetadataError(ValueError):
    pass


def build_metadata(call_id: str) -> str:
    """What the API puts on a call's room and agent dispatch (mirrors roomMetadata in TS)."""
    if not _UUID.match(call_id):
        raise MetadataError("call id must be a UUID")
    return json.dumps({"callId": call_id})


def parse_call_id(metadata: str | None) -> str | None:
    """The call id from metadata; None for an empty one (an inbound SIP room).

    Raises MetadataError when metadata holds anything other than exactly {"callId": <uuid>}.
    """
    if not metadata or not metadata.strip():
        return None
    try:
        data = json.loads(metadata)
    except json.JSONDecodeError as exc:
        raise MetadataError("metadata is not JSON") from exc
    if not isinstance(data, dict) or set(data.keys()) != {"callId"}:
        raise MetadataError("metadata must hold only the call id")
    call_id = data["callId"]
    if not isinstance(call_id, str) or not _UUID.match(call_id):
        raise MetadataError("call id must be a UUID")
    return call_id
