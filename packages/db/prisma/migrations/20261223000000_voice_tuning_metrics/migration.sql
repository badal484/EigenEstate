ALTER TABLE calls
  ADD COLUMN provider_config TEXT;

ALTER TABLE call_turns
  ADD COLUMN end_of_speech_ms INT,
  ADD COLUMN turn_decision_ms INT,
  ADD COLUMN network_ms INT,
  ADD COLUMN caller_side_ms INT;
