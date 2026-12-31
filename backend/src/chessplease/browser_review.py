"""PGN review from Stockfish lines computed in the browser."""

from typing import Annotated, Literal

import chess
import chess.engine
from pydantic import AfterValidator, BaseModel, Field

from chessplease.analyzer import analysis_report, game_report, review_move
from chessplease.config import AnalysisConfig
from chessplease.errors import PGNError
from chessplease.pgn import parse_pgn
from chessplease.position import position_report

ENGINE_NAME = "Stockfish 17.1 Lite (browser)"
UciMove = Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]


class BrowserLine(BaseModel):
    kind: Literal["cp", "mate"]
    score: int = Field(ge=-100_000, le=100_000)
    depth: int = Field(ge=1, le=22)
    pv: list[UciMove] = Field(min_length=1, max_length=128)

    def engine_info(self, board: chess.Board) -> chess.engine.InfoDict:
        replay = board.copy(stack=False)
        moves = []
        for uci in self.pv:
            move = replay.parse_uci(uci)
            moves.append(move)
            replay.push(move)
        score = chess.engine.Cp(self.score) if self.kind == "cp" else chess.engine.Mate(self.score)
        return {"score": chess.engine.PovScore(score, board.turn), "depth": self.depth, "pv": moves}


class BrowserPly(BaseModel):
    best: BrowserLine
    played: BrowserLine
    second: BrowserLine | None = None


    def review(self, board: chess.Board, played_move: chess.Move, opponent_mistake: bool) -> dict:
        best = self.best.engine_info(board)
        played = self.played.engine_info(board)
        second = self.second.engine_info(board) if self.second else None
        if played["pv"][0] != played_move:
            raise ValueError("The played line starts with a different move.")
        if second and second["pv"][0] == best["pv"][0]:
            raise ValueError("The suggested lines start with the same move.")
        return review_move(
            board, played_move, best, played, second, opponent_mistake=opponent_mistake,
        )


def complete_position(
    board: chess.Board, lines: list[BrowserLine], previous: BrowserPly | None, opponent_mistake: bool,
) -> dict:
    candidates = [line.engine_info(board) for line in lines]
    last_analysis = None
    if previous:
        if not board.move_stack:
            raise ValueError("There is no previous move to grade.")
        before = board.copy()
        last = before.pop()
        last_analysis = previous.review(before, last, opponent_mistake)
    return position_report(board, candidates, last_analysis)


_MAX_PGN_BYTES = 1_000_000


def _check_pgn_size(text: str) -> str:
    if len(text.encode("utf-8", errors="surrogatepass")) > _MAX_PGN_BYTES:
        raise ValueError("Import a PGN no larger than 1 MB.")
    return text


PgnText = Annotated[str, Field(min_length=1, max_length=_MAX_PGN_BYTES), AfterValidator(_check_pgn_size)]


class PrepareReviewRequest(BaseModel):
    pgn: PgnText


class CompleteReviewRequest(PrepareReviewRequest):
    depth: int = Field(ge=1, le=22)
    hash_mb: int = Field(ge=1, le=128)
    games: list[list[BrowserPly]]


def prepare_review(pgn: str) -> dict:
    games = []
    for game in parse_pgn(pgn):
        board = game.board()
        games.append({
            "fen": board.fen(shredder=board.chess960, en_passant="fen"),
            "chess960": board.chess960,
            "moves": [move.uci() for move in game.mainline_moves()],
        })
    return {"games": games}


def complete_review(request: CompleteReviewRequest) -> dict:
    games = parse_pgn(request.pgn)
    if len(games) != len(request.games):
        raise PGNError("The search results don't match the PGN games.")

    reports = []
    for game, evidence in zip(games, request.games, strict=True):
        board = game.board()
        played_moves = list(game.mainline_moves())
        if len(played_moves) != len(evidence):
            raise PGNError("The search results don't match the moves in the PGN.")

        moves = []
        opponent_mistake = False
        for ply, (played_move, lines) in enumerate(zip(played_moves, evidence, strict=True), 1):
            try:
                move = lines.review(board, played_move, opponent_mistake)
            except ValueError as error:
                raise PGNError(f"Invalid browser analysis at ply {ply}: {error}") from error
            moves.append({"ply": ply, **move})
            opponent_mistake = move["classification"]["label"] in {"miss", "mistake", "blunder"}
            board.push(played_move)
        reports.append(game_report(game, board, moves))

    config = AnalysisConfig(depth=request.depth, hash_mb=request.hash_mb, depth_time_cap_seconds=1.0)
    return analysis_report(ENGINE_NAME, config, reports)
