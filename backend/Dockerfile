FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml README.md requirements.lock ./
COPY src ./src
COPY migrations ./migrations
RUN --mount=type=cache,target=/root/.cache/pip pip install -r requirements.lock
ENV PYTHONPATH=/app/src
ENV PYTHONUNBUFFERED=1
CMD ["uvicorn", "ev_microgrid_backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
