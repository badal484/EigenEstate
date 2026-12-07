from __future__ import annotations

from eigen_voice.model import route_model_for_turn


def test_route_model_for_turn_distinguishes_simple_and_complex() -> None:
    assert route_model_for_turn("Hi, yes I am looking in Baner") == "fast"
    assert route_model_for_turn("Haan ji, Saturday works") == "fast"
    assert route_model_for_turn("What is the total cost with GST and RERA?") == "strong"
    assert route_model_for_turn("I have a complaint about the booking") == "strong"
    assert route_model_for_turn("Okay", has_tools=True) == "strong"
