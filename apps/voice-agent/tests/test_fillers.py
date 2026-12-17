import itertools
import random

from eigen_voice.fillers import FILLER_AFTER_S, FillerPicker, is_bare_ack

from .fakes import load_fillers

LOCALES = ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]


def test_every_language_has_a_filler_file_with_choices() -> None:
    fillers = load_fillers()
    for loc in LOCALES:
        assert len(fillers[loc]) >= 3, loc
        assert all(f.strip() for f in fillers[loc])


def test_never_the_same_filler_twice_in_a_row() -> None:
    rng = random.Random(7)
    picker = FillerPicker(load_fillers(), rng.random)
    for loc in LOCALES:
        picks = [picker.pick(loc) for _ in range(200)]
        for a, b in itertools.pairwise(picks):
            assert a != b


def test_uses_the_callers_language_and_falls_back_to_english() -> None:
    picker = FillerPicker({"en": ["One moment."], "hi": ["एक सेकंड।", "बस एक पल।"]})
    assert picker.pick("hi") in ["एक सेकंड।", "बस एक पल।"]
    assert picker.pick("xx") == "One moment."


def test_a_single_filler_may_repeat_rather_than_go_silent() -> None:
    picker = FillerPicker({"en": ["One moment."]})
    assert picker.pick("en") == "One moment."
    assert picker.pick("en") == "One moment."


def test_filler_threshold_is_550_ms() -> None:
    # Same as FILLER_AFTER_MS in packages/agent/src/voice/index.ts.
    assert FILLER_AFTER_S == 0.55


def test_a_bare_acknowledgement_is_recognised_and_a_real_sentence_is_not() -> None:
    for ack in ("Great, Sir.", "Got it.", "Okay.", "Perfect, ma'am!", "ठीक है जी।", "Achha ji."):
        assert is_bare_ack(ack), ack
    for real in ("No worries at all, Sir.", "Great, a 3 BHK then.", "When are you free?", ""):
        assert not is_bare_ack(real), real
