FROM python:3.12-slim-trixie

WORKDIR /app
COPY pyproject.toml README.md ./
COPY src ./src
RUN python -m pip install --no-cache-dir . \
    && useradd --system chessplease

USER chessplease
EXPOSE 10000
CMD ["sh", "-c", "exec python -m uvicorn chessplease.beta:app --host 0.0.0.0 --port \"${PORT:-10000}\""]
