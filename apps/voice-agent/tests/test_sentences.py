from eigen_voice.sentences import SentenceBuffer, split_sentences


def test_splits_on_sentence_ends_and_hindi_danda() -> None:
    assert split_sentences("Namaste. Aap kaise hain? मैं ठीक हूँ। Bataiye!") == [
        "Namaste.",
        "Aap kaise hain?",
        "मैं ठीक हूँ।",
        "Bataiye!",
    ]


def test_decimal_amounts_and_abbreviations_stay_whole() -> None:
    assert split_sentences("It is Rs. 1.25 crore. Approx. 1200 sq. ft. carpet.") == [
        "It is Rs. 1.25 crore.",
        "Approx. 1200 sq. ft. carpet.",
    ]


def test_streaming_gives_each_sentence_as_soon_as_it_is_complete() -> None:
    buf = SentenceBuffer()
    assert buf.push("The price is one crore") == []
    assert buf.push(" rupees. Shall I") == ["The price is one crore rupees."]
    assert buf.push(" book a visit?") == ["Shall I book a visit?"]
    assert buf.flush() == []


def test_a_dot_at_the_end_of_a_chunk_waits_for_the_next_character() -> None:
    buf = SentenceBuffer()
    assert buf.push("It costs 1.") == []
    assert buf.push("25 crore.") == []
    assert buf.flush() == ["It costs 1.25 crore."]
