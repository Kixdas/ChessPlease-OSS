// Practice holds a replay position, never a mutable recorded game.
export function isTeachableMate(move) {
  const best = move?.best_evaluation;
  const played = move?.played_evaluation;
  if (best?.type !== "mate" || !played || best.mate_in < 1 || best.mate_in > 5) return false;
  if (played.type === "mate" && played.mate_in > 0) return false;
  return played.type !== "cp" || played.centipawns < (best.mate_in <= 3 ? 600 : 500);
}

// Also filter older reports whose classifications predate the winning-position rule.
export function keepsDecisiveWin(move) {
  const played = move?.played_evaluation;
  const winning = played?.type === "cp" && played.centipawns >= 600 ||
    played?.type === "mate" && played.mate_in > 0;
  return winning && !move.tactics?.some(f => f.concept_id === "hanging_piece" &&
    f.evidence?.outcome === "material_loss" && f.pieces?.some(p =>
      p.role === "hanging" && p.color === move.color && ["queen", "rook"].includes(p.piece)));
}

export function canRetry(move) {
  if (keepsDecisiveWin(move)) return false;
  const best = move?.best_evaluation;
  if (best?.type === "mate" && best.mate_in <= 0) return false;
  if (best?.type === "cp" && best.centipawns <= -500) return false;
  if (move?.mate_status === "winning_mate_lost" && !isTeachableMate(move) && move.classification?.label !== "blunder") return false;
  return Boolean(move && ["miss", "mistake", "blunder"].includes(move.classification?.label) &&
    move.best_move?.uci && move.played_move?.uci && move.best_move.uci !== move.played_move.uci);
}

export function createRetry({ submit, onStatus, onAccept, onReject }) {
  let session;
  let request;
  return {
    get active() { return session; },
    get pending() { return Boolean(request); },
    start(context) {
      this.cancel();
      session = context;
      onStatus("Play a stronger move on the board.");
    },
    cancel() {
      request?.abort();
      request = null;
      session = null;
    },
    async attempt(uci) {
      if (!session || request) return;
      const controller = new AbortController();
      request = controller;
      onStatus("Checking your move…");
      try {
        const result = await submit(session, uci, controller.signal);
        if (controller.signal.aborted) return;
        request = null;
        if (result.accepted) onAccept(result);
        else {
          onReject?.(result);
          onStatus(result.feedback);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        request = null;
        onStatus(error.message);
      }
    }
  };
}

export function gradePreparedAttempt(best, candidate) {
  if (!best || !candidate) return undefined;
  if (best.type === "mate" && best.mate_in > 0) {
    return candidate.type === "mate" && candidate.mate_in > 0
      || candidate.type === "cp" && candidate.centipawns >= (best.mate_in <= 3 ? 600 : 500);
  }
  if (candidate.type === "mate") return candidate.mate_in > 0;
  if (best.type !== "cp" || candidate.type !== "cp") return undefined;
  return best.centipawns >= 500 && candidate.centipawns >= 500
    || best.centipawns - candidate.centipawns <= 90
      && !(best.centipawns >= 100 && candidate.centipawns < 0);
}


export function puzzleOutcome(move, attempt, hint) {
  if (hint) return "hint";
  if (attempt.uci === move.best_move.uci) return "best";
  const best = move.best_evaluation;
  const played = attempt.evaluation;
  const loss = best?.type === "cp" && played?.type === "cp"
    ? best.centipawns - played.centipawns : null;
  const equivalentMate = best?.type === "mate" && played?.type === "mate" &&
    played.mate_in > 0 && played.mate_in <= best.mate_in;
  return equivalentMate || (loss !== null && loss <= 35) ? "excellent" : "good";
}
