"""Clean the caller's audio before the agent hears it (docs/voice/experiments.md #19).

VOICE_NOISE_FILTER chooses the filter (LiveKit Cloud's Krisp-based models):
  off (default): the audio as it arrives. 10 Dec: with "voices" a phone caller was heard as
                 pure silence for a whole call, and the filters turn the line's quiet into
                 digital zeros, which hides whether the phone line carries sound at all.
  noise:         remove background noise only (fan, traffic); other voices stay.
  voices:        remove background noise AND other people talking (TV, family, a crowd);
                 phone callers get the model made for phone audio.
The speech engine's own voice detection (high_vad_sensitivity) already ignores most noise.

If the plugin cannot load, the call goes on without a filter (and says so in the log).
"""

from __future__ import annotations

import logging
from typing import Any, Literal

log = logging.getLogger("eigen_voice")

NOISE_FILTERS = ("voices", "noise", "off")
Model = Literal["BVCTelephony", "BVC", "NC"]


def filter_model(setting: str, phone: bool) -> Model | None:
    """Which model cleans this caller's audio, or None for no filter."""
    choice = setting.strip().lower() or "off"
    if choice not in NOISE_FILTERS:
        log.warning("unknown VOICE_NOISE_FILTER %r; using 'off'", setting)
        choice = "off"
    if choice == "off":
        return None
    if choice == "noise":
        return "NC"
    return "BVCTelephony" if phone else "BVC"


def load_plugin() -> Any | None:
    try:
        from livekit.plugins import noise_cancellation

        return noise_cancellation
    except Exception as e:  # noqa: BLE001 - a missing filter must never stop a call
        log.warning("noise filter unavailable (%s); hearing the caller unfiltered", e)
        return None


def build_filter(setting: str, phone: bool) -> Any | None:
    model = filter_model(setting, phone)
    if model is None:
        return None
    plugin = load_plugin()
    if plugin is None:
        return None
    log.info("caller audio filter: %s", model)
    return getattr(plugin, model)()
