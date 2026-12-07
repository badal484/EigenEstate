from __future__ import annotations

import json
from pathlib import Path

from eigen_voice.corpus import (
    CORPUS_CATEGORIES,
    CORPUS_LANGUAGES,
    build_synthetic_corpus,
    load_corpus,
)


def test_synthetic_corpus_has_at_least_150_utterances_and_all_coverage() -> None:
    items = build_synthetic_corpus()
    assert len(items) >= 150
    langs = {i.language for i in items}
    cats = {i.category for i in items}
    assert set(CORPUS_LANGUAGES).issubset(langs)
    assert set(CORPUS_CATEGORIES).issubset(cats)


def test_load_corpus_picks_up_consented_real_recordings(tmp_path: Path) -> None:
    real_dir = tmp_path / "consented-real"
    real_dir.mkdir()
    (real_dir / "sample1.wav").write_bytes(b"RIFF")
    (real_dir / "sample1.json").write_text(
        json.dumps(
            {
                "id": "real_001",
                "language": "hi",
                "category": "short_answer",
                "text": "Haan ji",
                "written_consent": True,
            }
        ),
        encoding="utf-8",
    )
    (real_dir / "noconsent.wav").write_bytes(b"RIFF")
    (real_dir / "noconsent.json").write_text(
        json.dumps({"id": "bad", "written_consent": False}), encoding="utf-8"
    )
    items = load_corpus(tmp_path)
    real = [i for i in items if i.consented_real]
    assert len(real) == 1
    assert real[0].id == "real_001"
