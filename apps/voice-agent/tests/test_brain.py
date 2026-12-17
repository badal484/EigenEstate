"""The turn engine with the fake gateway and the fake model: every rule goes through the gateway."""

from __future__ import annotations

from eigen_voice.brain import CallBrain, Say
from eigen_voice.model import GatewayFakeModel

from .fakes import FakeGateway, load_phrases, start_info

PHRASES = load_phrases()


def make(gw: FakeGateway | None = None, **start: object) -> tuple[CallBrain, FakeGateway]:
    gw = gw or FakeGateway()
    brain = CallBrain(
        start_info(**start), gw, GatewayFakeModel(gw), model_timeout_s=0.3, filler_after_s=0.05
    )
    return brain, gw


async def said(brain: CallBrain, text: str) -> list[Say]:
    return [s async for s in brain.turn(text, stt_final_ms=120)]


async def test_the_opening_is_always_the_first_line() -> None:
    brain, gw = make()
    first = await brain.opening()
    assert gw.lines[0]["text"] == first.text
    assert "Asha Realty" in first.text and "recorded" in first.text


async def test_tool_calls_go_through_the_gateway_and_speak_the_speakable_amount() -> None:
    brain, gw = make()
    out = [s for s in await said(brain, "What is the price of Sky Villa?") if s.kind == "speech"]
    assert [t[0] for t in gw.tool_calls] == ["get_price_quote"]
    assert out[0].text.startswith("The indicative price of Sky Villa is one crore twenty-five lakh")
    assert brain.report.grounding == "PASSED"
    # Every spoken sentence was checked and logged with its grounding result (the waiting line
    # is a fixed phrase from the prompt files).
    fillers = set(start_info().fillers["en"])
    assert all(line["grounding"] == "PASSED" for line in gw.lines if line["text"] not in fillers)
    # Model usage is reported for cost.
    assert any(line["usage"] for line in gw.lines)


async def test_grounding_check_blocks_a_made_up_price() -> None:
    brain, gw = make()
    out = await said(brain, "Tell me a made up price")
    assert brain.report.grounding == "FAILED"
    assert "99" not in " ".join(s.text for s in out)
    assert out[-1].text == PHRASES["en"]["fallback"]
    assert gw.lines[-1]["grounding"] == "FAILED"
    assert any("99" in m for m in gw.lines[-1]["misses"])
    # It regenerated once with the correction note before giving up.
    assert len(gw.model_requests) == 2
    correction = gw.model_requests[1]["messages"][-1]["content"][-1]["text"]
    assert "99" in correction


async def test_a_blocked_sentence_after_a_heard_one_is_dropped_without_the_team_offer() -> None:
    brain, gw = make()
    out = await said(brain, "Please guess my budget")
    texts = [s.text for s in out]
    assert "Okay, understood." in texts
    assert "99" not in " ".join(texts)
    assert PHRASES["en"]["fallback"] not in texts
    assert brain.report.grounding == "FAILED"


async def test_a_retry_that_uses_a_tool_passes_on_retry() -> None:
    gw = FakeGateway(
        model_script=[
            {"content": [{"type": "text", "text": "It costs 99 lakh rupees."}]},
            {"content": [{"type": "tool_use", "id": "t1", "name": "get_price_quote", "input": {}}]},
        ]
    )
    brain, _ = make(gw)
    out = await said(brain, "price please")
    assert brain.report.grounding == "PASSED_ON_RETRY"
    assert any("one crore twenty-five lakh" in s.text for s in out)


async def test_language_follows_the_caller_turn_by_turn() -> None:
    brain, gw = make()
    await said(brain, "Hello, I want a flat")
    assert brain.locale == "en"
    out = await said(brain, "Sky Villa की कीमत क्या है?")
    assert brain.locale == "hi"
    # The tool is asked for speakable values in the caller's language.
    assert gw.tool_calls[-1][2] == "hi"
    assert "एक करोड़ पच्चीस लाख रुपये" in out[-1].text
    await said(brain, "Okay, and what about the price in English?")
    assert brain.locale == "en"
    assert gw.tool_calls[-1][2] == "en"
    assert brain.locales_used == ["en", "hi"]


async def test_a_slow_tool_gets_a_filler_in_the_callers_language() -> None:
    gw = FakeGateway(tool_delay_s=0.15)
    brain, _ = make(gw)
    out = await said(brain, "Sky Villa की कीमत?")
    fillers = [s for s in out if s.kind == "filler"]
    assert len(fillers) == 1
    assert fillers[0].text in start_info().fillers["hi"]


async def test_a_lookup_gets_a_waiting_line_before_the_next_model_round() -> None:
    # The tool is quick, but the answer needs another model round: the caller hears
    # "let me check" first instead of silence, and only one waiting line.
    brain, _ = make()
    out = await said(brain, "What is the price?")
    kinds = [s.kind for s in out]
    assert kinds.count("filler") == 1
    assert kinds.index("filler") < kinds.index("speech")


async def test_no_second_acknowledgement_right_after_the_waiting_line() -> None:
    # 17 Dec call: the filler "Got it." and then the model's own "Great, Sir." The bare
    # acknowledgement is dropped; the rest of the reply is said.
    gw = FakeGateway(
        model_script=[
            {
                "content": [
                    {"type": "tool_use", "id": "t1", "name": "search_properties", "input": {}}
                ]
            },
            {"content": [{"type": "text", "text": "Great, Sir. When are you free today?"}]},
        ]
    )
    brain, _ = make(gw)
    out = await said(brain, "Yes, yes")
    assert [s.kind for s in out] == ["filler", "speech"]
    assert out[1].text == "When are you free today?"


async def test_an_acknowledgement_without_a_waiting_line_is_kept() -> None:
    gw = FakeGateway(
        model_script=[{"content": [{"type": "text", "text": "Great, Sir. Which city?"}]}]
    )
    brain, _ = make(gw)
    out = await said(brain, "I want a flat")
    assert [s.text for s in out] == ["Great, Sir.", "Which city?"]


async def test_no_waiting_line_without_a_lookup() -> None:
    brain, _ = make()
    out = await said(brain, "Hello, I want a flat")
    assert not [s for s in out if s.kind == "filler"]


async def test_slow_tools_get_a_filler_at_most_every_other_turn_never_repeated() -> None:
    gw = FakeGateway(tool_delay_s=0.1)
    brain, _ = make(gw)
    per_turn = []
    for _ in range(6):
        per_turn.append([s.text for s in await said(brain, "price?") if s.kind == "filler"])
    # One waiting line per turn at most, and never in two turns in a row.
    assert [len(t) for t in per_turn] == [1, 0, 1, 0, 1, 0]
    got = [t[0] for t in per_turn if t]
    assert all(a != b for a, b in zip(got, got[1:], strict=False))


async def test_dont_call_me_withdraws_consent_and_ends_politely() -> None:
    brain, gw = make()
    out = await said(brain, "Please don't call me again")
    assert gw.consent_withdrawn
    assert out[-1].text == PHRASES["en"]["dontCallConfirm"]
    pending = brain.take_pending()
    assert pending and pending.kind == "end" and pending.reason == "DONT_CALL"
    assert not gw.model_requests


async def test_dont_call_me_in_hindi() -> None:
    brain, gw = make()
    out = await said(brain, "मुझे कॉल मत करो")
    assert gw.consent_withdrawn
    assert out[-1].text == PHRASES["hi"]["dontCallConfirm"]


async def test_asking_for_a_person_hands_over_then_takes_a_callback_time() -> None:
    brain, gw = make()
    out = await said(brain, "I want to talk to a person")
    assert ("transfer", "CUSTOMER_ASKED") in gw.calls
    # A test call never rings a real person: shown, then "nobody answered".
    assert [s.text for s in out] == [PHRASES["en"]["transferring"], PHRASES["en"]["transferFailed"]]
    assert gw.transfer_results == [False]
    out = await said(brain, "Tomorrow after 5 pm")
    assert gw.callbacks == [("Tomorrow after 5 pm", "CUSTOMER_ASKED")]
    assert out[0].text == PHRASES["en"]["callbackNoted"]
    pending = brain.take_pending()
    assert pending and pending.kind == "end"


async def test_nobody_available_means_the_team_calls_back_never_connecting() -> None:
    """Owner, 10 Dec: never say "I'm connecting you" when nobody can take the call."""
    brain, gw = make(FakeGateway(transfer_target=False))
    line = "Sure, I'll have someone from our team call you. What time suits you?"  # v11 phrase
    brain.start.phrases["en"]["teamCallsBack"] = line
    out = await said(brain, "connect me to a human")
    assert [s.text for s in out] == [line]
    assert PHRASES["en"]["transferring"] not in [s.text for s in out]
    assert gw.transfer_results == []
    assert brain.awaiting_callback == "CUSTOMER_ASKED"


async def test_outside_working_hours_no_transfer_attempt() -> None:
    brain, gw = make(FakeGateway(outside_hours=True))
    out = await said(brain, "connect me to a human")
    assert [s.text for s in out] == [PHRASES["en"]["outsideHours"]]
    assert gw.transfer_results == []
    assert brain.awaiting_callback == "CUSTOMER_ASKED"


async def test_pressing_zero_hands_over() -> None:
    brain, gw = make()
    out = [s async for s in brain.keypad_zero()]
    assert gw.events == ["KEYPAD_0"]
    assert ("transfer", "CUSTOMER_ASKED") in gw.calls
    assert out[0].text == PHRASES["en"]["transferring"]


async def test_a_real_phone_call_dials_the_team_member_after_speaking() -> None:
    gw = FakeGateway()
    brain = CallBrain(
        start_info(mode="PHONE", testMode=False, direction="INBOUND"),
        gw,
        GatewayFakeModel(gw),
        can_dial=True,
    )
    out = await said(brain, "talk to a person please")
    assert [s.text for s in out] == [PHRASES["en"]["transferring"]]
    pending = brain.take_pending()
    assert pending and pending.kind == "transfer" and pending.plan and pending.plan.target
    # Nobody answered within 25 seconds: back to the caller.
    back = [s async for s in brain.transfer_finished(False, "CUSTOMER_ASKED")]
    assert back[0].text == PHRASES["en"]["transferFailed"]
    assert gw.transfer_results == [False]
    # The caller hangs up without giving a time: the callback task is still created.
    await brain.finish("COMPLETED")
    assert gw.callbacks == [(None, "CUSTOMER_ASKED")]
    assert gw.ended == ("COMPLETED", None)


async def test_a_tool_asking_for_a_handover_hands_over() -> None:
    gw = FakeGateway(
        model_script=[
            {"content": [{"type": "tool_use", "id": "h", "name": "handoff_to_human", "input": {}}]}
        ]
    )
    brain, _ = make(gw)
    await said(brain, "This is complicated")
    assert ("transfer", "CUSTOMER_ASKED") in gw.calls


async def test_sensitive_number_warning_comes_first_and_only_once() -> None:
    brain, gw = make()
    first = await brain.sensitive_interrupt()  # heard while the caller was still speaking
    assert first and first.text == PHRASES["en"]["sensitiveStop"]
    assert await brain.sensitive_interrupt() is None
    out = await said(brain, "my number is 1234 5678 9012")
    assert PHRASES["en"]["sensitiveStop"] not in [s.text for s in out]
    assert gw.events == ["SENSITIVE_INTERRUPTED"]
    # Never stored in the transcript or sent to the model.
    assert "1234 5678 9012" not in gw.caller_lines[-1]
    assert "1234 5678 9012" not in str(gw.model_requests[-1])


async def test_recording_objection_stops_recording() -> None:
    brain, _ = make()
    out = await said(brain, "Please don't record this call")
    assert not brain.recording_allowed
    assert out[0].text == PHRASES["en"]["recordingStopped"]


async def test_model_timeout_says_a_filler_and_retries_once() -> None:
    brain, gw = make(FakeGateway(model_delays_s=[1.0]))
    out = await said(brain, "Hello there")
    assert gw.events == ["MODEL_TIMEOUT"]
    assert out[0].kind == "filler"
    assert out[1].text == "Hello!"


async def test_model_failing_twice_hands_over() -> None:
    brain, gw = make(FakeGateway(model_delays_s=[1.0, 1.0]))
    await said(brain, "Hello there")
    assert gw.events == ["MODEL_TIMEOUT", "MODEL_FAILED"]
    assert ("transfer", "MODEL_FAILED") in gw.calls


class _BusyOnceModel:
    """Like Gemini on 10 Dec: over its per-minute quota (429) once, then it answers."""

    def __init__(self) -> None:
        self.rounds = 0

    async def stream(self, system: object, messages: object, tools: object, max_tokens: int):  # type: ignore[no-untyped-def]
        import httpx

        from eigen_voice.model import Finished, TextDelta

        self.rounds += 1
        if self.rounds == 1:
            request = httpx.Request("POST", "https://model.example.com")
            raise httpx.HTTPStatusError(
                "answered 429", request=request, response=httpx.Response(429, request=request)
            )
        yield TextDelta("Hello!")
        yield Finished(model="fake", input_tokens=1, output_tokens=1)


async def test_a_busy_model_gets_a_filler_and_one_more_try_not_a_handover() -> None:
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, _BusyOnceModel(), model_timeout_s=0.3, filler_after_s=0.05)
    out = await said(brain, "Hello there")
    assert gw.events == ["MODEL_TIMEOUT"]
    assert not [c for c in gw.calls if c[0] == "transfer"]
    assert out[-1].text == "Hello!"


async def test_model_error_hands_over_instead_of_going_silent() -> None:
    brain, gw = make(FakeGateway(model_errors=1))
    await said(brain, "Hello there")
    assert gw.events == ["MODEL_FAILED"]
    assert ("transfer", "MODEL_FAILED") in gw.calls


async def test_silence_and_length_lines() -> None:
    brain, gw = make()
    assert (await brain.silence_prompt()).text == PHRASES["en"]["silencePrompt"]
    assert (await brain.silence_end()).text == PHRASES["en"]["silenceGoodbye"]
    p = brain.take_pending()
    assert p and p.reason == "SILENCE"
    assert (await brain.length_warning()).text == PHRASES["en"]["maxLengthWarning"]
    await brain.length_end()
    p = brain.take_pending()
    assert p and p.reason == "MAX_LENGTH"
    assert gw.events == ["SILENCE_PROMPT", "SILENCE_END", "MAX_LENGTH_WARNING", "MAX_LENGTH_END"]


async def test_speed_measurements_ride_on_the_first_line_of_the_turn() -> None:
    clock = iter([float(i) for i in range(1000)])
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw), clock=lambda: next(clock) * 0.1)
    turn = brain.turn("Hello, I want a flat", stt_final_ms=150)
    first = await anext(turn)
    assert first.kind == "speech"
    assert not gw.lines  # waits for the first audio
    await brain.first_audio()
    m = gw.lines[0]["metrics"]
    assert m.sttFinalMs == 150
    assert m.totalMs is not None and m.totalMs > 0
    assert m.ttsFirstAudioMs is not None
    assert m.groundingMs is not None
    async for _ in turn:
        pass


async def test_a_waiting_line_first_carries_the_speech_to_text_time() -> None:
    brain, gw = make()
    turn = brain.turn("What is the price?", stt_final_ms=150)
    first = await anext(turn)
    assert first.kind == "filler"
    await brain.first_audio()
    assert gw.lines[0]["metrics"].sttFinalMs == 150
    async for _ in turn:
        pass


async def test_finish_reports_once() -> None:
    brain, gw = make()
    await brain.finish("COMPLETED", None, stt_seconds=12.5, tts_characters=300)
    gw.ended = None
    await brain.finish("FAILED")
    assert gw.ended is None


async def test_voicemail_hangs_up_without_leaving_a_message() -> None:
    brain, gw = make()
    out = await said(
        brain, "The person you are calling is not available. Please leave a message after the beep."
    )
    assert out == []
    pending = brain.take_pending()
    assert pending and pending.kind == "end"
    assert (pending.status, pending.reason) == ("NO_ANSWER", "VOICEMAIL")
    assert not gw.model_requests
    assert gw.lines == []


class _RepeatingModel:
    """After a lookup, the model starts again with the sentence it said before the lookup."""

    def __init__(self) -> None:
        self.rounds = 0

    async def stream(self, system: object, messages: object, tools: object, max_tokens: int):  # type: ignore[no-untyped-def]
        from eigen_voice.model import Finished, TextDelta, ToolCall

        self.rounds += 1
        if self.rounds == 1:
            yield TextDelta("Riverside Greens, achha! ")
            yield ToolCall(id="t1", name="search_properties", input={"query": "Riverside Greens"})
        else:
            yield TextDelta("Riverside Greens, achha! It is ready to move in. Want the brochure?")
        yield Finished(model="fake", input_tokens=1, output_tokens=1)


async def test_a_sentence_said_before_a_lookup_is_not_said_again() -> None:
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, _RepeatingModel(), model_timeout_s=0.3, filler_after_s=0.05)
    texts = [
        s.text for s in await said(brain, "Tell me about Riverside Greens") if s.kind == "speech"
    ]
    assert texts.count("Riverside Greens, achha!") == 1
    assert "It is ready to move in." in texts


async def test_an_interruption_during_a_lookup_keeps_the_history_valid() -> None:
    # The caller spoke while a tool ran: the turn is closed mid-lookup. The tool call must
    # still get a result, or the model refuses every later turn ("model failed" on 8 Dec).
    brain, _ = make(FakeGateway(tool_delay_s=0.5))
    turn = brain.turn("What is the price of Sky Villa?", stt_final_ms=120)
    async for _say in turn:
        break  # the waiting line was said; the caller interrupts here
    await turn.aclose()  # pyright: ignore[reportAttributeAccessIssue]
    # The next turn still works, and the history it sends has a result for every tool call.
    assert await said(brain, "Okay, and what about visits?")
    calls = [
        b["id"]
        for m in brain.messages
        if m.get("role") == "assistant"
        for b in m["content"]
        if b.get("type") == "tool_use"
    ]
    results = [
        b
        for m in brain.messages
        if m.get("role") == "user"
        for b in m["content"]
        if b.get("type") == "tool_result"
    ]
    assert calls and set(calls) <= {r["toolUseId"] for r in results}
    assert any(r.get("isError") for r in results)


async def test_the_lead_line_after_yes_speaking_is_fixed_and_the_model_knows_it() -> None:
    # "Hello, am I speaking with Manan?" - "हाँ" - the lead details, word for word, with no
    # model call in between; the next turn's model request includes what was said.
    line = "नमस्ते Manan जी, मैं Asha Realty से Priya बोल रही हूँ। क्या requirement वही है?"
    brain, gw = make(FakeGateway(lead_follow_up=line))
    out = await said(brain, "हाँ")
    assert [s.text for s in out] == [line]
    assert gw.model_requests == []
    assert gw.lines[-1]["text"] == line
    assert brain.messages[-1]["role"] == "assistant"
    assert brain.messages[-1]["content"][0]["text"] == line
    await said(brain, "अभी तो पूरा Bangalore देख रहा हूँ")
    assert gw.model_requests


async def test_a_sentence_is_never_cut_at_a_comma() -> None:
    # The speech engine restarts its intonation at each piece it gets: a sentence split at a
    # comma sounds like reading. Every spoken piece is a whole sentence.
    text = "अच्छा, तो अब आप पूरे Bangalore में देख रहे हैं, समझ गई। Budget अभी भी वही है?"
    brain, _ = make(FakeGateway(model_script=[{"content": [{"type": "text", "text": text}]}]))
    out = [s.text for s in await said(brain, "पूरा Bangalore देख रहा हूँ")]
    assert out == ["अच्छा, तो अब आप पूरे Bangalore में देख रहे हैं, समझ गई।", "Budget अभी भी वही है?"]


async def test_a_reply_that_only_saves_a_note_ends_without_a_second_round() -> None:
    # "Two BHK." - the agent answers and saves the size in the same answer. A second model
    # round only added a pause and "Hmm, one second" (9 Dec call).
    reply = {
        "content": [
            {"type": "text", "text": "Right, got it. What budget are you thinking of?"},
            {"type": "tool_use", "id": "n1", "name": "update_requirements", "input": {}},
        ]
    }
    brain, gw = make(FakeGateway(model_script=[reply]))
    out = await said(brain, "Two BHK")
    assert [s.kind for s in out] == ["speech", "speech"]
    assert len(gw.model_requests) == 1
    assert [t[0] for t in gw.tool_calls] == ["update_requirements"]
    # The next caller line joins the saved note's result: one user message after the call.
    await said(brain, "Around one crore")
    last_user = gw.model_requests[-1]["messages"][-1]
    assert last_user["role"] == "user"
    assert [b["type"] for b in last_user["content"]] == ["tool_result", "text"]


async def test_a_search_runs_once_per_turn() -> None:
    search = {"type": "tool_use", "name": "search_properties", "input": {}}
    script = [
        {"content": [{**search, "id": "s1"}]},
        {"content": [{**search, "id": "s2"}]},
        {"content": [{"type": "text", "text": "Nothing listed there right now."}]},
    ]
    brain, gw = make(FakeGateway(model_script=script))
    out = await said(brain, "Anything in Brookfield?")
    assert [t[0] for t in gw.tool_calls] == ["search_properties"]
    assert out[-1].text == "Nothing listed there right now."
    skipped = gw.model_requests[-1]["messages"][-1]["content"][0]
    assert skipped["toolUseId"] == "s2" and "skipped" in skipped["content"]


class _NoteFirstModel:
    """Like Gemini on 9 Dec: asked for a detail, the first answer only saves a note."""

    can_answer_without_tools = True

    def __init__(self, first_tool: str = "update_requirements") -> None:
        self.first_tool = first_tool
        self.requests: list[bool] = []

    async def stream(
        self,
        system: object,
        messages: object,
        tools: object,
        max_tokens: int,
        speak_only: bool = False,
    ):  # type: ignore[no-untyped-def]
        from eigen_voice.model import Finished, TextDelta, ToolCall

        self.requests.append(speak_only)
        last = messages[-1]["content"]  # type: ignore[index]
        if speak_only:
            yield TextDelta("Got it, Whitefield. What budget are you thinking of?")
        elif any(b.get("type") == "tool_result" for b in last):
            yield TextDelta("Nothing listed there right now.")
        else:
            yield ToolCall(id="n1", name=self.first_tool, input={})
        yield Finished(model="fake", input_tokens=1, output_tokens=1)


async def test_a_note_only_first_answer_speaks_the_parallel_answer_at_once() -> None:
    model = _NoteFirstModel()
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, model, model_timeout_s=0.3, filler_after_s=0.05)
    out = await said(brain, "In Whitefield")
    assert [s.text for s in out] == ["Got it, Whitefield.", "What budget are you thinking of?"]
    assert model.requests == [False, True]  # both asked at once, no second round
    assert [t[0] for t in gw.tool_calls] == ["update_requirements"]
    # The history holds the spoken words with the saved note and its result.
    assistant = [m for m in brain.messages if m["role"] == "assistant"][-1]
    assert [b["type"] for b in assistant["content"]] == ["text", "tool_use"]
    assert brain.messages[-1]["content"][0]["type"] == "tool_result"


async def test_the_parallel_answer_waits_for_its_own_cheap_cache() -> None:
    # 11 Dec: with only the main cache, the spare would cost full price, so a notes-only answer
    # gets a follow-up round; with the words-only cache too, the spare runs ("very late").
    for affordable, want in ((False, [False, False]), (True, [False, True])):
        model = _NoteFirstModel()
        model.spare_affordable = affordable  # type: ignore[attr-defined]
        brain = CallBrain(
            start_info(), FakeGateway(), model, model_timeout_s=0.3, filler_after_s=0.05
        )
        await said(brain, "In Whitefield")
        assert model.requests[:2] == want, affordable


async def test_a_search_first_drops_the_parallel_answer() -> None:
    model = _NoteFirstModel(first_tool="search_properties")
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, model, model_timeout_s=0.3, filler_after_s=0.05)
    out = await said(brain, "Anything in Whitefield?")
    texts = [s.text for s in out if s.kind == "speech"]
    assert texts == ["Nothing listed there right now."]
    assert "Got it, Whitefield." not in " ".join(s.text for s in out)


async def test_a_declined_call_back_is_not_promised() -> None:
    brain, gw = make()
    brain.awaiting_callback = "OUTSIDE_HOURS"
    out = [s.text for s in await said(brain, "No, I don't need.")]
    assert PHRASES["en"]["callbackNoted"] not in out
    assert out == [PHRASES["en"]["goodbye"]]
    pending = brain.take_pending()
    assert pending and pending.reason == "DECLINED"


async def test_a_goodbye_after_the_caller_is_done_ends_the_call() -> None:
    # 9 Dec: "Hang up the call." - "Sure, goodbye!" - and the line stayed open.
    script = [{"content": [{"type": "text", "text": "Sure, no problem. Goodbye!"}]}]
    brain, _ = make(FakeGateway(model_script=script))
    await said(brain, "Hang up the call.")
    pending = brain.take_pending()
    assert pending and (pending.kind, pending.reason) == ("end", "GOODBYE")
    assert not brain.closing_wait


async def test_a_goodbye_on_the_advisors_own_waits_for_the_buyer() -> None:
    # 9 Dec: "Just send me the details" - "...Have a good day!" and the call was cut at once.
    script = [
        {
            "content": [
                {"type": "text", "text": "Sure, I'll have the team send it. Have a good day!"}
            ]
        },
        {"content": [{"type": "text", "text": "Of course. The visit takes about an hour."}]},
    ]
    brain, _ = make(FakeGateway(model_script=script))
    await said(brain, "Just send me the details then.")
    assert brain.take_pending() is None and brain.closing_wait
    # The buyer has one more question: the conversation simply goes on.
    out = await said(brain, "Wait, how long is the visit?")
    assert brain.closing_wait is False and out[0].text == "Of course."
    # Quiet after a goodbye: the call ends without another word.
    brain.closing_wait = True
    await brain.close_after_goodbye()
    pending = brain.take_pending()
    assert pending and pending.reason == "GOODBYE"


async def test_a_goodbye_followed_by_a_question_keeps_the_call() -> None:
    script = [{"content": [{"type": "text", "text": "Have a good day! Anything else?"}]}]
    brain, _ = make(FakeGateway(model_script=script))
    await said(brain, "Thanks")
    assert brain.take_pending() is None


def test_past_turns_keep_only_the_callers_words() -> None:
    from eigen_voice.brain import _slim_context

    full = (
        "<context>\nRequirement: 3 BHK\nNotes...\n</context>\n"
        "<customer_message>\nYes\n</customer_message>"
    )
    assert _slim_context(full) == "<customer_message>\nYes\n</customer_message>"
    assert _slim_context("plain words") == "plain words"
