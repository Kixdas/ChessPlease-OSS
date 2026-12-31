"""Command-line interface for ChessPlease PGN analysis."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

from chessplease.analyzer import analyze_pgn
from chessplease.config import AnalysisConfig
from chessplease.errors import ChessPleaseError


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="chessplease",
        description="Analyze PGN games with Stockfish and write structured JSON.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    analyze = commands.add_parser("analyze", help="analyze one or more PGN games")
    analyze.add_argument("pgn", help="PGN file path, or '-' to read from standard input")
    analyze.add_argument("--output", default="-", help="JSON output path (default: stdout)")
    analyze.add_argument("--engine", help="Stockfish executable path (or set CHESSPLEASE_ENGINE)")

    limits = analyze.add_mutually_exclusive_group()
    limits.add_argument("--depth", type=int, help="search depth in plies (default: 14)")
    limits.add_argument("--time", type=float, help="search time per position in seconds")
    limits.add_argument("--nodes", type=int, help="maximum nodes per position")

    analyze.add_argument("--threads", type=int, default=1, help="Stockfish threads (default: 1)")
    analyze.add_argument("--hash-mb", type=int, default=128, help="Stockfish hash size in MiB (default: 128)")
    return parser


def _read_input(source: str) -> str:
    if source == "-":
        return sys.stdin.read()
    try:
        return Path(source).read_text(encoding="utf-8")
    except OSError as error:
        raise ChessPleaseError(f"Could not read PGN file {source!r}: {error}") from error


def _write_output(destination: str, document: dict[str, object]) -> None:
    rendered = json.dumps(document, indent=2, ensure_ascii=False) + "\n"
    if destination == "-":
        sys.stdout.write(rendered)
        return

    output_path = Path(destination)
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path = output_path.with_name(output_path.name + ".tmp")
        temporary_path.write_text(rendered, encoding="utf-8")
        temporary_path.replace(output_path)
    except OSError as error:
        raise ChessPleaseError(f"Could not write JSON output {destination!r}: {error}") from error


def main(argv: Sequence[str] | None = None) -> int:
    parser = _parser()
    args = parser.parse_args(argv)
    if args.command != "analyze":
        parser.error("unknown command")

    try:
        if args.time is not None:
            config = AnalysisConfig(
                depth=None,
                time_seconds=args.time,
                threads=args.threads,
                hash_mb=args.hash_mb,
                engine_path=args.engine,
            )
        elif args.nodes is not None:
            config = AnalysisConfig(
                depth=None,
                nodes=args.nodes,
                threads=args.threads,
                hash_mb=args.hash_mb,
                engine_path=args.engine,
            )
        else:
            config = AnalysisConfig(
                depth=args.depth if args.depth is not None else 14,
                threads=args.threads,
                hash_mb=args.hash_mb,
                engine_path=args.engine,
            )

        result = analyze_pgn(_read_input(args.pgn), config)
        _write_output(args.output, result)
        return 0
    except (ChessPleaseError, ValueError) as error:
        print(f"chessplease: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
