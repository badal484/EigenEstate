import json

import pytest

from eigen_voice.metadata import MetadataError, build_metadata, parse_call_id

CALL = "8f6b0c52-3c39-4d0e-9a51-1d2f9a7b6c10"


def test_metadata_holds_only_the_call_id() -> None:
    meta = build_metadata(CALL)
    assert json.loads(meta) == {"callId": CALL}
    assert parse_call_id(meta) == CALL


def test_empty_metadata_means_an_incoming_sip_room() -> None:
    assert parse_call_id("") is None
    assert parse_call_id(None) is None


@pytest.mark.parametrize(
    "meta",
    [
        json.dumps({"callId": CALL, "callToken": "secret"}),
        json.dumps({"callId": CALL, "phone": "+919999900001"}),
        json.dumps({"callId": CALL, "orgId": "x"}),
        json.dumps({"token": "secret"}),
        json.dumps({"callId": "not-a-uuid"}),
        json.dumps([CALL]),
        "{not json",
    ],
)
def test_anything_besides_the_call_id_is_refused(meta: str) -> None:
    with pytest.raises(MetadataError):
        parse_call_id(meta)


def test_build_refuses_a_non_uuid() -> None:
    with pytest.raises(MetadataError):
        build_metadata("+919999900001")
