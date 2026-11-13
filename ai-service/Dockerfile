# syntax=docker/dockerfile:1.7
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvbin/uv
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
# uv's cache mount: resolution/download artifacts survive rebuilds without
# bloating the image layer or the host build cache.
RUN --mount=type=cache,target=/root/.cache/uv \
    /uvbin/uv sync --frozen --no-dev
COPY src/ ./src/
COPY models/ ./models/
ENV PATH="/app/.venv/bin:$PATH" PYTHONPATH=/app/src MODEL_PATH=/models HARDWARE_PROFILE=auto
# Runtime user: still root for the same reason as the backend — compose
# secrets (ai_service_token) are bind-mounted 0600 root:root and cannot be
# read by a non-root process. See 10-roadmap.md to-do.
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
