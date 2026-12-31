"""Stockfish-backed PGN analysis for ChessPlease."""

__version__ = "0.1.0"

from chessplease.analyzer import analyze_pgn
from chessplease.config import AnalysisConfig

__all__ = ["AnalysisConfig", "analyze_pgn"]
