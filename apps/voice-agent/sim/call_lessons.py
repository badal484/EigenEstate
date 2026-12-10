"""Learn from real calls: find the moments that went wrong and turn them into replay cases.

Reads calls from the local database (read only), flags each problem with the exact lines, prints
a report, and writes one replay case per call with problems to sim/from_calls/ (git-ignored:
it holds what customers said). `python -m sim.simulate_calls` replays those cases with the
current prompt and model, so a new version must get through every real bad moment.

    cd apps/voice-agent && uv run python -m sim.call_lessons [--since "2026-12-10"] [--limit 50]
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from collections import Counter
from pathlib import Path

DB = "postgresql://badal11@localhost:5432/eigenestate_dev"
OUT = Path(__file__).parent / "from_calls"

OTHER_SCRIPT = re.compile(r"[ঀ-෿]")  # Bengali to Sinhala: never in an en/hi call
DEVANAGARI = re.compile(r"[ऀ-ॿ]")
CONFUSED = re.compile(
    r"not understand|didn'?t understand|samajh nahi|समझ नहीं|what are you|kya bol|क्या बोल|"
    r"tum to acche se|अच्छे से बात|not telling you|why chennai",
    re.I,
)
LONG_DIGITS = re.compile(r"\d{5,}")


def rows(sql: str) -> list[dict[str, object]]:
    out = subprocess.run(
        ["psql", DB, "-At", "-c", f"SELECT coalesce(json_agg(t), '[]') FROM ({sql}) t"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    return json.loads(out or "[]")


def problems(turns: list[dict[str, object]]) -> list[tuple[int, str, str]]:
    """(turn seq, problem, evidence) for one call."""
    found: list[tuple[int, str, str]] = []
    asked: dict[str, int] = {}
    last_caller_locale = "en"
    for t in turns:
        seq, who, text = int(t["seq"]), str(t["speaker"]), str(t["text"] or "")
        if who == "CALLER":
            last_caller_locale = str(t["locale"] or last_caller_locale)
            if OTHER_SCRIPT.search(text):
                found.append((seq, "MISHEARD", text))
            if CONFUSED.search(text):
                found.append((seq, "CALLER_CONFUSED", text))
        elif who == "AGENT":
            total = t.get("total_ms")
            if isinstance(total, int) and total > 3000:
                found.append((seq, "SLOW_REPLY", f"{total} ms: {text}"))
            if t.get("grounding") == "FAILED":
                found.append((seq, "FACT_BLOCKED", f"{t.get('grounding_misses')}: {text}"))
            if re.search(r"connect(ing)? you|connect कर|जोड़", text, re.I):
                found.append((seq, "SAID_CONNECTING", text))
            if last_caller_locale == "en" and DEVANAGARI.search(text):
                found.append((seq, "WRONG_LANGUAGE", text))
            if text.strip().endswith("?") and "still there" not in text.lower():
                key = re.sub(r"\W+", " ", text.lower()).strip()
                if key in asked:
                    found.append((seq, "REPEATED_QUESTION", text))
                asked[key] = seq
        elif who == "SYSTEM" and re.search(r"model (was slow|failed)", text, re.I):
            found.append((seq, "MODEL_STALLED", text))
    return found


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2026-12-01")
    ap.add_argument("--limit", type=int, default=50)
    a = ap.parse_args()
    calls = rows(
        "SELECT id, left(created_at::text, 16) AS at, mode, test_mode FROM calls "
        f"WHERE created_at >= '{a.since}' AND room_name NOT LIKE 'sim-%' "
        f"ORDER BY created_at DESC LIMIT {int(a.limit)}"
    )
    OUT.mkdir(exist_ok=True)
    tally: Counter[str] = Counter()
    for c in calls:
        turns = rows(
            "SELECT seq, speaker, locale, text, total_ms, grounding, grounding_misses "
            f"FROM call_turns WHERE call_id = '{c['id']}' ORDER BY seq"
        )
        found = problems(turns)
        if not found:
            continue
        tally.update(p for _, p, _ in found)
        print(f"\nCall {str(c['id'])[:8]} at {c['at']} ({c['mode']})")
        for seq, p, ev in found:
            print(f"  #{seq:<3} {p:<18} {LONG_DIGITS.sub('#####', ev)[:120]}")
        # Replay case: what the caller said, up to the last problem (long numbers masked).
        last = max(seq for seq, _, _ in found)
        said = [
            LONG_DIGITS.sub("#####", str(t["text"]))
            for t in turns
            if t["speaker"] == "CALLER" and int(t["seq"]) <= last + 1 and t["text"]
        ]
        # The engine writes a turn again as it grows ("Yes." then "Yes. Yes."): keep the last.
        lines = [
            s for i, s in enumerate(said) if not (i + 1 < len(said) and said[i + 1].startswith(s))
        ]
        (OUT / f"{str(c['id'])[:8]}.json").write_text(
            json.dumps(
                {"call": c["id"], "problems": sorted({p for _, p, _ in found}), "caller": lines},
                ensure_ascii=False,
                indent=2,
            )
        )
    print("\nProblems across calls:", dict(tally.most_common()) or "none")
    print(f"Replay cases in {OUT} (run: python -m sim.simulate_calls --from-calls)")


if __name__ == "__main__":
    main()
