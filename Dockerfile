FROM python:3.12-slim AS base
COPY --from=ghcr.io/astral-sh/uv:0.10.11 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
RUN useradd --create-home --uid 10001 desk
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache

FROM base AS worker
RUN uv sync --frozen --extra voice --no-dev --no-install-project --no-cache
COPY voiceflow voiceflow
USER desk
CMD ["python", "-m", "voiceflow.worker", "start"]

FROM base AS api
COPY voiceflow voiceflow
USER desk
EXPOSE 8000
CMD ["uvicorn", "voiceflow.api:app", "--host", "0.0.0.0", "--port", "8000"]
