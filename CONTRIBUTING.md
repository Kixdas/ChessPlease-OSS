# Contributing to ChessPlease

Pick a [good first issue](https://github.com/Kixdas/ChessPlease-OSS/labels/good%20first%20issue) or open an issue describing what you want to improve. A position where the coach gives confusing advice is useful even without a code change.

## Make a change

1. Fork this repository, clone your fork and create a branch with `git switch -c improve-lesson-search`.
2. Follow the [installation instructions](README.md#install). Use Node.js 22 for the JavaScript tests. Make sure `stockfish` is on your PATH.
3. Keep the change focused. Python analysis lives in `backend/src/chessplease/`, the browser UI in `static/` under that directory, and lessons in `data/lesson-*.json`.
4. From `backend/`, run both checks.

```sh
python -m pytest -q
node --test tests/*.test.mjs
```

## Before opening a pull request

- For chess logic, include a position where the rule applies and a similar one where it does not. Replay every move and distinguish a possible reply from a forced sequence.
- For lessons, explain the plan before testing it. Give feedback on wrong moves and verify the line from the diagram.
- For interface changes, try keyboard navigation and a phone-width viewport. Include a screenshot with sample data.
- Describe what changed, how to reproduce it and what you tested. Target the public main branch. GitHub Actions runs both suites on pull requests. First-time contributors may need a maintainer to approve the run.

Use synthetic games or strip identifying PGN headers and comments. Never post credentials, account exports, private games or sensitive security details in issues or pull requests. Only contribute material you can share under the [project license](LICENSE).

The public repository is maintained separately from the hosted site. Merging a contribution here does not automatically deploy it.
