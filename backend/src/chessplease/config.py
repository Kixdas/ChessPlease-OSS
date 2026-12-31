"""Validated engine and search configuration."""

from __future__ import annotations

from dataclasses import dataclass

import chess.engine


@dataclass(frozen=True, slots=True)
class AnalysisConfig:
    """Settings for one complete PGN analysis run."""

    depth: int | None = 14
    time_seconds: float | None = None
    nodes: int | None = None
    threads: int = 1
    hash_mb: int = 128
    engine_path: str | None = None
    depth_time_cap_seconds: float | None = None

    def __post_init__(self) -> None:
        limits = (self.depth is not None, self.time_seconds is not None, self.nodes is not None)
        if sum(limits) != 1:
            raise ValueError("Set exactly one search limit: depth, time_seconds, or nodes")
        if self.depth_time_cap_seconds is not None and (
            self.depth is None or self.depth_time_cap_seconds <= 0
        ):
            raise ValueError("A time cap must be positive and paired with a depth limit")
        if self.depth is not None and self.depth < 1:
            raise ValueError("depth must be at least 1")
        if self.time_seconds is not None and self.time_seconds <= 0:
            raise ValueError("time_seconds must be greater than 0")
        if self.nodes is not None and self.nodes < 1:
            raise ValueError("nodes must be at least 1")
        if not 1 <= self.threads <= 256:
            raise ValueError("threads must be between 1 and 256")
        if not 1 <= self.hash_mb <= 65536:
            raise ValueError("hash_mb must be between 1 and 65536")

    @property
    def limit(self) -> chess.engine.Limit:
        """Return the python-chess search limit represented by this config."""
        return chess.engine.Limit(
            depth=self.depth,
            time=self.time_seconds or self.depth_time_cap_seconds,
            nodes=self.nodes,
        )

    def as_json(self) -> dict[str, object]:
        """Settings safe to include in analysis output."""
        return {
            "depth": self.depth,
            "time_seconds": self.time_seconds,
            "nodes": self.nodes,
            "threads": self.threads,
            "hash_mb": self.hash_mb,
        }
