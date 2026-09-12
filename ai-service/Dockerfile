FROM python:3.11-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvbin/uv
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN /uvbin/uv sync --frozen --no-dev
COPY src/ ./src/
COPY models/ ./models/
ENV PATH="/app/.venv/bin:$PATH" PYTHONPATH=/app/src MODEL_PATH=/models HARDWARE_PROFILE=auto
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
