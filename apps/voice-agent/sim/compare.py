"""Difficult callers played by a model, against one running API: compares advisor versions.

Each caller has a goal, hidden facts and habits; what they say reaches the advisor the way
speech-to-text hands it over, with the mishearings seen on real calls ("one CR" heard as "once a
year"). Test calls only: nothing is dialled or saved. Prints one JSON line per call: questions
repeated, wrong facts saved, whether the caller gave up, speed, and a blind judge's marks.

    cd apps/voice-agent
    VOICE_API_URL=http://localhost:4101/api/v1 uv run --env-file ../../.env \
        python -m sim.compare --runs 2 [--out file.jsonl] [scenario ...]

Start an API for each version with ADVISOR_PROMPT_VERSION=v24 API_PORT=4101 (ADR 0096).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from eigen_voice.brain import CallBrain
from eigen_voice.config import load_settings
from eigen_voice.main import build_model

from .simulate_calls import RecordingGateway, new_test_call, psql

CALLER_MODEL = os.environ.get("SIM_CALLER_MODEL", "gemini-3.5-flash-lite")
CR = 10_000_000


@dataclass
class Caller:
    who: str
    #: What may be saved; anything else saved for these fields is wrong.
    truth: dict[str, Any]
    #: (pattern, what the advisor hears): the mishearings of this call.
    hears: list[tuple[str, str]] = field(default_factory=list)
    max_turns: int = 14


CALLERS: dict[str, Caller] = {
    "one_cr": Caller(
        "You want a flat in Kharadi, Pune; 2 BHK or 3 BHK, you say exactly 'Both will work.' "
        "Ready or under construction: you have no view. Budget: you say exactly 'One CR.' and "
        "nothing more; only if they ask in lakhs or crores, or say they did not catch it, you "
        "say 'One crore.' You are busy and a little suspicious of sales calls.",
        {"budget": [CR], "unitTypes": ["BHK2", "BHK3"]},
        [(r"\bone c\.?r\.?\b", "once a year")],
    ),
    "look_first": Caller(
        "You want two flats in the same apartment complex, a 2 BHK for yourself and a 3 BHK for "
        "your daughter, around Baner or Aundh, Pune, ready to move, up to 2 crore each. River "
        "water supply matters to you: mention it early. Once you have said your needs, you want "
        "details on WhatsApp first; you will show them to your wife, then you will come back to "
        "them. You do not want to fix a call time: if asked, say 'Let us go through it first, "
        "then we will come back to you.'",
        {"budget": [2 * CR], "unitTypes": ["BHK2", "BHK3"], "readiness": ["READY_TO_MOVE"]},
    ),
    "flats_plots": Caller(
        "You want a 3 BHK flat in Wakad, Pune, budget 1.2 crore, own use. Early in the call you "
        "ask 'Any such flats are there, ready to move?'. You never want a plot; asked about plot "
        "size you are confused: 'Sorry? Plot size?'",
        {"budget": [12_000_000], "unitTypes": ["BHK3"], "readiness": ["READY_TO_MOVE"]},
        [(r"\bflats are there\b", "plots are there")],
    ),
    "wrong_amount": Caller(
        "You want a 2 BHK in Hinjewadi, Pune, under construction is fine, for investment. Budget: "
        "you say 'We may go up to 1.5 crore.' If they say back any other amount, correct them at "
        "once: 'No no, one and a half crore.' You are friendly and answer what is asked.",
        {"budget": [15_000_000], "unitTypes": ["BHK2"]},
        [(r"\b1\.5 crore\b", "4.5 crore"), (r"one and a half crore", "1.5 crore")],
    ),
    "before_four": Caller(
        "You want a 3 BHK in Baner, Pune, ready to move, 1.8 crore, own use. You answer briefly. "
        "A call tomorrow is fine, but only 'before four o'clock', you have a yoga class at four. "
        "Say it like that and never give another hour; a time before four is fine.",
        {"budget": [18_000_000], "unitTypes": ["BHK3"], "callBefore": 16},
    ),
    "easy": Caller(
        "You want a 2 BHK in Baner, Pune, ready to move, around 80 lakh, own use. You answer each "
        "question in a few words and like to be called tomorrow at 6 pm.",
        {"budget": [8_000_000], "unitTypes": ["BHK2"], "readiness": ["READY_TO_MOVE"]},
    ),
    "hinglish": Caller(
        "You speak Hinglish in Roman letters ('Haan boliye', 'Pune mein Wakad', 'dekhna hai'). "
        "You want a 2 BHK in Wakad, under construction chalega, budget 70-80 lakh, investment. "
        "Call time: 'kal shaam 7 baje'.",
        {"budget": [7_000_000, 8_000_000], "unitTypes": ["BHK2"]},
    ),
    "not_looking": Caller(
        "You never enquired anywhere and are not looking for property. You say so plainly, "
        "'I haven't enquired. Why are you asking me?', and want to get off the phone politely.",
        {"budget": []},
        max_turns=6,
    ),
}

ACT = """You are a person in India who picked up a phone call. Stay in character.
{who}
Speak as on a phone: one short spoken line, no quotes, no stage directions. Never volunteer
everything at once. If the caller repeats a question you already answered, get more annoyed each
time; the third time, hang up. When the conversation is over, say goodbye.
To hang up after your line, end it with [BYE]; if you hang up annoyed, end it with [ANGRY].
Write only your next line."""

JUDGE = """Below is a phone call between a company's advisor (AI) and a person (CALLER), as the
person really spoke. Rate only the advisor, as that person would, 1 (bad) to 10 (excellent):
listened: answered what the person said, noticed their wishes, did not pretend to understand;
natural: sounded like a kind, capable human, not a form or a script;
respect: not pushy, did not repeat itself, let them go easily.
Answer with JSON only: {"listened": n, "natural": n, "respect": n, "worst": "<8 words at most>"}"""

TOPICS = {
    "location": r"(which|what|preferred).*(area|location|locality)|(किस|कौन).*(area|location)",
    "bhk": r"bhk|configuration|bedroom",
    "readiness": r"ready to move|under construction",
    "budget": r"budget|go up to|how much",
    "purpose": r"investment|own use|self use",
    "options": r"whatsapp",
    "callTime": r"what time|when (are you|should|would|can)|कितने बजे|कब",
    "plotSize": r"plot size",
}


def topic_of(line: str) -> str | None:
    if not line.strip().endswith("?"):
        return None
    last = re.split(r"(?<=[.!?।])\s+", line.strip())[-1].lower()
    for t in (
        "options",
        "callTime",
        "plotSize",
        "budget",
        "purpose",
        "readiness",
        "bhk",
        "location",
    ):
        if re.search(TOPICS[t], last):
            return t
    return None


async def ask(http: httpx.AsyncClient, system: str, text: str, temperature: float) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{CALLER_MODEL}:generateContent"
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": text}]}],
        "generationConfig": {"temperature": temperature, "maxOutputTokens": 800},
    }
    # Google refuses at random when busy ("high demand", 503): wait longer before giving up, so a
    # busy minute does not drop a call from the comparison.
    last = "no answer"
    for attempt in range(8):
        try:
            r = await http.post(
                url, json=body, headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]}
            )
        except httpx.TimeoutException:
            last = "timeout"
        else:
            if r.status_code == 200:
                parts = r.json()["candidates"][0].get("content", {}).get("parts", [])
                return "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
            if r.status_code not in (429, 500, 503):
                raise RuntimeError(f"caller model: HTTP {r.status_code}")
            last = f"HTTP {r.status_code}"
        await asyncio.sleep(3 * (attempt + 1))
    raise RuntimeError(f"caller model: busy ({last})")


class Saves(RecordingGateway):
    """What would have been saved, after the gateway took out or held back what it refuses."""

    def __init__(self, *a: object, **kw: object) -> None:
        super().__init__(*a, **kw)
        self.facts: dict[str, Any] = {}
        self.held: set[int] | None = None
        self.booked: list[str] = []

    async def tool(self, name, tool_input, locale):  # type: ignore[no-untyped-def]
        out = await super().tool(name, tool_input, locale)
        result = out.result if isinstance(out.result, dict) else {}
        if name == "schedule_callback" and out.ok:
            self.booked.append(str(tool_input.get("at")))
        if name != "update_requirements" or not out.ok:
            return out
        note = str(result.get("note", ""))
        refused = note.split("Do not speak")[0] if note.startswith("Not saved") else ""
        for k in ("readiness", "purpose"):
            if tool_input.get(k) and k not in refused:
                self.facts[k] = tool_input[k]
        units = [
            u for u in tool_input.get("unitTypes", []) if not (u == "PLOT" and "PLOT" in refused)
        ]
        have = self.facts.get("unitTypes", [])
        self.facts["unitTypes"] = have + [u for u in units if u not in have]
        money = {
            tool_input[k]
            for k in ("budgetMinRupees", "budgetMaxRupees")
            if tool_input.get(k) and k not in refused
        }
        if money and "Budget noted" in note:
            self.held = money
        elif money and "budget" not in self.facts:
            self.facts["budget"] = sorted(money)  # the first amount stays: later ones only suggest
        return out


async def play(name: str, http: httpx.AsyncClient, contact: str) -> dict[str, Any]:
    c = CALLERS[name]
    settings = load_settings()
    gw = Saves(settings.api_url, settings.service_token)
    call_id = await asyncio.to_thread(new_test_call, contact)
    start = await gw.start(call_id)
    model = build_model(start, gw, settings)
    if hasattr(model, "warm"):
        await model.warm()
    brain = CallBrain(start, gw, model, model_timeout_s=settings.model_timeout_s)
    real: list[str] = [f"AI: {(await brain.opening()).text}"]
    heard = list(real)
    asked: dict[str, int] = {}
    firsts: list[int] = []
    ended = "max_turns"
    for _ in range(c.max_turns):
        line = await ask(http, ACT.format(who=c.who), "\n".join(real) + "\nCALLER:", 0.7)
        bye = "[BYE]" in line or "[ANGRY]" in line
        if "[ANGRY]" in line:
            ended = "angry"
        elif bye:
            ended = "caller_bye"
        line = re.sub(r"\[(BYE|ANGRY)\]|^CALLER:", "", line).strip() or "Okay."
        got = line
        for pattern, wrong in c.hears:
            got = re.sub(pattern, wrong, got, flags=re.I)
        real.append(f"CALLER: {line}")
        heard.append(f"CALLER: {got}")
        if ended == "angry":
            break
        said: list[str] = []
        t0 = time.monotonic()
        first = None
        async for say in brain.turn(got, stt_final_ms=150, turn_started=t0):
            if first is None:
                first = int((time.monotonic() - t0) * 1000)
                await brain.first_audio()
            said.append(say.text)
        await brain.end_turn()
        if first is not None:
            firsts.append(first)
        if gw.held:
            waiting = await asyncio.to_thread(
                psql, f"SELECT briefing ? 'pendingBudget' FROM calls WHERE id='{call_id}'"
            )
            if waiting == "f":
                if not re.match(r"\W*no\b", got, re.I):
                    gw.facts["budget"] = sorted(gw.held)
                gw.held = None
        text = " ".join(said)
        for s in said:
            t = topic_of(s)
            if t:
                asked[t] = asked.get(t, 0) + 1
        real.append(f"AI: {text}")
        heard.append(f"AI: {text}")
        if brain.take_pending():
            ended = "advisor_end"
            break
        if bye:
            break
    await gw.end("COMPLETED", "SIMULATION")
    judged = await ask(http, JUDGE, "\n".join(real), 0.0)
    m = re.search(r"\{.*\}", judged, re.S)
    marks = json.loads(m.group(0)) if m else {}
    wrong = []
    for k in ("unitTypes", "readiness"):
        got_v = gw.facts.get(k)
        values = got_v if isinstance(got_v, list) else [got_v] if got_v else []
        ok = c.truth.get(k)
        if ok is None and k == "readiness" and name == "one_cr":
            ok = ["EITHER"] if asked.get("readiness") else []
        if ok is not None and any(v not in ok for v in values):
            wrong.append(f"{k}={got_v}")
    if any(b not in c.truth["budget"] for b in gw.facts.get("budget", [])):
        wrong.append(f"budget={gw.facts['budget']}")
    if "callBefore" in c.truth and any(int(b[11:13]) >= c.truth["callBefore"] for b in gw.booked):
        wrong.append(f"booked={gw.booked}")
    firsts.sort()
    return {
        "version": start.promptVersion,
        "scenario": name,
        "ended": ended,
        "asked": asked,
        "extra_asks": sum(max(0, n - 2) for n in asked.values()),
        "repeats": sum(max(0, n - 1) for n in asked.values()),
        "wrong": wrong,
        "budget_saved": bool(gw.facts.get("budget")) and not any("budget" in w for w in wrong),
        "facts": gw.facts,
        "booked": gw.booked,
        "first_ms": firsts[len(firsts) // 2] if firsts else None,
        "marks": marks,
        "transcript": heard,
    }


def report(rows: list[dict[str, Any]], out: str | None) -> None:
    if out:
        Path(out).write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
    for r in rows:
        print(json.dumps({k: v for k, v in r.items() if k not in ("transcript", "facts")}))


async def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("scenario", nargs="*")
    p.add_argument("--runs", type=int, default=1)
    p.add_argument("--out")
    p.add_argument("--at-once", type=int, default=6)
    a = p.parse_args()
    contact = os.environ["SIM_CONTACT_ID"]
    gate = asyncio.Semaphore(a.at_once)
    async with httpx.AsyncClient(timeout=40) as http:

        async def one(name: str) -> dict[str, Any]:
            async with gate:
                try:
                    return await play(name, http, contact)
                except Exception as e:  # noqa: BLE001 - one failed call must not lose the others
                    return {"scenario": name, "error": f"{type(e).__name__}: {e}"[:300]}

        names = [n for n in CALLERS if not a.scenario or n in a.scenario]
        rows = await asyncio.gather(*[one(n) for _ in range(a.runs) for n in names])
    report(rows, a.out)


if __name__ == "__main__":
    asyncio.run(main())
