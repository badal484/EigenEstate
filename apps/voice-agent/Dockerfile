FROM ghcr.io/astral-sh/uv:0.5.31-python3.12-bookworm-slim AS build
WORKDIR /app
COPY apps/voice-agent/pyproject.toml apps/voice-agent/uv.lock ./
RUN uv sync --locked --no-dev

FROM python:3.12.16-slim-bookworm AS runtime
ENV PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:$PATH"
WORKDIR /app
# Security fixes released after the base image.
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --shell /bin/false eigen
COPY --from=build /app/.venv /app/.venv
COPY apps/voice-agent/eigen_voice ./eigen_voice
COPY apps/voice-agent/assets ./assets
USER eigen
# The turn detector and noise models, baked into the image (without them pauses alone decide when
# the caller has finished, and every start logs "Could not find model_q8.onnx").
RUN python -m eigen_voice.main download-files
# The slim image has no pgrep: ask the agent's own health server instead.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8081/', timeout=4)" || exit 1
CMD ["python", "-m", "eigen_voice.main", "start"]
