FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.29 /uv /usr/local/bin/uv
ENV PYTHONUNBUFFERED=1 UV_LINK_MODE=copy
WORKDIR /app/post_analysis
COPY post_analysis/pyproject.toml post_analysis/uv.lock ./
RUN uv sync --frozen --no-dev
COPY post_analysis/ ./
# Render free tier has no background workers, so it runs server.py (HTTP front for the worker).
# docker compose overrides this with `command: [".venv/bin/python", "worker.py"]`.
ENV PORT=8080
EXPOSE 8080
CMD [".venv/bin/python", "server.py"]
