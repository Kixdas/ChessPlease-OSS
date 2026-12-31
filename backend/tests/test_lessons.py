from datetime import date
import json

import chess
from fastapi import HTTPException, Request
import pytest

from chessplease.accounts import (
    AccountStore, Announcement, DeleteReport, LessonAttempt, PlayerSettings, delete_coach_report,
    get_coach_report, get_lesson, get_personal_coach, lesson_library, play_lesson, publish_announcement,
)
from chessplease.lessons import (
    catalog, daily_lesson, lesson_content, lesson_week, order_lesson_steps, recommendations, stage_complete,
)
from chessplease.personal_coach import build_coach_plan


def test_catalog_has_playable_courses_and_rotates_by_date():
    lessons = catalog()
    assert len(lessons) >= 37
    assert daily_lesson(date(2026, 12, 10)) != daily_lesson(date(2026, 12, 11))
    assert lesson_week(date(2026, 12, 13)) == "2026-12-07"
    assert lesson_week(date(2026, 12, 14)) == "2026-12-14"
    assert {lesson["category"] for lesson in lessons.values()} == {
        "endgame", "middlegame", "opening", "concepts", "tactics", "beginner",
    }
    for lesson_id in lessons:
        lesson = lesson_content(lesson_id)
        stages = lesson["steps"]
        assert len(lesson["conditions"]) == 3
        assert all(item.strip() for item in lesson["conditions"])
        assert 5 <= lesson["minutes"] <= 10
        assert {"theory", "example", "choice", "practice"} <= {stage["kind"] for stage in stages}
        assert stages[0]["kind"] == "theory"
        assert stages[-1]["kind"] in ("practice", "conversion")
        assert len(stages[-1]["line"]) >= 5
        assert len({stage["fen"] for stage in stages}) >= 3
        for stage in stages:
            if stage["kind"] == "choice":
                candidates = {item["uci"] for item in stage["choices"]}
                assert len(candidates) == 2 and stage["line"][0] in candidates
                assert candidates <= set(stage["legal_moves"])
            for branch in (stage, *stage["replies"]):
                board = chess.Board(stage["fen"])
                for uci, san in zip(branch["line"], branch["san"], strict=True):
                    move = board.parse_uci(uci)
                    assert board.san(move) == san
                    board.push(move)
                if stage["kind"] == "practice":
                    line = branch["line"]
                    assert len(line) % 2 == 1
                    for ply in range(0, len(line), 2):
                        prefix = line[:ply + 1]
                        selected = next(variant for variant in (stage, *stage["replies"])
                                        if prefix == variant["line"][:len(prefix)])
                        assert line[ply:ply + 2] == selected["line"][ply:ply + 2]
                        attempted = line[:ply + 2]
                        assert stage_complete(stage, attempted) == (attempted == line)
            if stage["kind"] == "conversion":
                assert stage_complete(stage, stage["line"])


@pytest.mark.parametrize("lesson_id", ["greek-gift", "wrong-bishop", "key-squares", "reserve-tempos"])
def test_position_checks_shuffle_first_two_and_keep_final_exercise(lesson_id):
    lesson = lesson_content(lesson_id)
    orders = set()
    for owner in range(1, 12):
        steps = order_lesson_steps(lesson, owner)
        assert order_lesson_steps(lesson, owner) == steps
        checks = steps[-4:-1]
        assert all(item["kind"] == "quiz" for item in checks)
        assert checks[-1]["answer"] is True
        assert checks[-1]["fen"] == steps[-1]["fen"]
        diagrams = [chess.Board(step["fen"]).board_fen() for step in steps]
        assert len(set(diagrams[-4:-1])) == 3
        assert diagrams[-1] not in diagrams[:-2]
        orders.add(tuple(item["answer"] for item in checks))
    assert orders == {(True, False, True), (False, True, True)}


def test_position_check_wrong_answer_cannot_skip_feedback_or_playthrough(learners):
    store, owner, laptop, phone, _ = learners
    lesson_id = "wrong-bishop"
    start = catalog()[lesson_id]["quiz_start"]
    with store._connection() as execute:
        execute("""
            INSERT INTO lesson_checkpoints (user_id, lesson, step, moves, version)
            VALUES (%s, %s, %s, '[]', 4)
        """, (owner, f"{lesson_id}:2", start + 1))
    current = get_lesson(lesson_id, laptop, store)
    assert current["step"] == start
    for index, question in enumerate(current["steps"][start:-1], start):
        with pytest.raises(HTTPException) as wrong:
            play_lesson(lesson_id, LessonAttempt(step=index, version=current["version"],
                                               answer=not question["answer"]), laptop, store)
        assert wrong.value.status_code == 422
        current = play_lesson(lesson_id, LessonAttempt(step=index, version=current["version"],
                                                       answer=question["answer"]), laptop, store)
        assert current["step"] == index + 1
        assert get_lesson(lesson_id, phone, store)["step"] == index + 1
    resumed = get_lesson(lesson_id, laptop, store)
    assert resumed["step"] == resumed["total"] - 1
    assert resumed["steps"][resumed["step"]]["kind"] == "conversion"


def test_revised_lesson_preserves_a_final_exercise_already_in_progress(learners):
    store, owner, laptop, _, _ = learners
    lesson_id = "wrong-bishop"
    lesson = lesson_content(lesson_id)
    moves = lesson["steps"][-1]["line"][:2]
    with store._connection() as execute:
        execute("""
            INSERT INTO lesson_checkpoints (user_id, lesson, step, moves, version)
            VALUES (%s, %s, %s, %s, 4)
        """, (owner, f"{lesson_id}:2", lesson["quiz_start"], json.dumps(moves)))
    current = get_lesson(lesson_id, laptop, store)
    assert current["step"] == lesson["total"] - 1
    assert current["moves"] == moves
    saved = play_lesson(
        lesson_id, LessonAttempt(step=current["step"], version=current["version"],
                                 moves=lesson["steps"][-1]["line"][:4]), laptop, store,
    )
    assert saved["step"] == current["step"]
    assert saved["moves"] == lesson["steps"][-1]["line"][:4]


def test_deflection_explores_the_rook_capture_and_a_forced_tactic():
    stages = lesson_content("deflection")["steps"]
    assert stages[1]["san"][:2] == ["Nc8+", "Rxc8"]
    assert any(reply["san"][:2] == ["Nc8+", "Bxc8"] for reply in stages[1]["replies"])
    choice = next(stage for stage in stages if stage["kind"] == "choice")
    board = chess.Board(choice["fen"])
    board.push_uci(choice["line"][0])
    assert [board.san(move) for move in board.legal_moves] == ["Bxf6"]
    assert choice["san"][-1] == "Rxf8#"


def test_queen_trade_exercises_follow_through_after_white_takes():
    prophylaxis = lesson_content("prophylaxis")["steps"][5]
    gambit = lesson_content("gambit-pawn")["steps"][-1]
    assert prophylaxis["san"][-2:] == ["Qxd8", "Nxd8"]
    assert gambit["san"][5:10] == ["Qxd8", "Bb4+", "Qd2", "Bxd2+", "Nxd2"]
    for stage in (prophylaxis, gambit):
        captured = stage["san"].index("Qxd8")
        assert stage["line"][captured] in stage["guidance"]
        assert not stage_complete(stage, stage["line"][:captured + 1])
        assert stage_complete(stage, stage["line"])
        board = chess.Board(stage["fen"])
        for uci in stage["line"]:
            board.push_uci(uci)
        assert not board.queens
    for piece in (chess.ROOK, chess.BISHOP, chess.KNIGHT, chess.PAWN):
        assert len(board.pieces(piece, chess.WHITE)) == len(board.pieces(piece, chess.BLACK))


def test_practice_checkpoint_can_restart_after_an_incomplete_line(learners):
    store, owner, laptop, phone, _ = learners
    lesson_id = "prophylaxis"
    stage = lesson_content(lesson_id)["steps"][5]
    saved = store.save_lesson_checkpoint(owner, lesson_id, 5, stage["line"][:4], 0)
    restarted = play_lesson(
        lesson_id, LessonAttempt(step=5, reset=True, version=saved["version"]), phone, store,
    )
    assert restarted["step"] == 5
    assert restarted["moves"] == []
    assert store.lesson_checkpoint(owner, lesson_id) == restarted


def test_passed_pawn_requires_mate_after_promotion_and_practice_accepts_alternatives():
    passed_pawn = lesson_content("passed-pawn")["steps"][-1]
    line = passed_pawn["line"]
    promotion = next(i for i, uci in enumerate(line) if len(uci) == 5)
    assert not stage_complete(passed_pawn, line[:promotion + 1])
    assert stage_complete(passed_pawn, line)
    other_mate = {**passed_pawn, "fen": "k7/p1K4P/7p/8/8/8/8/1R6 w - - 0 1"}
    assert not stage_complete(other_mate, ["h7h8n", "h6h5", "b1b8"])
    assert stage_complete({**other_mate, "goal": "mate"}, ["h7h8n", "h6h5", "b1b8"])
    end = lesson_content("forcing-moves")["steps"][-1]
    assert all(stage_complete(end, reply["line"]) for reply in end["replies"])


def fork_move() -> dict:
    return {
        "color": "white", "classification": {"label": "mistake"},
        "tactics": [{"concept_id": "fork", "action": "missing"}],
        "position_fen": "4k3/7q/8/3N4/8/8/8/4K3 w - - 0 1", "played_move": {"uci": "d5c3"},
        "best_move": {"uci": "d5f6"},
    }


def test_recommendations_count_games_and_only_show_legal_examples():
    move = fork_move()
    review = {"side": "white", "result": {"games": [{"moves": [move] * 3}]}}
    ranked = recommendations({"reviews": [review, {**review, "side": "black"}, review]})
    assert ranked == [{"id": "forcing-moves", "games": 2, "example": {
        "fen": move["position_fen"], "played": "Nc3", "best": "Nf6+",
        "played_uci": "d5c3", "best_uci": "d5f6",
    }}]


@pytest.fixture
def learners(tmp_path):
    store = AccountStore(tmp_path / "courses.sqlite")
    store.create("Learner", "one@example.test", "Learner-Password1", session_token="laptop", age_band="18plus")
    store.create("Other", "other@example.test", "Other-Password1", session_token="other", age_band="18plus")
    account = store.authenticate("Learner", "Learner-Password1")
    owner = account["id"]
    phone = store.start_session(owner, None, account["password_hash"])

    def session(token):
        return Request({"type": "http", "headers": [(b"cookie", f"chessplease_session={token}".encode())]})

    return store, owner, session("laptop"), session(phone), session("other")


def test_course_checkpoint_resumes_mid_exercise_and_rejects_stale_writes(learners):
    store, owner, laptop, phone, other = learners
    course_id = "passed-pawn"
    with store._connection() as execute:
        execute("INSERT INTO lesson_progress (user_id, lesson, step) VALUES (%s, %s, %s)", (owner, course_id, 2))
    library = lesson_library(laptop, include_personal=False, store=store)
    assert next(lesson for lesson in library["lessons"] if lesson["id"] == course_id)["previous_edition"]
    course = get_lesson(course_id, laptop, store)
    version = course["version"]
    for index, stage in enumerate(course["steps"]):
        if stage["kind"] == "conversion":
            break
        moves = []
        if stage["kind"] == "choice":
            moves = stage["line"][:1]
        if stage["kind"] == "practice":
            moves = stage["line"]
        previous = LessonAttempt(step=index, moves=moves, version=version)
        saved = play_lesson(course_id, previous, laptop, store)
        assert saved["step"] == index + 1
        assert play_lesson(course_id, previous, phone, store) == saved
        version = saved["version"]
    first_exchange = stage["line"][:2]
    progress = play_lesson(course_id, LessonAttempt(step=index, moves=first_exchange, version=version), laptop, store)
    assert get_lesson(course_id, phone, store)["moves"] == first_exchange
    assert get_lesson(course_id, other, store)["step"] == 0
    with pytest.raises(HTTPException) as stale:
        play_lesson(course_id, LessonAttempt(step=index, version=version, reset=True), phone, store)
    assert stale.value.status_code == 409
    with pytest.raises(HTTPException) as illegal:
        play_lesson(course_id, LessonAttempt(step=index, moves=[*first_exchange, "a1a8"], version=progress["version"]), phone, store)
    assert illegal.value.status_code == 422
    finished = play_lesson(course_id, LessonAttempt(step=index, moves=stage["line"], version=progress["version"]), phone, store)
    assert finished["step"] == course["total"]
    assert get_lesson(course_id, laptop, store)["moves"] == []


def test_report_deletion_is_scoped_and_cannot_be_undone_by_a_stale_device(learners):
    store, owner, laptop, phone, other = learners
    settings = PlayerSettings(
        platform="chesscom", chesscom_username="SameHandle", review_mode="rapid", training_modes=["rapid"],
    )
    rapid = "chesscom:samehandle:rapid"
    blitz = "chesscom:samehandle:blitz"
    for player in (owner, store.user_for_session("other")["id"]):
        store.update_player_settings(player, settings)
        store.save_coach_report(player, rapid, 2, b'{"date":2}')
    store.save_coach_report(owner, blitz, 2, b'{"date":2}')
    target = DeleteReport(platform="chesscom", username="SameHandle", mode="rapid", date=2)
    with pytest.raises(HTTPException) as changed:
        delete_coach_report(target.model_copy(update={"username": "Different"}), laptop, store)
    assert changed.value.status_code == 409
    delete_coach_report(target.model_copy(update={"date": 1}), laptop, store)
    assert get_coach_report(phone, store)["report"] == {"date": 2}
    for device in (laptop, phone):
        delete_coach_report(target, device, store)
    store.save_coach_report(owner, rapid, 2, b'{"date":2}')
    synced = get_coach_report(phone, store)
    assert synced["report"] is None
    assert sorted(item["date"] for item in synced["deleted"]) == [1, 2]
    assert get_coach_report(other, store) == {"report": {"date": 2}, "deleted": []}
    assert store.load_coach_report(owner, blitz) == {"date": 2}
    assert store.deleted_coach_reports(owner, "lichess:samehandle:rapid") == []
    store.save_coach_report(owner, rapid, 3, b'{"date":3}')
    assert get_coach_report(laptop, store)["report"] == {"date": 3}


def test_personal_coach_uses_only_the_owners_latest_report(learners):
    store, owner, laptop, phone, other = learners
    settings = PlayerSettings(
        platform="chesscom", chesscom_username="samehandle", review_mode="rapid", training_modes=["rapid"],
    )
    for user_id in (owner, store.user_for_session("other")["id"]):
        store.update_player_settings(user_id, settings)
    move = {**fork_move(), "centipawn_loss": 320}
    review = {"pgn": "1. e4 *", "side": "white", "result": {"games": [{"moves": [move] * 3}]}}
    report = {"mode": "rapid", "date": 1800000000000, "totalGames": 1, "reviews": [review]}
    store.save_coach_report(owner, "chesscom:samehandle:rapid", report["date"], json.dumps(report).encode())
    plan = get_personal_coach(laptop, store)
    assert plan == get_personal_coach(phone, store)
    assert plan["games"] == 1
    assert plan["priorities"][0]["games"] == 1
    assert plan["priorities"][0]["lesson"]["id"] == "forcing-moves"
    assert plan["priorities"][0]["example"]["best"] == "Nf6+"
    assert get_personal_coach(other, store)["priorities"] == []


def test_personal_coach_explains_a_saved_move_and_its_legal_reply_separately(learners):
    store, owner, laptop, _, _ = learners
    store.update_player_settings(owner, PlayerSettings(
        platform="chesscom", chesscom_username="samehandle", review_mode="rapid", training_modes=["rapid"],
    ))
    board = chess.Board("3r4/p4k1p/5p1B/2b2p2/8/5KPP/PP3P2/4R3 w - - 0 27")
    move = {
        "color": "white", "position_fen": board.fen(), "centipawn_loss": 150,
        "classification": {"label": "mistake", "reason": "This is the old explanation."},
        "played_move": {"uci": "f3f4"}, "best_move": {"uci": "h6f4"},
        "played_evaluation": {"type": "cp", "centipawns": -140},
        "best_evaluation": {"type": "cp", "centipawns": 10},
        "played_move_variation": {"uci": ["f3f4", "d8d2", "f4f3", "d2f2", "a1a8"]},
    }
    report = {"mode": "rapid", "date": 1800000000000, "totalGames": 1, "reviews": [
        {"pgn": "", "side": "white", "result": {"games": [{"moves": [move]}]}},
    ]}
    store.save_coach_report(owner, "chesscom:samehandle:rapid", report["date"], json.dumps(report).encode())
    example = get_personal_coach(laptop, store)["priorities"][0]["example"]
    assert example["lines"] == [["f3f4", "d8d2", "f4f3", "d2f2"], ["h6f4"]]
    assert example["line_san"][0] == ["Kf4", "Rd2", "Kf3", "Rxf2#"]
    assert example["played_note"] == "Black can start with Rd2 and later take your pawn on f2."
    assert example["best_note"].startswith("Moves the bishop to f4")
    assert example["reply"] == "Rd2" and example["reply_uci"] == "d8d2"


def test_feed_publishing_requires_a_configured_signed_in_account(tmp_path, monkeypatch):
    store = AccountStore(tmp_path / "feed.sqlite")
    store.create("Owner", "owner@example.test", "Owner-Password1", session_token="owner", age_band="18plus")
    store.create("Member", "reader@example.test", "Member-Password1", session_token="member", age_band="18plus")
    monkeypatch.setenv("CHESSPLEASE_FEED_OWNERS", "owner")
    post = Announcement(title="Welcome", body="Try the daily lesson.")
    for cookie in (b"", b"chessplease_session=member"):
        request = Request({"type": "http", "headers": [(b"cookie", cookie)]})
        with pytest.raises(HTTPException) as error:
            publish_announcement(post, request, store)
        assert error.value.status_code == 403
    owner = Request({"type": "http", "headers": [(b"cookie", b"chessplease_session=owner")]})
    published = publish_announcement(post, owner, store)
    assert store.announcements(None) == [published]
    assert store.announcements(published["id"]) == []


@pytest.mark.parametrize("slug", ["knight-forks", "smothered-mate", "skewer", "ladder-mate", "two-knights",
                                 "back-rank", "discovered-attack", "reti-study", "queens-gambit-accepted",
                                 "anastasia-mate", "evergreen-game", "shilling-trap"])
def test_pattern_lesson_can_be_completed_across_devices(learners, slug):
    store, owner, laptop, phone, _ = learners
    current = get_lesson(slug, laptop, store)
    for index, stage in enumerate(order_lesson_steps(lesson_content(slug), owner)):
        moves = []
        if stage["kind"] == "choice":
            moves = stage["line"][:1]
        if stage["kind"] == "practice":
            moves = stage["line"]
        attempt = LessonAttempt(step=index, version=current["version"], moves=moves, answer=stage.get("answer"))
        current = play_lesson(slug, attempt, phone if index % 2 else laptop, store)
        assert current["step"] == index + 1
    resumed = get_lesson(slug, phone, store)
    assert resumed["step"] == resumed["total"]


def test_coach_drills_prioritize_distinct_legal_positions_and_a_recurring_pattern():
    reviews = []
    for number, (rank, loss) in enumerate([("8", 100), ("P7", 300), ("P7", 280), ("1P6", 200),
                                            ("2P5", 50), ("?", 490)]):
        move = {**fork_move(), "centipawn_loss": loss,
                "position_fen": f"4k3/7q/8/3N4/8/8/{rank}/4K3 w - - 0 {number + 1}"}
        reviews.append({"pgn": str(number), "side": "white", "result": {"games": [{"moves": [move] * 2}]}})
    priority = build_coach_plan({"reviews": [*reviews, reviews[0]]})["priorities"][0]
    assert priority["games"] == len(reviews)
    assert priority["example"] == priority["drills"][0]
    assert priority["lesson"]["id"] == "knight-forks"
    assert [drill["fen"].split("/")[6] for drill in priority["drills"]] == ["P7", "1P6", "8"]
    for drill in priority["drills"]:
        board = chess.Board(drill["fen"])
        assert set(drill["legal_moves"]) == {move.uci() for move in board.legal_moves}
        assert drill["best_uci"] in drill["legal_moves"]


def test_coach_skips_mismatched_turns_and_keeps_black_moves():
    move = {**fork_move(), "color": "black"}
    invalid = {"side": "black", "result": {"games": [{"moves": [move]}]}}
    black = {**move, "position_fen": chess.Board(move["position_fen"]).mirror().fen(),
             "played_move": {"uci": "d4c6"}, "best_move": {"uci": "d4f3"}}
    valid = {"side": "black", "result": {"games": [{"moves": [black]}]}}
    priority = build_coach_plan({"reviews": [invalid, valid]})["priorities"][0]
    assert [item["best"] for item in priority["drills"]] == ["Nf3+"]
    assert priority["lesson"]["id"] == "forcing-moves"


@pytest.mark.parametrize("slug", ["back-rank", "anastasia-mate"])
def test_three_move_mates_allow_only_the_authored_defenses(slug):
    final = lesson_content(slug)["steps"][-1]
    board = chess.Board(final["fen"])
    for i, uci in enumerate(final["line"]):
        if i % 2:
            assert board.is_check()
            assert [move.uci() for move in board.legal_moves] == [uci]
        board.push_uci(uci)
    assert board.is_checkmate()


def test_reti_study_draws_by_catching_the_pawn():
    final = lesson_content("reti-study")["steps"][-1]
    board = chess.Board(final["fen"])
    for uci in final["line"]:
        board.push_uci(uci)
    assert board.is_insufficient_material()


@pytest.mark.parametrize(("slug", "concept", "played"), [
    ("back-rank", "back_rank_weakness", "e1d1"),
    ("discovered-attack", "discovered_attack", "d6e5"),
])
def test_coach_links_repeated_missed_patterns_to_their_lessons(slug, concept, played):
    reviews = []
    for stage in lesson_content(slug)["steps"]:
        if stage["kind"] != "practice":
            continue
        board = chess.Board(stage["fen"])
        side = "white" if board.turn else "black"
        move = {
            "color": side, "position_fen": board.fen(), "classification": {"label": "mistake"},
            "tactics": [{"concept_id": concept, "action": "missing"}],
            "played_move": {"uci": played}, "best_move": {"uci": stage["line"][0]},
        }
        reviews.append({"side": side, "result": {"games": [{"moves": [move]}]}})
    plan = build_coach_plan({"reviews": reviews})
    assert plan["priorities"][0]["lesson"]["id"] == slug


def test_lesson_practice_positions_are_unique():
    positions = set()
    for lesson in catalog().values():
        for stage in lesson["steps"]:
            if stage["kind"] in ("practice", "conversion"):
                key = chess.Board(stage["fen"]).fen().rsplit(" ", 2)[0]
                assert key not in positions
                positions.add(key)


def test_daily_solution_retires_matching_lesson_only_for_that_account(learners, monkeypatch):
    from chessplease import accounts
    from fastapi import Response

    store, owner, laptop, phone, other = learners
    slug = "deflection"
    step = len(catalog()[slug]["steps"]) - 1
    fen = catalog()[slug]["steps"][step]["fen"]
    key = fen.rsplit(" ", 2)[0]
    puzzle = next(p for p in accounts._featured_catalog() if p["fen"].rsplit(" ", 2)[0] == key)
    day = accounts._featured_today()[0]
    monkeypatch.setattr(accounts, "_featured_today", lambda *args: (day, puzzle))
    current = store.save_lesson_checkpoint(owner, slug, step, [], 0)
    skip = LessonAttempt(step=step, version=current["version"], skip_solved=True)
    with pytest.raises(HTTPException) as error:
        play_lesson(slug, skip, laptop, store)
    assert error.value.status_code == 422
    for index, move in enumerate(puzzle["line"][::2]):
        attempt = accounts.FeaturedMove(day=day, position=key, step=index, uci=move["uci"])
        result = accounts.play_featured(attempt, phone, store)
    assert result["solved"]
    assert store.puzzle_progress(owner)["rating"] is None
    assert accounts.featured_puzzle(laptop, Response(), store)["solved"]
    assert get_lesson(slug, laptop, store)["steps"][step]["already_solved"]
    assert not get_lesson(slug, other, store)["steps"][step].get("already_solved")
    assert play_lesson(slug, skip, laptop, store)["step"] == step + 1
    assert store.featured_choice(owner, "2031-03-01", puzzle) != puzzle


def test_lesson_replaces_an_open_daily_and_finished_decks_stay_empty(learners, monkeypatch):
    from chessplease import accounts

    store, owner, laptop, phone, _ = learners
    slug = "clearance-double-check"
    lesson = catalog()[slug]
    stage = lesson["steps"][-1]
    key = stage["fen"].rsplit(" ", 2)[0]
    puzzles = accounts._featured_catalog()
    daily = next(p for p in puzzles if p["fen"].rsplit(" ", 2)[0] == key)
    day = accounts._featured_today()[0]
    assert store.featured_choice(owner, day, daily) == daily
    store.advance_featured(owner, day, 0, False)
    step = len(lesson["steps"]) - 1
    current = store.save_lesson_checkpoint(owner, slug, step, [], 0)
    play_lesson(slug, LessonAttempt(step=step, moves=stage["line"], version=current["version"]), phone, store)
    monkeypatch.setattr(accounts, "daily_lesson", lambda today: slug)
    assert lesson_library(laptop, store=store)["daily"] != slug
    assert key in store.puzzle_progress(owner)["seen"]
    assert store.featured_choice(owner, day, daily) != daily
    assert store.featured_progress(owner, day)["step"] == 0
    for puzzle in puzzles:
        store.save_solution(owner, puzzle["fen"].rsplit(" ", 2)[0])
    assert store.featured_choice(owner, day, daily) is None


def test_unrated_drill_ids_ignore_move_counters_and_survive_reload(learners):
    from chessplease import accounts

    store, owner, laptop, phone, other = learners
    move = fork_move()
    key = move["position_fen"].rsplit(" ", 2)[0]
    report = {"reviews": [{"side": "white", "result": {"games": [{"moves": [move]}]}}]}
    assert build_coach_plan(report)["priorities"][0]["drills"]
    for clock in ("0 1", "42 70"):
        saved = accounts.complete_practice(accounts.PracticeSolution(fen=f"{key} {clock}"), phone, store)
        assert saved["position"] == key
    assert accounts.puzzle_progress(laptop, store)["seen"] == [key]
    assert accounts.puzzle_progress(other, store)["seen"] == []
    assert not build_coach_plan(report, store.solved_positions(owner))["priorities"][0]["drills"]
    with pytest.raises(HTTPException):
        accounts.complete_practice(accounts.PracticeSolution(fen="invalid"), phone, store)


@pytest.mark.parametrize("slug", ["evergreen-game", "shilling-trap"])
def test_classic_lesson_replays_the_given_defense_to_mate(slug):
    final = lesson_content(slug)["steps"][-1]
    board = chess.Board(final["fen"])
    for move in final["line"]:
        board.push_uci(move)
    assert board.is_checkmate()


def test_updated_warmup_keeps_the_remaining_saved_moves(learners):
    store, owner, laptop, _, _ = learners
    previous = ["a2a4", "c7c6", "a4b5", "c6b5", "d1f3", "d8c7"]
    store.save_lesson_checkpoint(owner, "gambit-pawn", 3, previous, 0)
    resumed = get_lesson("gambit-pawn", laptop, store)
    assert resumed["moves"] == previous[-2:]
    assert resumed["steps"][3]["line"][:2] == resumed["moves"]


def test_coach_setup_follows_account_and_can_be_changed(learners):
    from chessplease.accounts import CoachingPreferences, get_player_settings, save_coaching_preferences

    store, _, laptop, phone, other = learners
    assert get_player_settings(laptop, store)["coaching"] is None
    for rating in ("new", "1200-1599"):
        choice = CoachingPreferences(rating_range=rating, play_style="learning")
        save_coaching_preferences(choice, laptop, store)
        assert get_player_settings(phone, store)["coaching"] == choice.model_dump()
        assert get_player_settings(other, store)["coaching"] is None
    with pytest.raises(ValueError):
        CoachingPreferences(rating_range="unknown", play_style="learning")


def test_linked_coach_setup_uses_owners_preferred_mode(learners, monkeypatch):
    from chessplease.accounts import CoachingPreferences, get_preferred_rating, save_coaching_preferences
    from chessplease import recent_games

    store, owner, laptop, phone, other = learners
    linked = CoachingPreferences(rating_range="linked", play_style="balanced")
    with pytest.raises(HTTPException) as error:
        save_coaching_preferences(linked, other, store)
    assert error.value.status_code == 422
    store.update_player_settings(owner, PlayerSettings(
        platform="lichess", lichess_username="Example", review_mode="blitz", training_modes=[],
    ))
    save_coaching_preferences(linked, laptop, store)

    def rating(lookup):
        assert (lookup.platform, lookup.username, lookup.mode) == ("lichess", "Example", "blitz")
        return 950

    monkeypatch.setattr(recent_games, "preferred_rating", rating)
    assert get_preferred_rating(phone, store) == {"rating": 950}
    assert get_preferred_rating(other, store) == {"rating": None}


def test_guide_completion_is_account_scoped_and_repeatable(learners):
    from chessplease.accounts import complete_guide, get_player_settings

    store, _, laptop, phone, other = learners
    assert not get_player_settings(laptop, store)["guide_seen"]
    complete_guide(laptop, store)
    complete_guide(laptop, store)
    assert get_player_settings(phone, store)["guide_seen"]
    assert not get_player_settings(other, store)["guide_seen"]


def test_spaced_recall_syncs_and_prevents_skipping_moves(learners):
    from chessplease.accounts import StudyResult, save_study, study_progress
    store, _, laptop, phone, other = learners
    key = "english-repertoire-2"
    missed = StudyResult(key=key, version=0, moves=["d2d4", "e6c4"], assisted=True)
    result = save_study(missed, laptop, store)
    assert result["miss"] == 2 and result["level"] == 0
    assert study_progress(phone, store)[key]["due"] == result["due"]
    assert study_progress(other, store) == {}
    with pytest.raises(HTTPException) as stale:
        save_study(missed, laptop, store)
    assert stale.value.status_code == 409
    with pytest.raises(HTTPException) as incomplete:
        save_study(StudyResult(key=key, version=1, moves=["d2d4"]), laptop, store)
    assert incomplete.value.status_code == 422
    answer = ["d2d4", "e6c4", "d4c5", "e8g8", "c5d6", "c7d6", "b2b3"]
    learned = save_study(StudyResult(key=key, version=1, moves=answer), phone, store)
    assert learned["level"] == 1 and learned["miss"] == -1


def test_mastery_requires_a_finished_unassisted_game(learners):
    from chessplease.accounts import StudyResult, save_study
    store, _, laptop, _, _ = learners
    key = "bishop-endings-1"
    for moves, assisted in [([], False), (["b3c2"], True), (["b3b8"], False)]:
        with pytest.raises(HTTPException) as invalid:
            save_study(StudyResult(key=key, version=0, moves=moves, assisted=assisted), laptop, store)
        assert invalid.value.status_code == 422
    result = save_study(StudyResult(key=key, version=0, moves=["b3c2"]), laptop, store)
    assert result["level"] == 1
