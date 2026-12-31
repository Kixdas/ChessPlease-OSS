"""Stockfish process management over the UCI protocol."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from types import TracebackType

import chess.engine

from chessplease.config import AnalysisConfig
from chessplease.errors import EngineConfigurationError, EngineNotFoundError


def resolve_engine_path(configured_path: str | None = None) -> str:
    """Resolve an explicit executable path or the default ``stockfish`` command."""
    configured = configured_path or os.environ.get("CHESSPLEASE_ENGINE")
    if configured:
        expanded = str(Path(configured).expanduser())
        resolved = shutil.which(expanded)
        if resolved:
            return resolved
        raise EngineNotFoundError(f"Chess engine executable was not found: {expanded}")

    resolved = shutil.which("stockfish")
    if resolved:
        return resolved
    raise EngineNotFoundError(
        "Stockfish was not found on PATH. Install Stockfish or set CHESSPLEASE_ENGINE."
    )


class StockfishSession:
    """A context-managed Stockfish process configured for one analysis run."""

    def __init__(self, config: AnalysisConfig) -> None:
        self.config = config
        self.path: str | None = None
        self.engine: chess.engine.SimpleEngine | None = None
        self.name = "Unknown UCI engine"

    def __enter__(self) -> "StockfishSession":
        self.path = resolve_engine_path(self.config.engine_path)
        try:
            self.engine = chess.engine.SimpleEngine.popen_uci(self.path, timeout=10.0)
            options = self.engine.options
            requested = {
                "Threads": self.config.threads,
                "Hash": self.config.hash_mb,
            }
            unsupported = [name for name in requested if name not in options]
            if unsupported:
                raise EngineConfigurationError(
                    "The selected engine does not support required option(s): "
                    + ", ".join(unsupported)
                )
            self.engine.configure(requested)
            self.name = self.engine.id.get("name", "Unknown UCI engine")
            return self
        except Exception:
            if self.engine is not None:
                self.engine.close()
                self.engine = None
            raise

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if self.engine is not None:
            try:
                self.engine.quit()
            finally:
                self.engine = None
