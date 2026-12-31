from pathlib import Path
import shutil

import chess
import chess.engine
import pytest

from chessplease import AnalysisConfig, analyze_pgn
from chessplease.concepts import CONCEPTS
from chessplease.tactical_geometry import pin_positions, prove_short_mate
from chessplease.tactics import detect_tactics, position_tactics

Cp = chess.engine.Cp
Mate = chess.engine.Mate
DEMO = Path(__file__).resolve().parents[1] / "src" / "chessplease" / "static" / "legal-mate.pgn"


def moves_at(board, sans):
    replay = board.copy()
    return [replay.push_san(san) for san in sans.split()]


@pytest.mark.parametrize(("concept", "fen", "line"), [
    ("absolute_pin", "4k3/4n3/8/8/8/8/8/R5K1 w - - 0 1", "Re1"),
    ("fork", "4k3/3q4/8/3N4/8/8/8/4K3 w - - 0 1", "Nf6+ Kf8 Nxd7+"),
    ("skewer", "4q3/4k3/8/8/8/8/8/3R2K1 w - - 0 1", "Re1+ Kd6 Rxe8"),
    ("discovered_check", "k7/8/8/8/B7/8/8/R5K1 w - - 0 1", "Bb5+"),
    ("discovered_attack", "q5k1/7r/8/8/B7/8/8/R5K1 w - - 0 1", "Bc2 Kf8 Rxa8+"),
    ("double_attack", "q5k1/7r/8/8/B7/8/8/R5K1 w - - 0 1", "Bc2 Kf8 Rxa8+"),
    ("back_rank_weakness", "6k1/5ppp/8/8/8/8/4R3/6K1 w - - 0 1", "Re8#"),
    ("removing_the_defender", "r3k3/1b6/8/2N5/8/8/8/R5K1 w - - 0 1", "Nxb7 Kf7 Rxa8"),
    ("deflection", "r7/1b2k3/3N4/8/8/8/8/R5K1 w - - 0 1", "Nc8+ Bxc8 Rxa8"),
    ("overloaded_defender", "r1n3k1/1b6/3N4/8/8/8/8/R5K1 w - - 0 1", "Nxc8 Bxc8 Rxa8"),
    ("interference", "6k1/1b6/8/8/3Nr3/8/8/4R1K1 w - - 0 1", "Nc6 Kf7 Rxe4"),
    ("decoy", "7k/7p/8/6K1/8/5Q2/8/R7 w - - 0 1", "Ra8+ Kg7 Qf6#"),
    ("clearance", "7k/7p/5R2/6K1/8/5Q2/8/8 w - - 0 1", "Rf8+ Kg7 Qf6#"),
])
def test_supported_patterns_use_legal_diagrams_and_replayable_proof(concept, fen, line):
    board = chess.Board(fen)
    assert board.is_valid()
    pv = moves_at(board, line)
    score = Mate(2) if line.endswith("#") else Cp(240)
    events = detect_tactics(board, pv[0], pv[0], score, score, played_line=pv, label="best")
    finding = next(item for item in events if item.concept_id == concept)
    assert finding.pieces
    assert finding.evidence["source"]
    if finding.variation:
        diagram = chess.Board(finding.variation["fen"])
        for san, uci in zip(finding.variation["san"], finding.variation["uci"], strict=True):
            move = diagram.parse_uci(uci)
            assert diagram.san(move) == san
            diagram.push(move)


def test_zwischenzug_uses_actual_capture_history_and_forced_reply():
    board = chess.Board("6k1/6pp/5n2/8/4B3/3P4/8/R5K1 b - - 0 1")
    board.push_san("Nxe4")
    pv = moves_at(board, "Ra8+ Kf7 dxe4")
    with_history = detect_tactics(board, pv[0], pv[0], Cp(75), Cp(75), played_line=pv)
    from_fen = detect_tactics(chess.Board(board.fen()), pv[0], pv[0], Cp(75), Cp(75), played_line=pv)
    assert "zwischenzug" in {item.concept_id for item in with_history}
    assert "zwischenzug" not in {item.concept_id for item in from_fen}


def test_illegal_move_does_not_create_tactics_and_blocked_line_is_not_a_pin():
    board = chess.Board("4k3/4n3/8/4P3/8/8/8/R5K1 w - - 0 1")
    rook = board.parse_san("Re1")
    board.push(rook)
    assert not pin_positions(board, chess.WHITE)
    knight = chess.Move.from_uci("e7e8")
    assert not detect_tactics(board, knight, knight, Cp(0), Cp(0), played_line=[knight])


def test_a_fork_does_not_claim_a_win_from_an_incomplete_or_unfavorable_line():
    board = chess.Board("4k3/3q4/8/3N4/8/8/8/4K3 w - - 0 1")
    pv = moves_at(board, "Nf6+ Kd8 Nxd7 Kxd7")
    events = detect_tactics(board, pv[0], pv[0], Cp(-60), Cp(-60), played_line=pv, label="good")
    incomplete = detect_tactics(board, pv[0], pv[0], Cp(50), Cp(50), played_line=pv[:1], label="good")
    assert all(item.concept_id != "fork" for item in events + incomplete)


def test_immediate_threats_need_verified_score_and_legal_line():
    board = chess.Board()
    for san in "e4 e5 Bc4 Nc6 Qh5 Nf6".split():
        board.push_san(san)
    mate = board.parse_san("Qxf7#")
    facts, threats = position_tactics(board, [mate], Mate(1))
    assert facts[0].concept_id == "forced_mating_combination"
    assert [(item["from"], item["to"]) for item in threats] == [("h5", "f7")]
    assert position_tactics(board, [mate], Cp(50))[1] == []
    assert position_tactics(board, [chess.Move.from_uci("a1a8")], Mate(1))[1] == []


def test_registry_has_stable_keys_and_consistent_relations():
    assert len(CONCEPTS) == 19
    for key, entry in CONCEPTS.items():
        assert key == entry.id
        assert entry.name and entry.definition and entry.puzzle_tags
        assert key not in entry.related
        assert all(related in CONCEPTS for related in entry.related)


@pytest.mark.skipif(not shutil.which("stockfish"), reason="requires Stockfish")
def test_legals_mate_explains_pins_tempo_and_conditional_mate_without_fixed_grades():
    result = analyze_pgn(DEMO.read_text(), AnalysisConfig(depth=10, hash_mb=32))
    moves = result["games"][0]["moves"]
    bg4, h3, nxe5, bxd1 = (moves[index] for index in (7, 8, 10, 11))
    assert "relative pin" in bg4["classification"]["reason"]
    assert "f3" in bg4["classification"]["reason"] and "d1" in bg4["classification"]["reason"]
    assert "tempo" in h3["classification"]["reason"]
    assert "If Black takes the queen with Bxd1" in nxe5["classification"]["reason"]
    trap = next(item for item in nxe5["tactics"] if item["concept_id"] == "forced_mating_combination")
    assert trap["evidence"]["outcome"] == "conditional_mate"
    assert trap["variation"]["san"] == ["Bxd1", "Bxf7+", "Ke7", "Nd5#"]
    assert bxd1["played_evaluation"]["mate_in"] < 0
    assert "Bxf7+ Ke7 Nd5#" in bxd1["classification"]["reason"]
    assert "Bxd1" in nxe5["classification"]["reason"] and "Nxe5" in bxd1["classification"]["reason"]

    before_nxe5 = chess.Board(nxe5["position_fen"])
    assert chess.Move.from_uci("f3e5") in before_nxe5.legal_moves
    after_nxe5 = before_nxe5.copy()
    after_nxe5.push_san("Nxe5")
    after_nxe5.push_san("Nxe5")
    assert prove_short_mate(after_nxe5) is None
    assert any(moment["title"] == "Allowed mate" for moment in result["games"][0]["coaching"]["moments"])


def test_threat_after_nf6_points_to_the_queen_on_h5():
    from chessplease.tactics import position_tactics

    board = chess.Board()
    for san in ("e4", "e5", "Qh5", "Nf6"):
        board.push_san(san)
    _, threats = position_tactics(board, [], chess.engine.Cp(0))
    assert [(threat["from"], threat["to"]) for threat in threats] == [("f6", "h5")]


def test_even_exchange_can_be_marked_but_losing_capture_cannot():
    from chessplease.tactics import position_tactics

    for attacker, expected in (("B", True), ("Q", False)):
        board = chess.Board(f"7k/8/2p5/3n4/2{attacker}5/8/8/7K w - - 0 1")
        move = chess.Move.from_uci("c4d5")
        assert move in board.legal_moves
        _, threats = position_tactics(board, [move], chess.engine.Cp(0))
        assert bool(threats) == expected


def test_h6_attacks_knight_without_claiming_a_trade():
    board = chess.Board("4k3/7p/8/6N1/8/8/8/4K3 b - - 0 1")
    move = board.parse_san("h6")
    findings = detect_tactics(board, move, move, Cp(0), Cp(0), best_line=[move], played_line=[move], label="best")
    finding = next(item for item in findings if item.concept_id == "tempo")
    assert "knight on g5" in finding.explanation
    assert "trade" not in finding.explanation
