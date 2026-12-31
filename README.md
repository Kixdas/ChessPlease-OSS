# ChessPlease

[![Tests](https://github.com/Kixdas/ChessPlease-OSS/actions/workflows/tests.yml/badge.svg)](https://github.com/Kixdas/ChessPlease-OSS/actions/workflows/tests.yml)

**Find the turning point in a chess game, understand the tactic and practice it on the board.**

[Explore the live demo](https://chessplease.org/preview#review) · [Run locally](#install) · [Contribute](CONTRIBUTING.md) · [Good first issues](https://github.com/Kixdas/ChessPlease-OSS/labels/good%20first%20issue)

The demo uses sample positions and needs no account. It is read-only. Run the app locally to analyze your own games.

## Review a game

Why might moving a pawn to h6 lose a rook? Step through the [sample review](https://chessplease.org/preview#review) and look for the knight fork on f7. ChessPlease uses Stockfish to evaluate moves and checks the lines with chess rules before explaining them.

![Sample game review showing the board and explanation of the knight fork](docs/review.png)

## Practice the idea

In the [Greek Gift lesson](https://chessplease.org/preview#lessons), look for a way to bring the queen and knight into the attack before sacrificing a bishop. The full app lets you compare moves, try alternatives and play out endings against Stockfish.

![Greek Gift lesson showing the attacking pieces and the bishop sacrifice](docs/lessons.png)

- **Analyze** a PGN or FEN, replay variations and retry mistakes.
- **Train** with opening trees, spaced recall, endgame challenges and a practice bot.
- **Track progress** with saved games, reports and personalized recommendations when accounts are enabled.

## Help improve ChessPlease

Try [a starter issue](https://github.com/Kixdas/ChessPlease-OSS/labels/good%20first%20issue), report a confusing explanation with an anonymous position or suggest a better lesson. The [contribution guide](CONTRIBUTING.md) covers setup, tests and pull requests.

## License and distribution

Copyright 2026 ChessPlease contributors. Original ChessPlease code is free software under the [GNU General Public License](LICENSE), version 3 or any later version, without warranty.

Bundled components retain their own terms. In backend/src/chessplease/static, see stockfish/SOURCE.txt and Copying.txt for Stockfish.js (GPLv3), pieces/cburnett/README.txt for the chess pieces (GPLv2 or later), and the BSD license header in chess-rules-1.4.0.js. The [opening data](backend/src/chessplease/data/OPENING-BOOK.md) is CC0.

This is an independent source snapshot. Before hosting accounts, configure your own secrets outside Git, provide a monitored support address and adapt the terms and privacy pages to your deployment. Never include user data, credentials or account databases in commits or issue reports.

## Game and position analysis

The backend reads one or more games from a PGN file, asks Stockfish for the best move and played-move evaluation at each position, and reports principal variations, centipawn loss, and forced mate information. The local review page accepts PGN games and standalone FEN positions.

### Requirements

- Python 3.12
- Stockfish 19 or a compatible UCI chess engine available as `stockfish` on `PATH`
- FastAPI and Uvicorn (installed with the backend package)
- macOS or Ubuntu

### Install

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
```

Set `CHESSPLEASE_ENGINE` to the engine executable path if Stockfish is not on `PATH`.

### Open the local page

From `backend/`, start the server:

```bash
python -m uvicorn chessplease.api:app --reload --reload-dir src --host 127.0.0.1 --port 8000
```

Open the [ChessPlease homepage](http://127.0.0.1:8000/) and choose **Open game review**, or go straight to [Game review](http://127.0.0.1:8000/review). Use **Import PGN or FEN** to review your own game, open a standalone board, or analyze the prefilled **Legal’s Mate** demo. Click any game move to see its explanation. Underlined terms open definitions and can highlight the board when the matching position is displayed.

The gear opens **Review settings**. It saves display and learning preferences in this browser. Engine lines, definitions, variation previews, best arrows, and critical navigation start enabled. **Find the better move** and **Threat visualization** start off. Use **Apply & reanalyze** to apply new engine settings. When reanalyzing a loaded game, the review returns to the same recorded move.

Hover or focus an engine line move to preview its board. Click it to explore on the main board, or tap again on touch screens. Use **← / →** to step through the game or variation. You can also move a piece to start an exploration. **Close variation** or **Return to game** restores your review position.

Open **Coaching summary** for highlights from the recorded game. If you turn on **Find the better move**, significant mistakes and misses offer a retry with **Skip** and **Reveal solution** controls. Sufficiently strong alternatives are accepted. Threat visualization shows at most one verified immediate opportunity, with a red arrow and red square markers.

Move grades use Stockfish scores and the bundled [opening catalog](backend/src/chessplease/data/OPENING-BOOK.md). The short live search can give different scores or grades from a deeper game review. See the [detector coverage](docs/tactics.md) for what the tactical explanations can prove. Press `Ctrl+C` in the server terminal to stop it.

The API is available at `POST /api/analyze`, `POST /api/position/evaluate`, and [interactive API docs](http://127.0.0.1:8000/docs).

### Try accounts locally

From `backend/`, start the server with an explicit database path to enable sign-up and sign-in.

```bash
CHESSPLEASE_ACCOUNTS_DB="$HOME/.local/share/chessplease/accounts.sqlite3" \
  python -m uvicorn chessplease.api:app --host 127.0.0.1 --port 8000
```

Accounts persist in that SQLite file across server restarts. Use a directory outside the repository and the static files directory.

### Use Neon Postgres for accounts

From the repository root, connect the Neon CLI to your project and run `neon deploy` to fetch the branch environment. Install the app in a Python 3.12 virtual environment, then build and run it.

```bash
python -m pip install -e './backend[dev]'
npm run build
python -m uvicorn chessplease.api:app --env-file .env.local --host 127.0.0.1 --port 8000
```

Pass `--env-file .env` if the CLI wrote that file. On Render, set `DATABASE_URL` to Neon’s pooled Postgres connection string in the service’s Environment settings. Set `DATABASE_URL_UNPOOLED` to the direct connection string for startup schema setup. A single direct `DATABASE_URL` also supports both steps. Keep both values out of Git and the browser. When configured, Postgres takes precedence over the local SQLite path.

### Enable password reset email

In the hosting service's Environment settings, set `CHESSPLEASE_PUBLIC_URL` to the HTTPS origin of ChessPlease, `CHESSPLEASE_RESET_FROM` to a sender authorized in Resend, and `RESEND_API_KEY` to a Resend sending key. Keep the key private. The **Forgot password?** link appears when these settings are present. In Resend test mode, the default sender can only deliver to the email address associated with the Resend account.

### Enable Feed publishing

Set `CHESSPLEASE_FEED_OWNERS` in Render to the existing ChessPlease sign-in username of each publisher, separated by commas. Those accounts can publish ChessPlease announcements from **Feed** after the deploy. Visitors can read published announcements.

### Enable the private beta

Set `CHESSPLEASE_WAITLIST_ONLY=1` and set `CHESSPLEASE_BETA_PASSWORD` in Render to the shared beta password. Visitors without beta access are redirected to `/waitlist`. Waitlist signups are stored in the database's `waitlist` table. Remove the flag or set it to `0` to reopen the site.

### Analyze a game in the terminal

From `backend/`:

```bash
python -m chessplease analyze ../examples/quick_mate.pgn --depth 14
```

JSON is printed to the terminal. Save it to a file with `--output analysis.json`. Use `--time 0.5` or `--nodes 50000` in place of `--depth 14` to choose a different search limit. Engine resource use is configurable with `--threads` and `--hash-mb`.

The `analyze` command accepts a PGN path or `-` to read PGN from standard input. Multiple games in one file are analyzed in order. Invalid PGN moves stop the run with an error instead of returning a partial analysis.

### JSON outline

The top-level object contains a schema version, engine identity and settings, and a `games` array. Each game preserves its PGN headers and contains one `moves` entry per ply. Move entries include the position FEN, played and best moves in SAN and UCI, the principal variation in both forms, evaluations from the mover's point of view, centipawn loss when both scores are centipawn scores, and mate comparison fields when a forced mate is found.

Centipawn loss is `max(0, best centipawn score - played centipawn score)` for the side that moved. It is `null` when either score is a mate score; mate information is reported separately rather than being disguised as centipawns.

### Tests

```bash
cd backend
python -m pytest
node --test tests/*.test.mjs
python -m pip wheel --no-deps --wheel-dir dist .
```

The tests include deterministic engine fixtures and a real Stockfish Legal’s Mate regression. The wheel includes the static browser modules, sample, and opening data. There is no separate frontend compiler.

## Project layout

```text
backend/
  pyproject.toml
  src/chessplease/
  tests/
docs/architecture.md
examples/quick_mate.pgn
```

See [docs/architecture.md](docs/architecture.md) for the analysis flow and score conventions.

## Roadmap

1. **Make friend testing reliable.** Retest piece rendering on the Chromebook and collect reproducible PGNs or FENs for explanation and interaction bugs. For an always-on link, deploy both FastAPI and Stockfish to a host with its own access control and engine resource limits.
2. **Connect review to practice.** Create a puzzle database organized around the concept registry and link verified examples from explanations and critical moments.
3. **Track improvement over time.** Let players review recurring weaknesses across their own games and create practice plans from those patterns.
4. **Adapt the coaching to the player.** Offer rating-appropriate explanations and an interactive coach that can answer questions about the board using verified engine analysis.

The first milestone was trustworthy local analysis. The eventual goal is a coach that helps a student understand what happened, practice the skill they missed, and see whether it improves in later games.
