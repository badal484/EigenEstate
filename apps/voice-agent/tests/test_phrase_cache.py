from __future__ import annotations

from pathlib import Path

from eigen_voice.phrase_cache import PhraseCache
from eigen_voice.sentences import SentenceBuffer


def test_sentence_buffer_splits_first_clause_for_low_latency() -> None:
    buf = SentenceBuffer(clause_split=True)
    # First clause >= 28 chars ending with comma + space flushes early
    first = buf.push("Sure, Riverside Greens in Baner, starts around seventy-three lakh. ")
    assert first == [
        "Sure, Riverside Greens in Baner,",
        "starts around seventy-three lakh.",
    ]


def test_phrase_cache_roundtrip(tmp_path: Path) -> None:
    cache = PhraseCache(tmp_path)
    assert cache.get("roopa_en_conversational", "en", "One moment.") is None
    cache.put("roopa_en_conversational", "en", "One moment.", b"RIFFdemo")
    assert cache.get("roopa_en_conversational", "en", "One moment.") == b"RIFFdemo"
