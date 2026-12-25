"""An in-memory voice gateway with the API's shape, and a scripted FAKE model behind it.

It imitates what the real gateway answers (the real one is covered by the TypeScript
integration tests): caller line actions, tools with speakable values, the grounding check and
the transcript. Phrases and fillers are the real files from prompts/advisor/v1/voice.
"""

from __future__ import annotations

import asyncio
import copy
import json
import re
from pathlib import Path
from typing import Any, Literal

from eigen_voice.gateway import (
    CallerResult,
    CheckMiss,
    CheckResult,
    HandoverInfo,
    Metrics,
    StartInfo,
    ToolResult,
    TransferPlan,
    TransferTarget,
    Usage,
)

VOICE = Path(__file__).resolve().parents[3] / "prompts" / "advisor" / "v1" / "voice"
CALL_ID = "8f6b0c52-3c39-4d0e-9a51-1d2f9a7b6c10"

TOOLS = [
    {"name": n, "description": n, "inputSchema": {"type": "object", "properties": {}}}
    for n in (
        "search_properties",
        "get_price_quote",
        "get_visit_slots",
        "schedule_site_visit",
        "handoff_to_human",
        "record_consent",
    )
]


def load_phrases() -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for f in sorted((VOICE / "phrases").glob("*.json")):
        data = json.loads(f.read_text("utf-8"))
        out[f.stem] = {
            k: v.replace("{{name}}", "Asha").replace("{{company}}", "Asha Realty")
            for k, v in data.items()
            if k != "review"
        }
    return out


def load_fillers() -> dict[str, list[str]]:
    return {
        f.stem: json.loads(f.read_text("utf-8"))["fillers"]
        for f in sorted((VOICE / "fillers").glob("*.json"))
    }


def start_info(**over: Any) -> StartInfo:
    phrases = load_phrases()
    data: dict[str, Any] = {
        "callId": CALL_ID,
        "callToken": "call-token-for-this-call",
        "enabled": True,
        "testMode": True,
        "mode": "BROWSER_TEXT",
        "direction": "BROWSER",
        "locale": "en",
        "promptVersion": "advisor/v1",
        "system": "You are the voice advisor.",
        "correction": "Your last reply had facts not found in tool results: {{misses}}.",
        "opening": phrases["en"]["opening"],
        "tools": TOOLS,
        "model": {"provider": "fake", "name": "fake-advisor", "maxTokens": 1024},
        "speech": {"provider": "fake", "voices": {"en": "priya", "hi": "priya"}},
        "phrases": phrases,
        "fillers": load_fillers(),
        "pronunciations": [{"term": "Godrej Woods", "say": "go-rej woods"}],
        "limits": {"maxCallMinutes": 15, "silencePromptSeconds": 6, "silenceMaxPrompts": 2},
        "recording": True,
        "callerVerified": False,
    }
    data.update(over)
    return StartInfo.model_validate(data)


PRICE = {
    "project": "Sky Villa",
    "price": {
        "amountMinor": "1250000000",
        "currency": "INR",
        "formatted": "₹1,25,00,000",
        "speakable": {
            "en": "one crore twenty-five lakh rupees",
            "hi": "एक करोड़ पच्चीस लाख रुपये",
        },
    },
    "note": "indicative, subject to the final cost sheet",
}
VISIT = {
    "visitId": "v-1",
    "date": "2026-12-12",
    "dateSpeakable": {"en": "Saturday the 12th of December", "hi": "शनिवार, 12 दिसंबर"},
    "time": "11:00",
    "timeSpeakable": {"en": "11 in the morning", "hi": "सुबह 11 बजे"},
}

VOICEMAIL = re.compile(r"leave (a |your )?message|after the (tone|beep)|बीप के बाद", re.I)
DONT_CALL = re.compile(r"don'?t call|do not call|call mat|फोन मत|कॉल मत|मत करो", re.I)
HUMAN = re.compile(r"\bperson\b|\bhuman\b|team member|insaan|इंसान|किसी से बात", re.I)
NO_RECORD = re.compile(r"don'?t record|do not record|रिकॉर्ड मत", re.I)
AADHAAR = re.compile(r"\d[\d ]{10,}\d")


class FakeGateway:
    def __init__(
        self,
        *,
        tool_delay_s: float = 0.0,
        transfer_target: bool = True,
        outside_hours: bool = False,
        model_script: list[dict[str, Any]] | None = None,
        model_delays_s: list[float] | None = None,
        model_errors: int = 0,
        lead_follow_up: str | None = None,
        honest: bool = False,
    ) -> None:
        self.calls: list[tuple[str, Any]] = []
        self.lines: list[dict[str, Any]] = []
        self.events: list[str] = []
        self.tool_calls: list[tuple[str, dict[str, Any], str]] = []
        self.tool_outputs: list[Any] = []
        self.caller_lines: list[str] = []
        self.unheard: list[str | None] = []
        self.drafts: list[str] = []
        self.consent_withdrawn = False
        self.callbacks: list[tuple[str | None, str]] = []
        self.transfer_results: list[bool] = []
        self.transfer_failures: list[str] = []
        #: v26+ honest handovers (ADR 0098): named transfer lines come from the gateway.
        self.honest = honest
        self.ended: tuple[str, str | None] | None = None
        self.recordings: list[bytes] = []
        self.hearings: list[tuple[int, int, int]] = []
        self.locale = "en"
        self.tool_delay_s = tool_delay_s
        self.transfer_target = transfer_target
        self.outside_hours = outside_hours
        self.model_script = list(model_script or [])
        self.model_delays_s = list(model_delays_s or [])
        self.model_errors = model_errors
        self.model_requests: list[dict[str, Any]] = []
        self.lead_follow_up = lead_follow_up

    # --- protocol -----------------------------------------------------------------------

    async def inbound(
        self, room: str, dialled: str, caller: str | None, provider_call_id: str | None
    ) -> StartInfo:
        self.calls.append(("inbound", dialled))
        return start_info(mode="PHONE", direction="INBOUND", testMode=False)

    async def start(self, call_id: str) -> StartInfo:
        self.calls.append(("start", call_id))
        return start_info()

    async def caller(
        self,
        text: str,
        stt_final_ms: int | None,
        locale: str | None,
        unheard: str | None = None,
        *,
        draft: bool = False,
    ) -> CallerResult:
        if draft:
            # Like the API: the same answer, nothing kept (the transaction is rolled back).
            self.drafts.append(text)
            kept = (self.locale, list(self.caller_lines), self.consent_withdrawn, list(self.calls))
            kept_unheard = list(self.unheard)
            try:
                return await self.caller(text, stt_final_ms, locale, unheard)
            finally:
                self.locale, self.caller_lines, self.consent_withdrawn, self.calls = kept
                self.unheard = kept_unheard
        self.calls.append(("caller", text))
        self.unheard.append(unheard)
        if re.search(r"[ऀ-ॿ]", text):
            self.locale = "hi"
        elif re.search(r"[A-Za-z]{3,}", text) and not re.search(r"\b(hai|kya|mujhe)\b", text):
            self.locale = "en"
        stored = AADHAAR.sub("[AADHAAR]", text)
        self.caller_lines.append(stored)
        say_first: list[str] = []
        stop = False
        action: Literal["RESPOND", "SAY", "HANDOVER", "END_DONT_CALL", "END_VOICEMAIL"] = "RESPOND"
        reason = None
        phrases = load_phrases()
        if len(self.caller_lines) == 1 and VOICEMAIL.search(text):
            action, reason = "END_VOICEMAIL", "VOICEMAIL"
        elif DONT_CALL.search(text):
            action, reason = "END_DONT_CALL", "DONT_CALL"
            self.consent_withdrawn = True
        else:
            if NO_RECORD.search(text):
                stop = True
                say_first.append(phrases[self.locale]["recordingStopped"])
            if stored != text:
                say_first.append(phrases[self.locale]["sensitiveStop"])
            if HUMAN.search(text):
                action, reason = "HANDOVER", "CUSTOMER_ASKED"
            elif self.lead_follow_up and len(self.caller_lines) == 1:
                # The API's lead-call second beat: a fixed line, no model.
                action = "SAY"
                say_first.append(self.lead_follow_up)
        return CallerResult(
            seq=len(self.caller_lines),
            locale=self.locale,
            action=action,
            reason=reason,
            sayFirst=say_first,
            stopRecording=stop,
            modelMessage=f"<context>locale={self.locale}</context>\n{stored}",
        )

    async def tool(self, name: str, tool_input: dict[str, Any], locale: str) -> ToolResult:
        self.tool_calls.append((name, tool_input, locale))
        if self.tool_delay_s:
            await asyncio.sleep(self.tool_delay_s)
        if name == "get_price_quote":
            out: Any = PRICE
        elif name in ("schedule_site_visit", "get_visit_slots"):
            out = VISIT
        elif name == "handoff_to_human":
            self.tool_outputs.append({"ok": True})
            return ToolResult(
                ok=True, result={"ok": True}, handover=HandoverInfo(reason="CUSTOMER_ASKED"), ms=5
            )
        else:
            out = {"results": []}
        self.tool_outputs.append(out)
        return ToolResult(ok=True, result=out, ms=int(self.tool_delay_s * 1000))

    async def check(self, text: str, retried: bool = False) -> CheckResult:
        known = json.dumps(self.tool_outputs, ensure_ascii=False).lower() + " ".join(
            self.caller_lines
        )
        low = text.lower()
        misses: list[CheckMiss] = []
        for d in re.findall(r"\d[\d,.]*", text):
            if d.rstrip(".,") not in known:
                misses.append(CheckMiss(kind="NUMBER", text=d))
        if re.search(r"crore|lakh|करोड़|लाख", low):
            spoken = [
                v.lower()
                for v in _strings(self.tool_outputs)
                if re.search(r"crore|lakh|करोड़|लाख", v)
            ]
            if not any(v in low for v in spoken):
                misses.append(CheckMiss(kind="AMOUNT", text=re.sub(r"\s+", " ", low)[:80]))
        # The API decides (closingOf in @eigen/agent); enough of it for the agent's tests.
        closing = None
        if (
            not misses
            and re.search(r"\b(good ?bye|have a good day)\b", low)
            and not low.rstrip().endswith("?")
        ):
            last = (self.caller_lines[-1] if self.caller_lines else "").lower()
            closing = "NOW" if re.search(r"\b(bye|thanks|thank you|hang up|no)\b", last) else "WAIT"
        return CheckResult(ok=not misses, checked=1, misses=misses, closing=closing, ms=3.0)

    async def agent_line(
        self,
        text: str,
        *,
        locale: str | None,
        grounding: str = "NOT_NEEDED",
        misses: list[str] | None = None,
        metrics: Metrics | None = None,
        usage: Usage | None = None,
        speaker: str = "AGENT",
        interrupted: bool = False,
    ) -> None:
        self.lines.append(
            {
                "text": text,
                "locale": locale,
                "grounding": grounding,
                "misses": misses or [],
                "metrics": metrics,
                "usage": usage,
                "speaker": speaker,
            }
        )

    async def transfer(self, reason: str, needs: str | None, locale: str) -> TransferPlan:
        self.calls.append(("transfer", reason))
        target = (
            TransferTarget(name="Ravi", phone="+919999900001")
            if self.transfer_target and not self.outside_hours
            else None
        )
        return TransferPlan(
            target=target,
            outsideHours=self.outside_hours,
            whisper="Caller wants a 2BHK. Asked for a person.",
            callingNumber="+911600000001",
            say="Sure, I'm connecting you to Ravi from our team now." if self.honest else None,
        )

    async def transfer_result(
        self, answered: bool, failure: str = "NO_ANSWER", locale: str = "en"
    ) -> str | None:
        self.transfer_results.append(answered)
        self.transfer_failures.append(failure)
        if answered or not self.honest:
            return None
        return "Sorry, I couldn't get through to Ravi just now. Shall I ask them to call you back?"

    async def callback(self, preferred_time: str | None, reason: str) -> bool:
        self.callbacks.append((preferred_time, reason))
        # The API decides (declinesCallback); enough of it for the agent's tests.
        return not (preferred_time or "").lower().startswith("no, i don")

    async def event(self, kind: str) -> None:
        self.events.append(kind)

    async def hearing(self, seq: int, words: int, edits: int) -> None:
        self.hearings.append((seq, words, edits))

    async def recording(self, wav: bytes) -> None:
        self.recordings.append(wav)

    async def end(
        self,
        status: str = "COMPLETED",
        reason: str | None = None,
        stt_seconds: float = 0.0,
        tts_characters: int = 0,
        speech_provider: str = "fake",
    ) -> None:
        self.ended = (status, reason)

    async def fake_model(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> dict[str, Any]:
        self.model_requests.append({"system": system, "messages": copy.deepcopy(messages)})
        if self.model_delays_s:
            await asyncio.sleep(self.model_delays_s.pop(0))
        if self.model_errors:
            self.model_errors -= 1
            raise RuntimeError("model error 404: no longer available")
        if self.model_script:
            return {"content": self.model_script.pop(0)["content"], "model": "fake-advisor"}
        return {"content": scripted_reply(messages), "model": "fake-advisor"}


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


def scripted_reply(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A tiny deterministic advisor, enough to drive the voice flows."""
    last = messages[-1]
    blocks = last.get("content", [])
    results = [b for b in blocks if b.get("type") == "tool_result"]
    hindi = any("locale=hi" in str(b.get("text", "")) for m in messages for b in m["content"])
    lang = "hi" if hindi else "en"
    if results and not any(b.get("type") == "text" for b in blocks):
        data = json.loads(results[-1]["content"])
        if "price" in data:
            say = data["price"]["speakable"][lang]
            text = (
                f"Sky Villa ki indicative keemat {say} hai."
                if lang == "hi"
                else f"The indicative price of Sky Villa is {say}. Shall I book a site visit?"
            )
            return [{"type": "text", "text": text}]
        if "visitId" in data:
            return [
                {
                    "type": "text",
                    "text": (
                        f"So that's a site visit on {data['dateSpeakable'][lang]} at "
                        f"{data['timeSpeakable'][lang]}, correct?"
                    ),
                }
            ]
        return [{"type": "text", "text": "I could not find a match. Could you tell me more?"}]
    text = " ".join(str(b.get("text", "")) for b in blocks if b.get("type") == "text").lower()
    if "guess my budget" in text:
        # A good sentence first, then a made-up figure (10 Dec call 26eaac10).
        return [{"type": "text", "text": "Okay, understood. So your budget is 99 lakh rupees."}]
    if "made up" in text or "had facts not found" in text:
        return [{"type": "text", "text": "Sky Villa costs 99 lakh rupees. It is ready to move."}]
    if "price" in text or "keemat" in text or "कीमत" in text:
        return [{"type": "tool_use", "id": "tu-price", "name": "get_price_quote", "input": {}}]
    if "visit" in text or "विज़िट" in text:
        return [
            {
                "type": "text",
                "text": "Let me book that.",
            },
            {"type": "tool_use", "id": "tu-visit", "name": "schedule_site_visit", "input": {}},
        ]
    return [{"type": "text", "text": "Hello! Are you looking for a home to buy or rent?"}]
