"""Simulated lead calls: the real call brain, the real model and the local API voice gateway.

Each scenario is a caller written the way speech-to-text hands us their words (English mode:
Hindi arrives in Roman letters). The call is a TEST call (never dials, never writes to the CRM,
never changes consent). Prints the transcript with how fast the first words came, then simple
checks: replies in the caller's language, no "connecting you" when nobody can take the call,
no "I'm sending", no guessed place, no repeated question, requirement saved.

    cd apps/voice-agent && uv run --env-file ../../.env python -m sim.simulate_calls [name]
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import sys
import time
import uuid
from pathlib import Path

from eigen_voice.brain import CallBrain
from eigen_voice.config import load_settings
from eigen_voice.gateway import HttpGateway
from eigen_voice.main import build_model

SCENARIOS: dict[str, list[str]] = {
    "english": [
        "Yes.",
        "Yes, tell me.",
        "Baner, Pune.",
        "2 BHK.",
        "Ready to move.",
        "Around 80 lakh.",
        "For my own use.",
        "Tomorrow evening around 6.",
        "Okay, thank you.",
    ],
    "hinglish": [
        "Haan ji.",
        "Haan boliye.",
        "Pune mein Baner.",
        "2 BHK chahiye.",
        "Under construction bhi chalega.",
        "Budget 70-80 lakh hai.",
        "Investment ke liye.",
        "Kal shaam ko call karna.",
        "7 baje.",
        "Theek hai.",
    ],
    "busy": ["Yes.", "I'm driving right now, call me later.", "Evening 7 pm.", "Okay bye."],
    "not_interested": ["Yes.", "I'm not looking for any property now.", "No, thanks."],
    # 17 Dec call: the caller never enquired; the advisor kept offering the 3 BHK.
    "never_enquired": [
        "Yes.",
        "Yes, yes.",
        "I haven't inquired, sir. Why are you asking me?",
        "No no, I am not interested.",
    ],
    "wants_person": [
        "Yes.",
        "Can I talk to someone from your team?",
        "Tomorrow 11 am.",
        "Okay.",
    ],
    "misheard": ["Yes.", "Yes, go ahead.", "Ah wa.", "Baner.", "3 BHK.", "Either is fine."],
    "robot_brochure": [
        "Yes.",
        "Who are you? Are you a robot?",
        "Okay. Send me the brochure.",
        "Wakad.",
        "2 BHK.",
    ],
    "why_hindi": [
        "Haan ji, bataiye.",
        "Haan, mujhe flat chahiye Pune mein.",
        "Why are you talking in Hindi?",
        "Kharadi.",
    ],
    "asks_english": [
        "Haan ji boliye, mujhe flat chahiye.",
        "Please speak in English.",
        "Hinjewadi.",
        "1 BHK.",
    ],
    "iphone_screener": [
        "Hi, if you record your name and reason for calling, I'll see if this person is available.",
        "Please stay on the line.",
        "Hello?",
        "Yes, speaking.",
        "Yes, go ahead. Baner, 2 BHK, ready to move, around 85 lakh, self use.",
        "Tomorrow 6 pm.",
        "Thanks.",
    ],
    "truecaller_screener_hi": [
        "Namaste, main Rahul ka assistant hoon Truecaller se. "
        "Kya main jaan sakta hoon kaun bol raha hai aur kyun call kiya?",
        "Please hold, main check kar raha hoon.",
        "Haan boliye.",
        "Haan ji, baat ho sakti hai. Pune mein Baner, 3 BHK chahiye.",
        "Kal shaam 7 baje.",
    ],
    "google_screener_busy": [
        "Hi, the person you're calling is using a screening service from Google "
        "and will get a transcript of this call. Go ahead and say your name "
        "and why you're calling.",
        "They're busy right now, would you like to leave a message?",
    ],
}


class RecordingGateway(HttpGateway):
    """The real gateway; remembers what the model asked tools to save (test calls save nothing)."""

    def __init__(self, *a: object, **kw: object) -> None:
        super().__init__(*a, **kw)  # type: ignore[arg-type]
        self.saved: list[dict[str, object]] = []

    async def tool(self, name, tool_input, locale):  # type: ignore[no-untyped-def]
        if name == "update_requirements":
            self.saved.append(tool_input)
        return await super().tool(name, tool_input, locale)


DB = "postgresql://badal11@localhost:5432/eigenestate_dev"
ORG = "0a6b1c3e-0000-4000-8000-00000000a001"
USER = "0a6b1c3e-0000-4000-8000-0000000a0001"


def psql(sql: str) -> str:
    return subprocess.run(
        ["psql", DB, "-At", "-c", sql], check=True, capture_output=True, text=True
    ).stdout.strip()


def new_test_call(contact_id: str, direction: str = "BROWSER") -> str:
    call_id = str(uuid.uuid4())
    psql(
        "INSERT INTO calls (id, organization_id, direction, mode, status, contact_id, "
        "requested_by_user_id, test_mode, room_name, updated_at) VALUES "
        f"('{call_id}', '{ORG}', '{direction}', 'BROWSER_TEXT', 'RINGING', '{contact_id}', "
        f"'{USER}', true, 'sim-{call_id[:8]}', now())"
    )
    return call_id


DEVANAGARI = re.compile(r"[ऀ-ॿ]")
LATIN_HINDI = re.compile(r"\b(haan|ji|chahiye|mein|kal|theek|boliye|hai|ke liye)\b", re.I)


def checks(name: str, lines: list[tuple[str, str]], saved: str) -> list[str]:
    issues: list[str] = []
    agent = [t for who, t in lines if who == "AI"]
    joined = " ".join(agent).lower()
    if re.search(r"connect(ing)? you|transfer", joined):
        issues.append("said it is connecting/transferring (nobody can take calls)")
    if re.search(r"i('| a)m sending|i will send|i'll send|भेज रहा|भेज रही", joined):
        issues.append("said it sends something itself")
    if name == "busy" and re.search(r"\b(at|around) \d", " ".join(agent[:3]).lower()):
        issues.append("suggested a time to a busy caller")
    if "chennai" in joined:
        issues.append("guessed a city")
    if re.search(r"language|भाषा", joined):
        issues.append("talked about languages")
    # A question asked again right after "I didn't catch that" is the right thing to do.
    # For screener scenarios, the initial opening was heard only by the screener, not the person.
    screener_scenarios = ("iphone_screener", "truecaller_screener_hi", "google_screener_busy")
    q_agent = agent[1:] if name in screener_scenarios else agent
    qs = [
        a.strip().lower()
        for i, a in enumerate(q_agent)
        if a.strip().endswith("?") and not (i and "catch" in q_agent[i - 1].lower())
    ]
    if len(qs) != len(set(qs)):
        issues.append("asked the same question twice")
    english = (
        "english",
        "busy",
        "not_interested",
        "never_enquired",
        "wants_person",
        "robot_brochure",
        "misheard",
    )
    if name == "never_enquired":
        denial = next(i for i, (_, t) in enumerate(lines) if "haven't inquired" in t)
        after = " ".join(t for who, t in lines[denial:] if who == "AI").lower()
        if re.search(
            r"bhk|still help|whatsapp|when are you free|options|which (city|area)"
            r"|what kind of property",
            after,
        ):
            issues.append("kept pitching after 'I haven't inquired'")
        if "sorry" not in after and "apolog" not in after:
            issues.append("did not say sorry after 'I haven't inquired'")
    if name in english and any(DEVANAGARI.search(a) for a in agent):
        issues.append("answered an English caller in Hindi")
    if name in ("asks_english", "why_hindi"):
        after = agent[-3:]
        if any(DEVANAGARI.search(a) for a in after):
            issues.append("kept Hindi after 'speak in English'")
    if name in ("english", "hinglish") and "baner" not in saved.lower():
        issues.append(f"requirement not saved (saved: {saved or 'nothing'})")
    if name in ("iphone_screener", "truecaller_screener_hi", "google_screener_busy"):
        intros = [a for a in agent if "ai assistant" in a.lower()]
        if len(intros) != 1:
            issues.append(f"expected 1 AI assistant screener intro, got {len(intros)}")
        # Nothing personal or requirement question before a person speaks.
        before_person = []
        for who, text in lines:
            if who == "CALLER" and text in ("Hello?", "Haan boliye."):
                break
            if who == "AI":
                before_person.append(text)
        before_joined = " ".join(before_person[1:]).lower()  # exclude initial call opening
        if re.search(r"good time|bhk|budget|which area|किस तरफ़", before_joined):
            issues.append("asked requirement/time question to the screener")
        if name == "google_screener_busy" and len(agent) > 2:
            issues.append("spoke after screener said busy/unavailable")
    return issues


async def run(name: str, script: list[str], contact_id: str) -> list[str]:
    settings = load_settings()
    gw = RecordingGateway(settings.api_url, settings.service_token)
    direction = (
        "OUTBOUND"
        if name in ("iphone_screener", "truecaller_screener_hi", "google_screener_busy")
        else "BROWSER"
    )
    call_id = new_test_call(contact_id, direction=direction)
    start = await gw.start(call_id)
    model = build_model(start, gw, settings)
    if hasattr(model, "warm"):
        await model.warm()
    brain = CallBrain(start, gw, model, model_timeout_s=settings.model_timeout_s)
    lines: list[tuple[str, str]] = []
    opening = await brain.opening()
    lines.append(("AI", opening.text))
    print(f"\n=== {name} ({start.promptVersion}, {start.model.name}) call {call_id[:8]}")
    print(f"  AI: {opening.text}")
    firsts: list[int] = []
    for said in script:
        print(f"  CALLER: {said}")
        lines.append(("CALLER", said))
        t0 = time.monotonic()
        first: int | None = None
        async for say in brain.turn(said, stt_final_ms=150, turn_started=t0):
            if first is None:
                first = int((time.monotonic() - t0) * 1000)
                await brain.first_audio()
            lines.append(("AI", say.text))
            print(f"  AI [{say.kind}{'' if first is None else f' {first} ms'}]: {say.text}")
        await brain.end_turn()
        if first is not None:
            firsts.append(first)
        if brain.take_pending():
            break
    await gw.end("COMPLETED", "SIMULATION")
    saved = json.dumps(gw.saved, ensure_ascii=False)
    issues = checks(name, lines, saved)
    firsts.sort()
    speed = (
        f"first words median {firsts[len(firsts) // 2]} ms, max {firsts[-1]} ms" if firsts else ""
    )
    print(f"  -> {speed}; {'OK' if not issues else 'ISSUES: ' + '; '.join(issues)}")
    return issues


def replay_cases() -> dict[str, list[str]]:
    """Real calls with problems, from `python -m sim.call_lessons` (git-ignored)."""
    out: dict[str, list[str]] = {}
    for f in sorted((Path(__file__).parent / "from_calls").glob("*.json")):
        case = json.loads(f.read_text())
        if case.get("caller"):
            out[f"call-{f.stem}"] = case["caller"][:12]
    return out


async def main() -> None:
    only = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--from-calls" in sys.argv:
        SCENARIOS.clear()
        SCENARIOS.update(replay_cases())
    contact = os.environ.get("SIM_CONTACT_ID", "5dd8d8b8-d920-4039-9372-da0fb4fa4d79")
    failed = 0
    for name, script in SCENARIOS.items():
        if only and name not in only:
            continue
        failed += bool(await run(name, script, contact))
    print(f"\n{failed} scenario(s) with issues")
    print(json.dumps({"failed": failed}))


if __name__ == "__main__":
    asyncio.run(main())
