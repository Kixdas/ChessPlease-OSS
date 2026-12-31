# ChessPlease backend

The backend package provides a Stockfish-powered PGN analyzer, a command-line interface, and a small local FastAPI page for trying game analysis.

Install from this directory with `python -m pip install -e ".[dev]"`. Run the local page with `python -m uvicorn chessplease.api:app --reload --host 127.0.0.1 --port 8000`.
