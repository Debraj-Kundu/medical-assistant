FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.29 /uv /usr/local/bin/uv
# The end-of-turn model runs on LiveKit Cloud: skip preloading the ~450 MB local copy.
ENV PYTHONUNBUFFERED=1 UV_LINK_MODE=copy LIVEKIT_AGENTS_PRELOAD_LOCAL_INFERENCE=0
WORKDIR /app/live_analysis
COPY live_analysis/pyproject.toml live_analysis/uv.lock ./
RUN uv sync --frozen --no-dev
COPY live_analysis/ ./
COPY knowledge_base /app/knowledge_base
COPY configurations /app/configurations
RUN .venv/bin/python main.py download-files
EXPOSE 8081
CMD [".venv/bin/python", "main.py", "start"]
