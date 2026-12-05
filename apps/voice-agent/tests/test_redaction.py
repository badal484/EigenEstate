import pytest

from eigen_voice.redaction import digit_words_to_digits, looks_like_sensitive_number, redact_live


@pytest.mark.parametrize(
    "partial",
    [
        "my aadhaar is 2345",
        "mera aadhar number 1234 5678",
        "1234 5678 9012",
        "234567890123",
        "card number 4111 1111 1111 1111",
        "4111111111111111",
        "otp is 4 8 2 9",
        "aadhaar four five six seven",
        "aadhar ek do teen char paanch",
        "मेरा आधार 1234 5678",
        "आधार एक दो तीन चार",
        "my pin is 1234",
    ],
)
def test_spotted_while_the_caller_is_still_speaking(partial: str) -> None:
    assert looks_like_sensitive_number(partial)


@pytest.mark.parametrize(
    "safe",
    [
        "my number is +91 98765 43210",
        "919876543210",
        "budget 80 lakh",
        "2 BHK in sector 150",
        "call me at 9876543210",
        "visit on 12 December at 11",
    ],
)
def test_ordinary_numbers_are_left_alone(safe: str) -> None:
    assert not looks_like_sensitive_number(safe)


def test_redacted_from_the_live_transcript() -> None:
    text, found = redact_live("my aadhaar is 1234 5678 9012 ok")
    assert found
    assert "1234" not in text and "9012" not in text
    assert "[number removed]" in text


def test_spoken_digit_words_are_redacted_too() -> None:
    text, found = redact_live("aadhaar four five six seven eight nine")
    assert found
    assert "four" not in text


def test_text_without_sensitive_numbers_is_unchanged() -> None:
    assert redact_live("I want a 2 BHK under 80 lakh") == ("I want a 2 BHK under 80 lakh", False)


def test_digit_words() -> None:
    assert digit_words_to_digits("one two ek teen एक") == "1 2 1 3 1"
