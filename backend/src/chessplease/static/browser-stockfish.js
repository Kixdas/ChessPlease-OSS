const workerUrl = "/static/stockfish/stockfish-17.1-lite-single-03e3232.js";

export class BrowserEngineError extends Error {}

function parseLine(message) {
  const match = /^info depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+) (.*)$/.exec(message);
  if (!match || /\b(?:upperbound|lowerbound)\b/.test(match[5])) return null;
  const pv = /\bpv (.+)$/.exec(match[5]);
  if (!pv) return null;
  return {
    depth: Number(match[1]), rank: Number(match[2]), kind: match[3],
    score: Number(match[4]), pv: pv[1].trim().split(/\s+/),
  };
}

function waitFor(worker, commands, read, timeout = 15_000, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    }
    function onMessage(event) {
      const result = read(String(event.data).trim());
      if (result === undefined) return;
      cleanup();
      resolve(result);
    }
    function onAbort() {
      cleanup();
      reject(signal.reason);
    }
    function onError() {
      cleanup();
      reject(new BrowserEngineError("Stockfish couldn't start or stopped unexpectedly."));
    }
    const timer = setTimeout(onError, timeout);
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    commands.forEach(command => worker.postMessage(command));
  });
}

async function search(worker, position, { depth, time, count, signal, preferFullSet = false }, playedMove) {
  const byDepth = new Map();
  const lines = await waitFor(worker, [
    "setoption name MultiPV value " + (playedMove ? 1 : count),
    position,
    "go depth " + depth + " movetime " + time + (playedMove ? " searchmoves " + playedMove : ""),
  ], message => {
    const line = parseLine(message);
    if (line) {
      if (!byDepth.has(line.depth)) byDepth.set(line.depth, []);
      const { rank, ...evaluation } = line;
      byDepth.get(line.depth)[rank - 1] = evaluation;
    }
    if (!message.startsWith("bestmove ")) return;
    const bestMove = message.split(/\s+/)[1];
    const depths = [...byDepth.keys()].sort((a, b) => b - a).map(ply => byDepth.get(ply));
    const matching = depths.filter(entries => entries[0]?.pv[0] === bestMove);
    if (preferFullSet) {
      const complete = entries => entries.filter(Boolean).length === count;
      return matching.find(complete) ?? depths.find(complete) ?? matching[0] ?? [];
    }
    return matching[0] ?? [];
  }, 15_000, signal);
  if (!lines.length || (playedMove && lines[0].pv[0] !== playedMove)) {
    throw new BrowserEngineError("Stockfish didn't return a complete line.");
  }
  return lines.filter(Boolean);
}

async function withWorker(run, signal) {
  let worker;
  try {
    worker = new Worker(workerUrl);
  } catch {
    throw new BrowserEngineError("This browser couldn't load the Stockfish worker.");
  }

  try {
    await waitFor(worker, ["uci"], message => message === "uciok" ? true : undefined, 45_000, signal);
    return await run(worker);
  } finally {
    worker.terminate();
  }
}

function configure(worker, chess960, hash, signal) {
  return waitFor(worker, [
    "setoption name Hash value " + hash,
    "setoption name UCI_Chess960 value " + chess960,
    "ucinewgame",
    "isready",
  ], message => message === "readyok" ? true : undefined, 15_000, signal);
}

async function searchPlayedMove(worker, position, options, playedMove) {
  const candidates = await search(worker, position, { ...options, count: 2 });
  const played = candidates.find(line => line.pv[0] === playedMove)
    ?? (await search(worker, position, options, playedMove))[0];
  return { best: candidates[0], second: candidates[1], played };
}

export async function searchGames(games, { depth, hash_mb }, onProgress, signal) {
  return withWorker(async worker => {
    const total = games.reduce((count, game) => count + game.moves.length, 0);
    let done = 0;
    const results = [];
    for (const game of games) {
      await configure(worker, game.chess960, hash_mb, signal);

      const moves = [];
      let position = "position fen " + game.fen;
      for (const playedMove of game.moves) {
        moves.push(await searchPlayedMove(worker, position, { depth, time: 1000, signal }, playedMove));
        position += (moves.length === 1 ? " moves " : " ") + playedMove;
        onProgress(++done, total);
      }
      results.push(moves);
    }
    return results;
  }, signal);
}

export async function searchLivePosition(position, details, settings, classifyLast, signal) {
  const moves = position.moves;
  if (details.outcome && !(classifyLast && moves.length)) return { lines: [] };

  function command(history) {
    return "position fen " + position.fen + (history.length ? " moves " + history.join(" ") : "");
  }

  return withWorker(async worker => {
    await configure(worker, Boolean(position.chess960), Math.min(settings.hash_mb, 128), signal);
    const options = { depth: settings.depth, time: 250, signal };
    const previous = classifyLast && moves.length
      ? await searchPlayedMove(worker, command(moves.slice(0, -1)), options, moves.at(-1))
      : undefined;
    const lines = details.outcome ? [] : await search(worker, command(moves), {
      ...options, count: Math.min(settings.multipv, details.legal_moves.length),
    });
    return { lines, previous };
  }, signal);
}

export async function searchPuzzlePosition(position, details, onLines, signal) {
  const count = Math.min(5, details.legal_moves.length);
  if (!count) return;
  return withWorker(async worker => {
    await configure(worker, Boolean(position.chess960), 48, signal);
    const command = puzzlePositionCommand(position);
    const quick = await search(worker, command, { depth: 13, time: 260, count, signal, preferFullSet: true });
    await onLines(quick);
    const deep = await search(worker, command, {
      depth: 21, time: 2200, count: Math.min(3, count), signal, preferFullSet: true,
    });
    if (deep[0].depth < quick[0].depth) return;
    const covered = new Set(deep.map(line => line.pv[0]));
    await onLines([...deep, ...quick.filter(line => !covered.has(line.pv[0]))].slice(0, count));
  }, signal);
}

export async function searchPuzzleMove(position, uci, signal) {
  return withWorker(async worker => {
    await configure(worker, Boolean(position.chess960), 48, signal);
    return search(worker, puzzlePositionCommand(position), { depth: 18, time: 500, signal }, uci);
  }, signal);
}

export function createLessonOpponent() {
  const controller = new AbortController();
  const { signal } = controller;
  const replies = new Map();
  const prepared = new Set();
  let worker;
  let queue = Promise.resolve();

  function key({ fen, moves }) {
    return JSON.stringify([fen, moves]);
  }

  function remember(position, move, evaluation, invert = false) {
    if (replies.size >= 128) replies.delete(replies.keys().next().value);
    const { kind, depth, score } = evaluation;
    // Stockfish scores are relative to the side to move at the search root.
    replies.set(key(position), { move, kind, depth, score: invert ? -score : score });
  }

  function run(job) {
    const result = queue.then(async () => {
      signal.throwIfAborted();
      try {
        if (!worker) {
          worker = new Worker(workerUrl);
          await waitFor(worker, ["uci"], message => message === "uciok" ? true : undefined, 45_000, signal);
          await configure(worker, false, 32, signal);
        }
        return await job();
      } catch (error) {
        worker?.terminate();
        worker = undefined;
        throw error;
      }
    });
    queue = result.catch(() => {});
    return result;
  }

  return {
    prepare(position, legalMoves) {
      const id = key(position);
      if (!legalMoves.length || prepared.has(id)) return;
      if (prepared.size >= 64) prepared.delete(prepared.values().next().value);
      prepared.add(id);
      return run(async () => {
        const lines = await search(worker, puzzlePositionCommand(position), {
          count: Math.min(5, legalMoves.length), depth: 18, time: 400, signal, preferFullSet: true,
        });
        remember(position, lines[0].pv[0], lines[0]);
        for (const line of lines) {
          const [candidate, response] = line.pv;
          if (response && legalMoves.includes(candidate)) {
            remember({ fen: position.fen, moves: [...position.moves, candidate] }, response, line, true);
          }
        }
      }).catch(error => {
        prepared.delete(id);
        throw error;
      });
    },
    reply(position) {
      const id = key(position);
      if (replies.has(id)) return Promise.resolve(replies.get(id));
      return run(async () => {
        if (replies.has(id)) return replies.get(id);
        const [line] = await search(worker, puzzlePositionCommand(position), {
          count: 1, depth: 20, time: 650, signal,
        });
        remember(position, line.pv[0], line);
        return replies.get(id);
      });
    },
    dispose() {
      controller.abort();
      worker?.terminate();
    },
  };
}

function puzzlePositionCommand({ fen, moves }) {
  return "position fen " + fen + (moves.length ? " moves " + moves.join(" ") : "");
}

// Use the engine's selected move, which may differ from its top PV at limited strength.
export function coachMove(moves, strength, signal) {
  return withWorker(async worker => {
    await configure(worker, false, 16, signal);
    const casual = Number(strength) < 1400;
    const settings = casual
      ? ["setoption name Skill Level value " + Math.max(0, Math.floor((Number(strength) - 800) / 120))]
      : ["setoption name UCI_LimitStrength value true", "setoption name UCI_Elo value " + strength];
    return waitFor(worker, [
      ...settings, "position startpos moves " + moves.join(" "),
      "go movetime " + (casual ? 120 : 500),
    ], line => line.startsWith("bestmove ") ? line.split(" ")[1] : undefined, 15000, signal);
  }, signal);
}
