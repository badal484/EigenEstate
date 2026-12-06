FROM ghcr.io/astral-sh/uv:0.5.31-python3.12-bookworm-slim AS build
WORKDIR /app
COPY apps/voice-agent/pyproject.toml apps/voice-agent/uv.lock ./
RUN uv sync --locked --no-dev

FROM python:3.12.9-slim-bookworm AS runtime
ENV PYTHONUNBUFFERED=1 PATH="/app/.venv/bin:$PATH"
WORKDIR /app
RUN useradd --create-home --shell /bin/false eigen
COPY --from=build /app/.venv /app/.venv
COPY apps/voice-agent/eigen_voice ./eigen_voice
COPY apps/voice-agent/assets ./assets
USER eigen
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD pgrep -f "eigen_voice.main" || exit 1
CMD ["python", "-m", "eigen_voice.main", "start"]
