import pytest
from fastapi import HTTPException

from chessplease import accounts

PASSWORD = "example test password"


def test_account_and_session_survive_reopening_the_database(tmp_path):
    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("GameFriend", "friend@example.test", PASSWORD)
    user = store.authenticate("GAMEFRIEND", PASSWORD)
    token = store.start_session(user["id"], None, user["password_hash"])

    reopened = accounts.AccountStore(path)
    assert reopened.authenticate("FRIEND@example.test", PASSWORD)["id"] == user["id"]
    assert reopened.username_for_session(token) == "GameFriend"
    assert PASSWORD.encode() not in path.read_bytes()
    assert token.encode() not in path.read_bytes()

    replacement = reopened.start_session(user["id"], token, user["password_hash"])
    assert reopened.username_for_session(token) is None
    reopened.end_session(replacement)
    assert store.username_for_session(replacement) is None


def test_unique_identifiers_and_invalid_credentials(tmp_path):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("GameFriend", "friend@example.test", PASSWORD)
    for username, email in (
        ("gamefriend", "other@example.test"),
        ("Different", "FRIEND@example.test"),
    ):
        with pytest.raises(HTTPException) as rejected:
            store.create(username, email, PASSWORD)
        assert rejected.value.status_code == 409

    for identifier in ("GameFriend", "missing"):
        with pytest.raises(HTTPException) as rejected:
            store.authenticate(identifier, "incorrect password")
        assert rejected.value.status_code == 401
        assert rejected.value.detail == "Username, email, or password is incorrect."


def test_attempt_limit_and_expired_session(tmp_path, monkeypatch):
    clock = 0
    monkeypatch.setattr(accounts.time, "time", lambda: clock)
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("GameFriend", "friend@example.test", PASSWORD)
    user = store.authenticate("GameFriend", PASSWORD)
    token = store.start_session(user["id"], None, user["password_hash"])
    for _ in range(12):
        store.check_attempt("127.0.0.1")
    with pytest.raises(HTTPException) as rejected:
        store.check_attempt("127.0.0.1")
    assert rejected.value.status_code == 429

    clock += 7 * 24 * 60 * 60
    assert store.username_for_session(token) is None
    store.check_attempt("127.0.0.1")


def test_password_reset_expires_and_revokes_existing_credentials(tmp_path, monkeypatch):
    now = 100
    monkeypatch.setattr(accounts.time, "time", lambda: now)
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("GameFriend", "friend@example.test", PASSWORD)
    user = store.authenticate("GameFriend", PASSWORD)
    session = store.start_session(user["id"], None, user["password_hash"])
    assert store.issue_password_reset("missing@example.test") is None
    expired = store.issue_password_reset("friend@example.test")
    assert store.issue_password_reset("friend@example.test") is None
    now += 1800
    assert not store.reset_password(expired, "Fresh123!")
    token = store.issue_password_reset("friend@example.test")
    assert store.reset_password(token, "Fresh123!")
    assert not store.reset_password(token, "Other123!")
    assert store.username_for_session(session) is None
    with pytest.raises(HTTPException):
        store.authenticate("GameFriend", PASSWORD)
    with pytest.raises(HTTPException):
        store.start_session(user["id"], None, user["password_hash"])
    assert store.authenticate("GameFriend", "Fresh123!")["id"] == user["id"]


def test_linked_username_allows_one_correction(tmp_path):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("GameFriend", "friend@example.test", PASSWORD)
    user_id = store.authenticate("GameFriend", PASSWORD)["id"]
    assert store.link_chesscom(user_id, "typo")["corrections"] == 0
    assert store.link_chesscom(user_id, "TYpo")["corrections"] == 0
    assert store.link_chesscom(user_id, "corrected")["corrections"] == 1
    with pytest.raises(HTTPException) as error:
        store.link_chesscom(user_id, "another")
    assert error.value.status_code == 409
    assert store.chesscom_profile(user_id)["username"] == "corrected"


def test_saved_game_changes_copies_and_deletion_are_account_scoped(tmp_path):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("Owner", "owner@example.test", PASSWORD)
    store.create("Other", "other@example.test", PASSWORD)
    owner = store.authenticate("Owner", PASSWORD)["id"]
    other = store.authenticate("Other", PASSWORD)["id"]
    game = store.save_game(owner, "position", None, "white")
    store.change_saved_game(owner, game, title="Knight sacrifice")
    duplicate = store.save_game(owner, "position", None, "white", copy=True)
    assert duplicate != game
    store.save_game(owner, "edited position", None, "black", game_id=game)
    assert store.load_game(owner, game)["title"] == "Knight sacrifice"
    assert store.load_game(owner, duplicate)["pgn"] == "position"
    for delete in (False, True):
        with pytest.raises(HTTPException) as error:
            store.change_saved_game(other, game, title="Other", delete=delete)
        assert error.value.status_code == 404
    store.change_saved_game(owner, game, delete=True)
    assert store.load_game(owner, game) is None


def test_saved_collections_survive_reopening_and_are_account_scoped(tmp_path):
    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("Owner", "owner@example.test", PASSWORD)
    store.create("Other", "other@example.test", PASSWORD)
    owner = store.authenticate("Owner", PASSWORD)["id"]
    other = store.authenticate("Other", PASSWORD)["id"]
    game = store.save_game(owner, "position", None, "white")
    name = "12/5/26 John H Shary Tournament"
    store.set_collection(owner, game, name)
    with pytest.raises(HTTPException) as error:
        store.set_collection(other, game, None)
    assert error.value.status_code == 404

    reopened = accounts.AccountStore(path)
    assert reopened.list_collections(owner) == [{"name": name, "count": 1}]
    assert reopened.list_collections(other) == []
    assert [item["id"] for item in reopened.list_games(owner, collection=name)] == [game]
    assert reopened.list_games(other, collection=name) == []
    reopened.set_collection(owner, game, None)
    assert reopened.list_collections(owner) == []


def test_coach_report_survives_reopen_and_is_private(tmp_path):
    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("First", "first@example.test", PASSWORD)
    store.create("Second", "second@example.test", PASSWORD)
    first = store.authenticate("First", PASSWORD)["id"]
    second = store.authenticate("Second", PASSWORD)["id"]
    source = "chesscom:sample:rapid"
    store.save_coach_report(first, source, 2, b'{"date":2}')
    store.save_coach_report(first, source, 1, b'{"date":1}')
    reopened = accounts.AccountStore(path)
    assert reopened.load_coach_report(first, source) == {"date": 2}
    assert reopened.load_coach_report(second, source) is None
    assert reopened.load_coach_report(first, "chesscom:sample:blitz") is None


def test_existing_account_policy_is_persisted_and_underage_accounts_stay_restricted(tmp_path):
    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("Existing", "existing@example.test", PASSWORD, session_token="test-session")
    user = store.user_for_session("test-session")
    assert accounts._policy_status(user) == "required"

    store.accept_policy(user["id"], "13to17")
    assert accounts._policy_status(accounts.AccountStore(path).user_for_session("test-session")) == "ready"
    store.create("Restricted", "restricted@example.test", PASSWORD, session_token="other-session")
    restricted = store.user_for_session("other-session")
    store.accept_policy(restricted["id"], "under13")
    store.accept_policy(restricted["id"], "18plus")
    assert accounts._policy_status(store.user_for_session("other-session")) == "restricted"


def test_puzzle_rating_and_streak_persist_without_double_scoring(tmp_path):
    from datetime import UTC, datetime

    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("Player", "player@example.test", PASSWORD, session_token="puzzle-session", age_band="18plus")
    player = store.user_for_session("puzzle-session")
    user_id = player["id"]
    fen = "5k2/7q/8/4N3/8/8/5P2/6K1 w - - 0 1"
    attempt = accounts.PuzzleAttempt(fen=fen, seed=1600, difficulty=1600, clean=False, solved=False)
    assert store.record_puzzle(user_id, "first", attempt) == {"rating": 1584, "change": -16}
    solved = attempt.model_copy(update={"clean": True, "solved": True, "daily": datetime.now(UTC).date().isoformat()})
    assert store.record_puzzle(user_id, "first", solved) == {"rating": 1584, "change": 0}
    assert store.record_puzzle(user_id, "second", solved)["change"] > 0
    skipped = attempt.model_copy(update={"clean": None})
    assert store.record_puzzle(user_id, "third", skipped)["change"] == 0
    reopened = accounts.AccountStore(path).puzzle_progress(user_id)
    assert set(reopened["seen"]) == {"first", "second", "third"}
    assert reopened["streak"] == 1


def test_personal_settings_password_and_email_change(tmp_path):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("Tester", "old@example.test", PASSWORD, session_token="current-session")
    person = store.authenticate("Tester", PASSWORD)
    owner = person["id"]
    other_token = store.start_session(owner, None, person["password_hash"])
    reset = store.issue_password_reset("old@example.test")
    with pytest.raises(HTTPException) as rejected:
        store.update_personal_profile(owner, "new@example.test", "Player", "wrong", "", "current-session")
    assert rejected.value.status_code == 403
    assert store.personal_profile(owner) == {"email": "old@example.test", "display_name": ""}
    store.update_personal_profile(owner, "old@example.test", "Knight", "", "", "current-session")
    assert store.personal_profile(owner)["display_name"] == "Knight"
    store.update_personal_profile(owner, "new@example.test", "Player", PASSWORD, "Updated8!", "current-session")
    assert store.authenticate("new@example.test", "Updated8!")["id"] == owner
    assert store.username_for_session("current-session") == "Tester"
    assert store.username_for_session(other_token) is None
    assert not store.reset_password(reset, "Changed8!")


@pytest.mark.parametrize(("outcome", "difficulty", "expected"), [
    ("best", 1500, 16), ("excellent", 1500, 11), ("good", 1500, 7),
    ("hint", 1300, 0), ("hint", 1500, 1), ("hint", 1700, 2),
    ("miss", 1500, -16), ("skip", 1500, 0),
])
def test_tiered_puzzle_rating(tmp_path, outcome, difficulty, expected):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    store.create("Tester", "rated@example.test", PASSWORD, session_token="puzzle-session")
    owner = store.user_for_session("puzzle-session")["id"]
    attempt = accounts.PuzzleAttempt(fen="unused", seed=1500, difficulty=difficulty, outcome=outcome,
                                     solved=outcome in {"best", "excellent", "good", "hint"})
    assert store.record_puzzle(owner, "test", attempt)["change"] == expected
    assert store.record_puzzle(owner, "test", attempt)["change"] == 0


def test_featured_puzzle_progress_is_persistent_and_unrated(tmp_path):
    from datetime import UTC, datetime

    path = tmp_path / "accounts.sqlite3"
    store = accounts.AccountStore(path)
    store.create("Player", "featured@example.test", PASSWORD, session_token="active")
    owner = store.user_for_session("active")["id"]
    day = datetime.now(UTC).date().isoformat()
    assert store.advance_featured(owner, day, 0, False) == {"step": 1, "solved": False}
    reopened = accounts.AccountStore(path)
    assert reopened.featured_progress(owner, day) == {"step": 1, "solved": False}
    assert reopened.advance_featured(owner, day, 0, False) == {"step": 1, "solved": False}
    assert reopened.advance_featured(owner, day, 1, True) == {"step": 2, "solved": True}
    key = " ".join(accounts._featured_today()[1]["fen"].split()[:4])
    assert store.puzzle_progress(owner) == {"rating": None, "seen": [key], "streak": 0, "featured_streak": 1}


def test_waitlist_only_counts_new_addresses(tmp_path):
    store = accounts.AccountStore(tmp_path / "accounts.sqlite3")
    assert store.join_waitlist("new@example.test")
    assert not store.join_waitlist("new@example.test")
    assert store.join_waitlist("another@example.test")


def test_preview_keeps_only_known_campaign_sources():
    from chessplease.beta import preview, waitlist

    assert b'href="/preview?utm_source=tiktok"' in waitlist("TikTok").body
    assert b'href="/waitlist?utm_source=youtube#join"' in preview("youtube").body
    assert b'href="/waitlist#join"' in preview().body
    assert b'href="/waitlist?utm_source=other#join"' in preview('unknown"').body
