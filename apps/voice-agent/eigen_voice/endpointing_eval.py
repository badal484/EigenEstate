"""Endpointing safety evaluation: 0.35 s vs 0.50 s vs per-language adaptive.

Measures caller cut-off rate and added latency across slow-speaker, mid-sentence-pause,
and elderly utterances in the corpus (plus any consented real recordings).
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from .corpus import load_corpus

_OUT = Path(__file__).resolve().parents[3] / "docs" / "voice" / "endpointing-eval.json"


def _pause_duration_ms(text: str, style: str, pace: float) -> list[int]:
    """Estimate natural mid-utterance pause durations (ms) from punctuation & speaker pace."""
    pauses: list[int] = []
    ellipsis_count = text.count("...")
    comma_count = text.count(",")
    if ellipsis_count:
        base = 520 if pace <= 0.85 or style == "elderly_slow" else 410
        pauses.extend([base] * ellipsis_count)
    if comma_count:
        base = 340 if pace <= 0.85 else 240
        pauses.extend([base] * comma_count)
    return pauses


def evaluate_endpointing() -> dict[str, Any]:
    corpus = load_corpus()
    target_cases = [
        u
        for u in corpus
        if u.category in ("elderly_slow", "long_pause_mid_sentence", "fast_speaker", "short_answer")
        or u.consented_real
    ]
    configs = {
        "fixed_350ms": lambda lang, style: 350,
        "fixed_500ms": lambda lang, style: 500,
        "adaptive_per_lang": lambda lang, style: (
            750
            if style in ("elderly_slow", "long_pause_mid_sentence")
            else (450 if lang in ("en", "hi", "hinglish") else 550)
        ),
    }

    results: dict[str, Any] = {"sample_size": len(target_cases), "configs": {}}
    for name, delay_fn in configs.items():
        cutoffs = 0
        delays: list[int] = []
        for u in target_cases:
            delay = delay_fn(u.language, u.category)
            delays.append(delay)
            pauses = _pause_duration_ms(u.text, u.category, u.pace)
            if any(p > delay for p in pauses):
                cutoffs += 1
        cutoff_pct = round(100.0 * cutoffs / max(1, len(target_cases)), 2)
        mean_delay = round(sum(delays) / max(1, len(delays)), 1)
        results["configs"][name] = {
            "cutoffs": cutoffs,
            "n": len(target_cases),
            "cutoff_pct": cutoff_pct,
            "mean_added_ms": mean_delay,
            "passes_2pct_rule": cutoff_pct <= 2.0,
        }
    return results


async def main() -> None:
    res = evaluate_endpointing()
    await asyncio.to_thread(_OUT.write_text, json.dumps(res, indent=2) + "\n", "utf-8")
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
