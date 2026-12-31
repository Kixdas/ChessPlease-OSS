import { connectImporter, runReview } from "./review-dialogs.js";
import { moveNavigation, replayLine, revealReplay } from "./move-navigation.js";
import { connectMiniGames, gameTitles } from "./mini-games.js?v=course1";
import { connectLearningWorkspace } from "./learning-workspace.js?v=course3";
import { connectPersonalCoach } from "./personal-coach.js?v=course1";
import { connectFeaturedPuzzle } from "./featured-puzzle.js?v=course1";
import { connectDailyTraining, trainingDay } from "./daily-training.js?v=course1";
import { connectPuzzleProgress, freshExercises } from "./puzzle-training.js?v=course1";
import { coachStorage, puzzleKey } from "./coach-storage.js?v=positions";
import { paintBoardArrow, paintMoveGrade, paintRecommendation, renderBoard } from "./board.js?v=course1";
import { boardSquare, connectBoardMarks, createSquareReferences } from "./board-annotations.js?v=lesson-controls-2";
import { createLiveBoard } from "./explore.js?v=browser-engine";
import { bindMoveAnnotation, makeTrail, paintEngineLines } from "./variation-panel.js?v=move-menu";
import { createVariationPreview } from "./variation-preview.js?v=lesson-controls-2";
import { createPreferenceStore, engineSettings, engineSettingsChanged } from "./preferences.js";
import { makeTerminology } from "./terms.js?v=square-references";
import { canRetry, createRetry, gradePreparedAttempt, isTeachableMate, keepsDecisiveWin, puzzleOutcome } from "./learning.js?v=course1";
import { coachPracticeQueue, connectCoachProfile, distinctPracticePositions, missedTactics, modeLabels } from "./coach-profile.js?v=course1";
import { connectRecentGames, connectRecentHistory } from "./recent-games.js?v=history";
import { connectSavedGames } from "./saved-games.js?v=course1";
import { paintOverview } from "./review-overview.js?v=lesson-controls-2";
import { searchGames, searchLivePosition, searchPuzzleMove, searchPuzzlePosition } from "./browser-stockfish.js?v=lesson-controls-2";

const startingFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const maxImportBytes = 1_000_000;
const importSizeMessage = "Import a file or paste chess notation no larger than 1 MB.";
const form = document.querySelector("#analysis-form");
const pgnInput = document.querySelector("#pgn");
const fileInput = document.querySelector("#file");
const analyzeButton = document.querySelector("#analyze");
const statusMessage = document.querySelector("#analysis-status");
const results = document.querySelector("#results");
const reviewMoves = document.querySelector("#review-moves");
const gameSelect = document.querySelector("#game-select");
const board = document.querySelector("#board");
const boardMarks = connectBoardMarks(board, () => blackAtBottom);
const squareReferences = createSquareReferences(board, referencePosition);
const reviewBoardLine = document.querySelector("#review-board-line");
const exportStatus = document.querySelector("#board-export-status");
const annotationDialog = document.querySelector("#move-annotation");
const moveComment = document.querySelector("#move-comment");
const moveActions = document.querySelector("#move-actions");
const coachSessionPanel = document.querySelector("#coach-session");
const isReviewWorkspace = path => path === "/review";
const fixGameMistakes = document.querySelector("#fix-game-mistakes");
const fixGameSide = document.querySelector("#fix-game-side");
const nextCoachMistake = document.querySelector("#next-coach-mistake");
let coachSession;
let practiceAccount;
let ratedRun;
let practiceReady = Promise.resolve();
let puzzledVisit = 0;
let hintSquare;
let linkedUsernames = [];
let reviewPlayer;
let orientationOverride;
let moveMenu;
let applyAnnotation;
let preparingBoardReview = false;
const boardStatus = document.querySelector("#position-status");
const evalBar = document.querySelector("#eval-bar");
const evalValue = document.querySelector("#eval-value");
const movesList = document.querySelector("#moves");
const playedPreview = document.querySelector("#played-preview");
const attemptPreview = document.querySelector("#attempt-preview");
const explainedMoves = new Map();
let comparisonRequest;
const bestPreview = document.querySelector("#best-preview");
const engineLines = document.querySelector("#engine-line-list");
const engineSection = document.querySelector("#engine-lines");
const settingsPanel = document.querySelector("#settings-panel");
const reanalyze = document.querySelector("#reanalyze");
const importFormat = document.querySelector("#import-format");
const importHelp = document.querySelector("#import-help");
const retryPanel = document.querySelector("#retry-panel");
const startRetry = document.querySelector("#start-retry");
const threatCaption = document.querySelector("#threat-caption");
const criticalNav = document.querySelector("#critical-nav");
const previousCritical = document.querySelector("#previous-critical");
const nextCritical = document.querySelector("#next-critical");

let storage;
try { storage = window.localStorage; } catch { /* Settings still work for this page. */ }
const preferenceStore = createPreferenceStore(storage);
let preferences = preferenceStore.get();
let appliedEngine = engineSettings(preferences);
const standaloneVariation = document.querySelector("#standalone-variation");
const standaloneContent = document.querySelector("#standalone-variation-content");
const reviewNavigation = document.querySelector("#review-navigation");
const updateNavigation = moveNavigation(reviewNavigation, stepBoard, {
  backId: "previous-move", nextId: "next-move", jumps: true,
});
const nextMate = document.querySelector("#next-mate");
const flip = document.querySelector("#flip");
const liveReview = document.querySelector("#live-review");
const liveBest = document.querySelector("#live-best");
const liveReturn = document.querySelector("#live-return");

let analysis;
let game;
let moveIndex = -1;
let preview;
const gameExplorations = new Map();
const gameOverview = document.querySelector("#game-overview");
const movePlayback = document.querySelector("#move-playback");
const reviewDetail = document.querySelector("#review-detail");

function showReviewView(showMoves) {
  gameOverview.hidden = showMoves;
  movePlayback.hidden = !showMoves;
  reviewDetail.hidden = !showMoves;
  setText("#moves-title", showMoves ? "Game moves" : "Game review");
  setText("#review-view-label", showMoves ? "Overview" : "Moves");
}

document.querySelector("#review-view-toggle").addEventListener("click", () => {
  const showMoves = movePlayback.hidden;
  showReviewView(showMoves);
  if (!showMoves) gameOverview.open = true;
});
document.querySelector("#start-review").addEventListener("click", () => {
  showReviewView(true);
  document.querySelector("#review-view-toggle").focus({ preventScroll: true });
});
let renderedLines;
let blackAtBottom = preferences.blackAtBottom;
let moveButtons = [];
let missedMateIndices = [];
let boardView;
let activePosition;
let positionDetails;
let positionKey;
let liveEvaluation;
let exploration;
let nextLiveMove;
let importedRoot;
let reviewedPgn;
let currentGameIndex;
let criticalMoments = [];
let concepts;
let focusedTactic;

const variantPreview = createVariationPreview(document.querySelector("#line-preview"), {
  isEnabled: () => preferences.showEngineLines && preferences.variationPreviews && !retry.active,
  isFlipped: () => blackAtBottom
});

const terminology = makeTerminology(document.querySelector("#term-popover"), {
  squareReferences,
  canHighlight: finding => !retry.active && sameDiagram(finding.position_fen, positionDetails?.fen),
  onHighlight(finding) {
    focusedTactic = finding;
    syncBoardOverlays();
  },
  clearHighlight() {
    focusedTactic = null;
    syncBoardOverlays();
  }
});

const retry = createRetry({
  async submit({ position, move, choices }, attempt, signal) {
    const candidate = puzzleChoices.get(move)?.lines.find(line => line.uci[0] === attempt);
    if (attempt === move.best_move.uci) {
      return { accepted: true, san: move.best_move.san, uci: attempt,
        evaluation: candidate?.evaluation ?? move.best_evaluation, feedback: "Good find." };
    }
    if (choices) return { accepted: false, feedback: "The other candidate is stronger. Try it, or reveal the explanation." };
    const avoidHanging = move.tactics?.some(finding =>
      finding.concept_id === "hanging_piece" && finding.evidence?.outcome === "material_loss");
    const prepared = cached => cached && gradePuzzleCandidate(cached.lines[0]?.evaluation, cached.lines.find(line => line.uci[0] === attempt), avoidHanging);
    const cached = prepared(puzzleChoices.get(move));
    if (cached) return cached;

    const recorded = attempt === move.played_move.uci;
    if (recorded) {
      const original = { uci: [attempt], san: [move.played_move.san], evaluation: move.played_evaluation, hangs_piece: avoidHanging };
      const comparison = gradePuzzleCandidate(move.best_evaluation, original, avoidHanging);
      if (comparison && !comparison.accepted) return { ...comparison, line: undefined };
    }

    const pending = pendingPuzzleChoices.get(move);
    if (pending && !puzzleChoices.has(move)) {
      await pending.quick;
      if (signal.aborted) throw signal.reason;
      const answer = prepared(puzzleChoices.get(move));
      if (answer) return answer;
    }
    const lines = await searchPuzzleMove(position, attempt, signal);
    const result = await postJSON("/api/position/browser", { ...position, lines }, signal);
    const best = puzzleChoices.get(move)?.lines[0]?.evaluation ?? move.best_evaluation;
    const answer = gradePuzzleCandidate(best, result.lines[0], avoidHanging);
    if (!answer) throw new Error("Could not evaluate that move. Try again or reveal the solution.");
    return answer;
  },
  onStatus(message) {
    squareReferences.render(document.querySelector("#retry-status"), message);
    if (retry.active && boardView) drawBoard();
  },
  onReject() {
    recordExercise("miss", false);
  },
  onAccept(result) {
    const active = retry.active;
    recordExercise(puzzleOutcome(active.move, result, active.hint), true);
    const coachMove = retry.active?.coachMove;
    const message = result.san === coachMove?.best_move.san
      ? result.feedback : result.san + " · " + result.feedback;
    if (coachSession) coachSession.recordedDaily = dailyTraining.complete(coachSession.feed.positions[coachSession.index]);
    finishRetry(message, Boolean(coachMove), coachMove ? result : undefined);
  }
});

const liveBoard = createLiveBoard({
  onLegal(details) {
    positionDetails = details;
    if (exploration?.step && !preview && details.last_move) {
      exploration.sans[exploration.step - 1] = details.last_move.san;
    }
    drawBoard();
    showLivePanel();
    showVariation();
  },
  onEvaluation(evaluation) {
    if (retry.active) return;
    liveEvaluation = evaluation;
    if (exploration?.step && evaluation.last_move_analysis) {
      exploration.grades[exploration.step - 1] = evaluation.last_move_analysis.classification.label;
    }
    showEvaluation(evaluation.evaluation, evaluation.color);
    showEngineLines();
    showLivePanel();
    syncBoardOverlays();
  },
  onError(message) {
    if (retry.active) setText("#retry-status", message);
    setText("#live-status", message);
    engineLines.setAttribute("aria-busy", "false");
    setText("#engine-lines-status", message);
  }
});

function setText(selector, value) {
  document.querySelector(selector).textContent = value;
}

function report(text, error = false) {
  statusMessage.classList.toggle("error", error);
  statusMessage.textContent = importer.open ? "" : text;
  if (importer.open) {
    const message = document.querySelector("#import-status");
    message.classList.toggle("error", error);
    message.textContent = text;
  }
  if (preparingBoardReview) exportStatus.textContent = text;
}

function positionMoveName(move, san, offset = 0) {
  const halfMove = (move.color === "black" ? 1 : 0) + offset;
  const number = move.move_number + Math.floor(halfMove / 2);
  return number + (halfMove % 2 === 0 ? ". " : "... ") + san;
}

function findingFor(move) {
  const best = move.best_evaluation;
  const played = move.played_evaluation;

  if (move.mate_status === "winning_mate_lost" && isTeachableMate(move)) {
    return { label: "Missed mate in " + best.mate_in, warning: true, missed: true };
  }
  if (played.type === "mate" && played.mate_in < 0) {
    const distance = -played.mate_in;
    if (best.type !== "mate" || best.mate_in >= 0) {
      return { label: "Allowed mate in " + distance, warning: true };
    }
    if (distance < -best.mate_in) {
      return { label: "Allowed a faster mate in " + distance, warning: true };
    }
    return { label: "Facing mate in " + distance };
  }
  if (played.type === "mate" && played.mate_in > 0) {
    const checkmate = move.played_move.san.endsWith("#");
    return { label: checkmate ? "Played checkmate" : "Found mate in " + played.mate_in };
  }
  if (move.played_move.uci === move.best_move.uci) return { label: "Best move played" };
  if (move.centipawn_loss > 0) return { label: move.centipawn_loss + " cp loss" };
  return null;
}

function showPlayers() {
  const white = game?.headers.White || "White";
  const black = game?.headers.Black || "Black";
  setText("#top-player", blackAtBottom ? white : black);
  setText("#bottom-player", blackAtBottom ? black : white);
  document.querySelector("#top-side").classList.toggle("white", blackAtBottom);
  document.querySelector("#bottom-side").classList.toggle("white", !blackAtBottom);
}

function whiteEvaluation(score, color) {
  if (!score) return { share: 50, label: "", description: "Evaluating position" };
  const sign = color === "white" ? 1 : -1;
  if (score.type === "mate") {
    const whiteMates = score.mate_in === 0 ? color === "black" : score.mate_in * sign > 0;
    const distance = Math.abs(score.mate_in);
    const winner = whiteMates ? "White" : "Black";
    return {
      share: whiteMates ? 96 : 4,
      label: distance ? (whiteMates ? "+" : "−") + "M" + distance : "#",
      description: distance ? winner + " has mate in " + distance : winner + " delivered checkmate"
    };
  }

  const pawns = score.pawns * sign;
  const label = (pawns > 0 ? "+" : "") + (pawns || 0).toFixed(2).replace("-", "−");
  return {
    share: 50 + 46 * Math.tanh(pawns / 4),
    label,
    description: label + " from White’s perspective"
  };
}

function showEvaluation(score, color) {
  const { share, label, description } = whiteEvaluation(score, color);
  evalBar.style.setProperty("--white-share", share + "%");
  evalBar.classList.toggle("flipped", blackAtBottom);
  evalBar.classList.toggle("black-ahead", share < 50);
  evalBar.setAttribute("aria-label", description);
  evalBar.title = description;
  evalValue.textContent = label;
}

function notationAt(fen) {
  const fields = fen.split(" ");
  return { color: fields[1] === "b" ? "black" : "white", move_number: Number(fields[5]) };
}

function gamePositionBefore(index) {
  return {
    fen: game?.moves[0]?.position_fen ?? importedRoot ?? startingFen,
    chess960: game?.chess960 ?? false,
    moves: game?.moves.slice(0, Math.max(index, 0)).map(move => move.played_move.uci) ?? []
  };
}

function showPosition() {
  const line = replayLine(preview, exploration, game, moveIndex);
  reviewNavigation.hidden = Boolean(retry.active || (coachSession && line.kind === "game"));
  updateNavigation(line.ply, line.length);
  const previousOrientation = blackAtBottom;
  orientBoard();
  if (previousOrientation !== blackAtBottom) showPlayers();
  if (retry.active) {
    boardStatus.textContent = "Find the better move";
    setBoardPosition(retry.active.position, retry.active.fen);
  } else if (preview) {
    const { position, fen, uci, sans, notation, step } = preview;
    const prefix = uci.slice(0, step);
    boardStatus.textContent = step ? "Variation · " + positionMoveName(notation, sans[step - 1], step - 1) : "Before variation";
    setBoardPosition({ ...position, moves: [...position.moves, ...prefix] }, fen, prefix, "best", preview.comparison && step === 1
      ? (preview.comparison === "attempt" ? puzzleOutcome(notation, preview.selected) : "best") : undefined);
  } else if (exploration) {
    const prefix = exploration.moves.slice(0, exploration.step);
    const position = { ...exploration.origin, moves: [...exploration.origin.moves, ...prefix] };
    boardStatus.textContent = "Exploration";
    setBoardPosition(position, exploration.fen, prefix);
  } else {
    const move = game?.moves[moveIndex];
    const position = gamePositionBefore(moveIndex);
    if (!move) {
      boardStatus.textContent = importedRoot ? "Imported position" : "Starting position";
      setBoardPosition(position, position.fen);
    } else {
      const played = move.played_move.uci;
      boardStatus.textContent = "Played · " + positionMoveName(move, move.played_move.san);
      setBoardPosition({ ...position, moves: [...position.moves, played] }, move.position_fen, [played], "played", move.classification?.label);
    }
  }
}

function chooseEngineLine(line, step) {
  if (!positionDetails || retry.active || !preferences.showEngineLines) return;
  if (preview) {
    const previousStep = preview.step;
    preview = {
      ...preview,
      uci: [...preview.uci.slice(0, previousStep), ...line.uci],
      sans: [...preview.sans.slice(0, previousStep), ...line.san],
      step: previousStep + step
    };
  } else {
    preview = {
      position: activePosition,
      comments: boardComments(),
      fen: positionDetails.fen,
      uci: line.uci,
      sans: line.san,
      notation: notationAt(positionDetails.fen),
      step
    };
  }
  showPosition();
  revealBoard();
}

function showEngineLines() {
  engineSection.hidden = !preferences.showEngineLines || Boolean(retry.active);
  if (engineSection.hidden) {
    variantPreview.close();
    return;
  }
  if (renderedLines === liveEvaluation) return;
  variantPreview.close();
  renderedLines = liveEvaluation;
  engineLines.setAttribute("aria-busy", String(!liveEvaluation));
  if (!liveEvaluation) {
    engineLines.replaceChildren();
    setText("#engine-lines-status", "Evaluating position…");
    return;
  }

  const lines = liveEvaluation.lines ?? [];
  const turn = liveEvaluation.color === "white" ? "White" : "Black";
  const depth = liveEvaluation.depth ? " · depth " + liveEvaluation.depth : "";
  setText("#engine-lines-status", lines.length ? turn + " to move" + depth : "No continuations. Game over.");
  const notation = notationAt(positionDetails.fen);
  paintEngineLines(engineLines, lines, {
    displayScore: score => whiteEvaluation(score, liveEvaluation.color).label,
    moveName: (san, offset) => positionMoveName(notation, san, offset),
    onSelect: chooseEngineLine,
    bindPreview: (button, line, ply, label) => variantPreview.bind(button, positionDetails.fen, line, ply, label)
  });
}

engineSection.addEventListener("toggle", () => {
  if (!engineSection.open) variantPreview.close();
});

function selectPreviewStep(step, reveal = false) {
  if (!preview || step < 0 || step > preview.uci.length || step === preview.step) return;
  preview.step = step;
  showPosition();
  if (reveal) revealBoard();
}

function leavePreview() {
  preview = null;
  showPosition();
}

function showVariation() {
  for (const row of movesList.querySelectorAll(".variation-row")) row.remove();
  standaloneVariation.hidden = true;
  standaloneContent.replaceChildren();
  playedPreview.setAttribute("aria-pressed", String(!preview && !exploration));
  bestPreview.setAttribute("aria-pressed", String(preview?.comparison === "suggestion"));
  attemptPreview.setAttribute("aria-pressed", String(preview?.comparison === "attempt"));
  if (retry.active) return;

  const addedRows = new Map();
  function appendTrail(trail, anchor) {
    if (!game) {
      standaloneContent.append(trail);
      standaloneVariation.hidden = false;
      return;
    }
    const anchorRow = moveButtons[anchor]?.closest("tr") ?? null;
    const row = document.createElement("tr");
    row.className = "variation-row";
    const cell = document.createElement("td");
    cell.colSpan = 3;
    cell.append(trail);
    row.append(cell);
    const after = addedRows.get(anchorRow) ?? anchorRow;
    if (after) after.after(row);
    else movesList.prepend(row);
    addedRows.set(anchorRow, row);
  }

  if (preview) {
    appendTrail(makeTrail({
      label: "Variation",
      sans: preview.sans, step: preview.step,
      moveName: (san, offset) => positionMoveName(preview.notation, san, offset),
      onStep: step => selectPreviewStep(step, true),
      onReturn: leavePreview,
      returnLabel: "Close variation",
    }), moveIndex);
  }
  const branches = game ? gameExplorations.get(currentGameIndex) ?? [] : exploration ? [exploration] : [];
  for (const branch of branches) {
    const anchorMove = game?.moves[branch.anchor];
    const label = anchorMove
      ? "Exploration after " + positionMoveName(anchorMove, anchorMove.played_move.san)
      : "Exploration";
    appendTrail(makeTrail({
      label,
      sans: branch.sans,
      comments: branch.comments,
      commentsBefore: branch.commentsBefore,
      onAction: (ply, event) => {
        const index = ply - 1;
        const comments = { before: branch.commentsBefore, after: branch.comments };
        openMoveMenu(event, {
          comment: where => comments[where][index],
          apply(where, comment) {
            comments[where][index] = comment;
            showVariation();
          },
          remove() {
            branch.moves.length = branch.sans.length = branch.grades.length = index;
            branch.comments.length = branch.commentsBefore.length = index;
            branch.step = Math.min(branch.step, index);
            if (branch === exploration && !preview) showPosition();
            else showVariation();
          },
          async continue() {
            branch.step = ply;
            if (game) selectMove(branch.anchor, false, branch);
            else {
              exploration = branch;
              showExploration(ply);
            }
            const origin = activePosition;
            try {
              const { fen } = await postJSON("/api/position", origin);
              if (activePosition !== origin) return;
              startExploration(fen);
              showPosition();
              revealBoard();
            } catch (error) {
              exportStatus.textContent = error.message;
            }
          },
        });
      },
      step: branch === exploration && !preview ? branch.step : undefined,
      moveName: (san, offset) => positionMoveName(branch.notation, san, offset),
      onStep: step => {
        if (!game || branch === exploration && !preview) showExploration(step);
        else {
          branch.step = step;
          selectMove(branch.anchor, true, branch);
        }
      },
      onReturn: () => leaveExploration(branch),
      returnLabel: "End exploration",
    }), branch.anchor);
  }
}

function revealBoard() {
  if (!reviewNavigation.hidden) revealReplay(board, reviewNavigation);
  const bounds = board.getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
    board.scrollIntoView({ block: "nearest" });
  }
}

function gradeLabel(grade) {
  if (!grade) return "";
  return grade.label[0].toUpperCase() + grade.label.slice(1);
}

function showGrade(element, grade, baseClass) {
  element.hidden = !grade;
  element.textContent = gradeLabel(grade);
  element.className = baseClass + (grade ? " grade-" + grade.label : "");
  element.title = grade?.reason ?? "";
}

function setBoardPosition(position, fen, moves = [], mode = "played", grade) {
  boardView = { fen, moves, mode, grade };
  activePosition = position;
  exportStatus.textContent = "";
  updateBoardReviewButton();
  const settings = appliedEngine;
  const evaluate = !retry.active;
  const classifyLast = Boolean(exploration?.step && !preview);
  const previousGrade = exploration?.step === 1
    ? exploration.originGrade
    : exploration?.grades[exploration.step - 2];
  const opponentMistake = ["miss", "mistake", "blunder"].includes(previousGrade);
  const key = JSON.stringify({ position, classifyLast, opponentMistake, settings, evaluate });
  const changed = positionKey !== key;
  if (changed) {
    positionKey = key;
    boardMarks.clear();
    squareReferences.clear();
    terminology.close();
    variantPreview.close();
    positionDetails = null;
    liveEvaluation = null;
  }
  board.classList.toggle("suggested", Boolean(preview));
  boardStatus.classList.toggle("suggested", Boolean(preview));
  drawBoard();
  showLivePanel();
  showVariation();
  updateMoveExplanation();
  document.dispatchEvent(new CustomEvent("chessplease-board-line", { detail: Boolean(exploration || preview) }));
  showEngineLines();
  showEvaluation(liveEvaluation?.evaluation, liveEvaluation?.color);
  if (changed) liveBoard.load(position, settings, { evaluate, classifyLast, opponentMistake });
}

function drawBoard() {
  const legalMoves = positionDetails?.legal_moves;
  const input = legalMoves?.length && !retry.pending ? {
    legalMoves,
    onMove: playOnBoard,
  } : undefined;
  renderBoard(board, boardView.fen, boardView.moves, blackAtBottom, boardView.mode, input, {
    showLastArrow: !retry.active && boardView.mode === "best" && preferences.bestMoveArrows
  });
  syncBoardOverlays();
  boardMarks.paint();
  squareReferences.paint();
  if (retry.active?.choices) {
    retry.active.choices.forEach(({ uci }, index) => {
      const arrow = paintBoardArrow(board, { from: uci.slice(0, 2), to: uci.slice(2, 4) }, blackAtBottom, index ? "played" : "best");
      arrow?.classList.add("daily-candidate-arrow");
    });
  }
  if (hintSquare && retry.active) boardSquare(board, hintSquare)?.classList.add("puzzle-hint-square");
}

function sameDiagram(fen, current) {
  return Boolean(fen && current && fen.split(" ").slice(0, 4).join(" ") === current.split(" ").slice(0, 4).join(" "));
}

function syncBoardOverlays() {
  for (const square of board.querySelectorAll(".tactic-focus, .threat-origin, .threat-target")) {
    square.classList.remove("tactic-focus", "threat-origin", "threat-target");
  }
  const moveGrade = exploration?.step && !preview
    ? liveEvaluation?.last_move_analysis?.classification?.label
    : boardView?.grade;
  paintMoveGrade(board, retry.active ? null : moveGrade);
  const threat = !retry.active && preferences.showThreats ? liveEvaluation?.threats?.[0] : null;
  threatCaption.hidden = !threat;
  squareReferences.render(threatCaption, threat?.description ?? "");
  board.querySelector(".arrow-threat")?.remove();
  if (threat) {
    paintBoardArrow(board, threat, blackAtBottom, "threat");
    boardSquare(board, threat.from)?.classList.add("threat-origin");
    boardSquare(board, threat.to)?.classList.add("threat-target");
  }
  if (focusedTactic && !retry.active && sameDiagram(focusedTactic.position_fen, positionDetails?.fen)) {
    for (const square of focusedTactic.squares) boardSquare(board, square)?.classList.add("tactic-focus");
  }
  const recommendation = !retry.active && !preview && preferences.bestMoveArrows
    ? liveEvaluation?.line?.uci[0] : null;
  paintRecommendation(board, positionDetails?.fen, recommendation, blackAtBottom);
}

function referencePosition(link) {
  if (link.closest("#position-reason, #threat-caption")) {
    return { fen: positionDetails?.fen, lines: (liveEvaluation?.lines ?? []).map(line => line.uci), chess960: game?.chess960 };
  }
  const move = link.closest("#live-reason") ? liveEvaluation?.last_move_analysis : game?.moves[moveIndex];
  if (!move) return;
  const lines = [move.played_move_variation?.uci, move.principal_variation?.uci,
    [move.played_move?.uci], [move.best_move?.uci]];
  if (link.closest("#puzzle-engine-lines")) {
    const index = [...link.closest("ol").children].indexOf(link.closest("li"));
    lines.unshift(puzzleChoices.get(move)?.lines[index]?.uci);
  } else if (preview?.fen === move.position_fen) lines.unshift(preview.uci);
  return { fen: move.position_fen, lines, shown: boardView?.fen === move.position_fen ? boardView.moves : [],
    chess960: game?.chess960 };
}

function paintExplanation(container, text = "", findings) {
  terminology.render(container, text, findings, preferences.interactiveTerms ? concepts : undefined);
}

function updateEngineControls() {
  document.querySelector("#engine-pending").hidden = !engineSettingsChanged(preferences, appliedEngine);
  reanalyze.disabled = analyzeButton.disabled || Boolean(retry.active);
}

function applyPreferences() {
  document.dispatchEvent(new Event("sync-options"));
  for (const field of settingsPanel.querySelectorAll("[data-preference]")) {
    const value = preferences[field.dataset.preference];
    if (field.type === "checkbox") field.checked = value;
    else field.value = value;
  }
  if (retry.active && !retry.active.coachMove && !preferences.findBetterMove) finishRetry("");
  if (!preferences.interactiveTerms) terminology.close();
  if (!preferences.variationPreviews || !preferences.showEngineLines) variantPreview.close();
  orientBoard();
  showPlayers();
  if (boardView) {
    drawBoard();
    showEvaluation(liveEvaluation?.evaluation, liveEvaluation?.color);
  }
  showEngineLines();
  showLivePanel();
  updateComparison(game?.moves[moveIndex]);
  updateCritical();
  updateEngineControls();
}

async function postJSON(path, body, signal, headers) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new Error("The analysis server returned an unexpected response.");
  }
  if (!response.ok) throw new Error(errorDetail(payload, response.status));
  return payload;
}

function showLivePanel() {
  liveReview.hidden = Boolean(retry.active || game && !exploration);
  if (liveReview.hidden) return;
  setText("#live-title", exploration ? "Exploration" : (importedRoot ? "Position analysis" : "Live board"));
  liveReturn.hidden = !exploration;
  liveReturn.textContent = exploration?.returnTo.preview ? "Return to variation" : (game ? "End exploration" : importedRoot ? "Return to imported position" : "Reset board");
  const analyzedMove = liveEvaluation?.last_move_analysis;
  const grade = analyzedMove?.classification;
  showGrade(document.querySelector("#live-grade"), grade, "finding");
  const reason = document.querySelector("#live-reason");
  document.querySelector("#live-explanation").hidden = !grade?.reason;
  paintExplanation(reason, grade?.reason, analyzedMove?.tactics);

  const explanation = liveEvaluation?.position_explanation;
  document.querySelector("#position-explanation").hidden = !importedRoot || !explanation;
  paintExplanation(document.querySelector("#position-reason"), explanation, liveEvaluation?.tactics);

  const bestLine = liveEvaluation?.line;
  nextLiveMove = bestLine?.uci[0];
  liveBest.hidden = !nextLiveMove;
  if (nextLiveMove) liveBest.textContent = "Play best move: " + bestLine.san[0];

  if (positionDetails?.outcome) {
    const end = positionDetails.outcome;
    setText("#live-status", end.result + " · " + end.reason.replaceAll("_", " "));
  } else if (positionDetails) {
    const turn = positionDetails.color === "white" ? "White" : "Black";
    const depth = liveEvaluation?.depth;
    setText("#live-status", turn + " to move · " + (depth ? "Stockfish depth " + depth : "Checking with Stockfish…"));
  } else {
    setText("#live-status", "Loading legal moves…");
  }

  if (exploration && !preview && positionDetails) {
    const last = positionDetails.last_move;
    boardStatus.textContent = exploration.step && last
      ? "Exploration · " + positionMoveName(last, last.san)
      : "Exploration start";
  }
}

function playOnBoard(uci) {
  if (!positionDetails?.legal_moves.includes(uci)) return;
  if (retry.active) {
    if (retry.active.choices && !retry.active.choices.some(move => move.uci === uci)) {
      setText("#retry-status", "Play one of the two marked moves.");
      return;
    }
    retry.attempt(uci);
    return;
  }
  if (!exploration || preview) startExploration(positionDetails.fen);
  exploration.moves.splice(exploration.step, Infinity, uci);
  exploration.sans.length = exploration.grades.length = exploration.comments.length = exploration.commentsBefore.length = exploration.step;
  showExploration(exploration.step + 1);
}

function startExploration(fen) {
  const originGrade = preview ? null : game?.moves[moveIndex]?.classification?.label;
  const returnTo = { exploration, preview };
  exploration = {
    origin: activePosition,
    originComments: boardComments(),
    anchor: moveIndex,
    originGrade,
    fen,
    notation: notationAt(fen),
    returnTo,
    moves: [],
    sans: [],
    grades: [],
    comments: [],
    commentsBefore: [],
    step: 0
  };
  if (game) {
    const branches = gameExplorations.get(currentGameIndex) ?? [];
    branches.push(exploration);
    gameExplorations.set(currentGameIndex, branches);
  }
  preview = null;
  importer.close();
}

function showExploration(step) {
  if (!exploration || step < 0 || step > exploration.moves.length) return;
  preview = null;
  exploration.step = step;
  showPosition();
}

function leaveExploration(branch) {
  const branches = gameExplorations.get(currentGameIndex) ?? [];
  if (game) gameExplorations.set(currentGameIndex, branches.filter(item => item !== branch));
  if (exploration !== branch || preview) {
    if (exploration === branch) exploration = null;
    showVariation();
    return;
  }
  const previous = branch.returnTo.exploration;
  exploration = !game || branches.includes(previous) ? previous : null;
  preview = branch.returnTo.preview;
  showPosition();
}

liveBest.addEventListener("click", () => playOnBoard(nextLiveMove));
function stepBoard(offset) {
  if (retry.active || reviewNavigation.hidden) return;
  const line = replayLine(preview, exploration, game, moveIndex);
  const target = Math.min(line.length, Math.max(0, line.ply + offset));
  if (target === line.ply) return;
  if (line.kind === "preview") selectPreviewStep(target);
  else if (line.kind === "exploration") showExploration(target);
  else selectMove(target - 1);
  revealReplay(board, reviewNavigation);
}

liveReturn.addEventListener("click", () => leaveExploration(exploration));
document.addEventListener("keydown", event => {
  const puzzleLine = location.pathname === "/puzzles" && coachSession && (preview || exploration);
  if ((!isReviewWorkspace(location.pathname) && !puzzleLine) ||
      event.defaultPrevented || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || document.querySelector("dialog[open]") || !moveActions.hidden || retry.active ||
      (event.target instanceof Element && event.target.closest("textarea, input, select, [contenteditable]"))) return;

  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -Infinity, ArrowDown: Infinity };
  if (!Object.hasOwn(offsets, event.key) || reviewNavigation.hidden || !(game || preview || exploration)) return;
  event.preventDefault();
  stepBoard(offsets[event.key]);
});

function makeMoveButton(move, index) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "move-button";
  button.textContent = move.played_move.san;
  if (move.classification) {
    const grade = document.createElement("span");
    showGrade(grade, move.classification, "move-grade");
    button.append(grade);
  }
  const finding = findingFor(move);
  if (finding?.warning && move.mate_status !== "mate_slower") {
    const note = document.createElement("span");
    note.className = "mate-note";
    note.textContent = finding.label;
    button.append(note);
  }
  button.addEventListener("click", () => selectMove(index, true));
  bindMoveAnnotation(button, move.comment_before, move.comment, event => {
    const fields = { before: "comment_before", after: "comment" };
    openMoveMenu(event, {
      comment: where => move[fields[where]],
      apply(where, comment) {
        move[fields[where]] = comment;
        const updated = makeMoveButton(move, index);
        if (index === moveIndex) updated.setAttribute("aria-current", "step");
        button.replaceWith(updated);
        moveButtons[index] = updated;
        updated.focus({ preventScroll: true });
      },
      remove: () => reviseReviewedMove(index),
      edit: () => {
        const replacement = window.prompt("Enter the replacement move in chess notation.", move.played_move.san);
        if (replacement?.trim()) reviseReviewedMove(index, replacement.trim());
      },
      continue() {
        selectMove(index);
        startExploration(game.moves[index + 1]?.position_fen ?? game.final_fen);
        showPosition();
        revealBoard();
      },
    });
  });
  return button;
}

function buildMoveList() {
  const fragment = document.createDocumentFragment();
  let rowNumber;
  let whiteCell;
  let blackCell;
  moveButtons = game.moves.map((move, index) => {
    if (move.move_number !== rowNumber) {
      rowNumber = move.move_number;
      const row = document.createElement("tr");
      const number = document.createElement("th");
      number.scope = "row";
      number.textContent = rowNumber;
      whiteCell = document.createElement("td");
      blackCell = document.createElement("td");
      row.append(number, whiteCell, blackCell);
      fragment.append(row);
    }
    const button = makeMoveButton(move, index);
    (move.color === "white" ? whiteCell : blackCell).append(button);
    return button;
  });
  movesList.replaceChildren(fragment);
}

function updateComparison(move) {
  const active = Boolean(retry.active);
  reviewMoves.hidden = !game || Boolean(coachSession);
  paintPuzzleLines(move);
  if (game) results.hidden = Boolean(retry.active?.coachMove);
  updateFixGame();
  document.querySelector("#move-detail").hidden = active;
  document.querySelector("#move-comparison").hidden = !move;
  bestPreview.hidden = move?.show_comparison === false;
  const original = coachSession?.feed.positions[coachSession.index]?.review.original;
  setText("#played-preview-label", original ? "Other candidate" : "Played in game");
  startRetry.hidden = active || !preferences.findBetterMove || !canRetry(move);
  retryPanel.hidden = !active;
  document.querySelector("#game-coaching").hidden = active || !game?.coaching;
  document.querySelector("#eval-value").hidden = active;
  document.querySelector("#export-panel").hidden = active;
  const finding = move && findingFor(move);
  showGrade(document.querySelector("#finding"), move?.classification, "finding");
  const badge = document.querySelector("#mate-finding");
  const showMate = finding?.warning && move &&
    (move.best_evaluation.type === "mate" || move.played_evaluation.type === "mate");
  badge.hidden = !showMate;
  badge.textContent = showMate ? finding.label : "";
  const attempt = coachSession?.resolution?.attempt;
  attemptPreview.hidden = !attempt || attempt.uci === move?.best_move.uci;
  document.querySelector("#move-comparison").classList.toggle("three-choices", !attemptPreview.hidden);
  if (!attemptPreview.hidden) {
    setText("#attempt-san", attempt.san);
    setText("#attempt-eval", attempt.evaluation ? whiteEvaluation(attempt.evaluation, move.color).label : "");
  }

  if (move) {
    setText("#played-san", move.played_move.san);
    setText("#played-eval", whiteEvaluation(move.played_evaluation, move.color).label);
    setText("#best-san", move.best_move.san);
    setText("#best-eval", whiteEvaluation(move.best_evaluation, move.color).label);
  } else {
    setText("#move-title", "Starting position");
  }
}

function selectMove(index, reveal = false, branch = null) {
  inlinePuzzlePreparation?.abort();
  if (!game || index < -1 || index >= game.moves.length) return;
  retry.cancel();
  setText("#retry-feedback", "");
  moveButtons[moveIndex]?.removeAttribute("aria-current");
  moveIndex = index;
  preview = null;
  exploration = branch;
  const activeButton = moveButtons[index];
  activeButton?.setAttribute("aria-current", "step");
  const movePanel = movesList.closest(".moves-scroll");
  if (activeButton && !movePlayback.hidden) {
    const panelBounds = movePanel.getBoundingClientRect();
    const moveBounds = activeButton.getBoundingClientRect();
    // The phone layout uses one horizontally scrollable row of moves.
    if (moveBounds.left < panelBounds.left || moveBounds.right > panelBounds.right) {
      movePanel.scrollLeft += moveBounds.left - panelBounds.left - (panelBounds.width - moveBounds.width) / 2;
    }
    if (moveBounds.top < panelBounds.top) {
      movePanel.scrollTop -= panelBounds.top - moveBounds.top;
    } else if (moveBounds.bottom > panelBounds.bottom) {
      movePanel.scrollTop += moveBounds.bottom - panelBounds.bottom;
    }
  } else {
    movePanel.scrollLeft = 0;
    movePanel.scrollTop = 0;
  }
  nextMate.disabled = missedMateIndices.length === 1 && missedMateIndices[0] === index;
  updateComparison(game.moves[index]);
  updateCritical();
  updateEngineControls();
  showPosition();
  if (reveal) revealBoard();
}

function showGame(index, initialMove = -1, branch = null, edited = false, keepOrientation = false) {
  if (!keepOrientation) orientationOverride = undefined;
  currentGameIndex = index;
  importedRoot = null;
  exploration = null;
  game = analysis.games[index];
  fixGameSide.value = "";
  orientBoard();
  document.dispatchEvent(new CustomEvent("chessplease-review", { detail: { edited } }));
  paintOverview(document.querySelector("#overview-stats"), game);
  showPlayers();
  buildMoveList();
  missedMateIndices = [];
  game.moves.forEach((move, index) => {
    if (findingFor(move)?.missed) missedMateIndices.push(index);
  });
  criticalMoments = game.coaching?.moments ?? [];
  paintCoaching();
  nextMate.textContent = missedMateIndices.length > 1 ? "Next missed mate" : "Jump to missed mate";
  selectMove(initialMove, false, branch);
}

function updateMoveExplanation() {
  const move = game?.moves[moveIndex];
  const card = document.querySelector("#move-explanation");
  const reason = document.querySelector("#classification-reason");
  card.hidden = !move || Boolean(retry.active);
  if (card.hidden) return;
  const comparison = preview?.comparison;
  const selected = comparison && preview.selected;
  squareReferences.render(document.querySelector("#move-title"), positionMoveName(move, selected?.san ?? move.played_move.san));
  const attempt = coachSession?.resolution?.attempt;
  const grade = comparison === "suggestion" ? { label: "best" }
    : comparison === "attempt" && attempt ? { label: puzzleOutcome(move, attempt) } : move.classification;
  showGrade(document.querySelector("#finding"), grade, "finding");
  if (comparison) document.querySelector("#mate-finding").hidden = true;
  else {
    const finding = findingFor(move);
    const badge = document.querySelector("#mate-finding");
    badge.hidden = !finding?.warning || (move.best_evaluation.type !== "mate" && move.played_evaluation.type !== "mate");
    badge.textContent = badge.hidden ? "" : finding.label;
    paintExplanation(reason, move.classification?.reason, move.tactics);
    return;
  }
  const position = preview.position;
  const key = move.position_fen + "|" + selected.uci;
  const fallback = comparison === "attempt" ? "Stockfish accepted this move." : "Stockfish ranked this move first.";
  paintExplanation(reason, selected.reason || explainedMoves.get(key) || fallback);
  if (selected.reason || explainedMoves.has(key)) return;
  if (comparisonRequest?.key === key) return;
  const request = { key };
  comparisonRequest = request;
  postJSON("/api/position/explain-move", { ...position, attempt: selected.uci }).then(data => {
    explainedMoves.set(key, data.reason || fallback);
    if (preview?.selected === selected) paintExplanation(reason, data.reason || fallback);
  }).catch(() => {}).finally(() => {
    if (comparisonRequest === request) comparisonRequest = null;
  });
}

function showComparison(comparison, attempt) {
  const move = game?.moves[moveIndex];
  if (!move || retry.active) return;
  const suggestion = comparison === "suggestion";
  const selected = suggestion ? { ...move.best_move, reason: move.best_move_reason } : attempt;
  const line = suggestion ? move.principal_variation : attempt.line ?? { uci: [attempt.uci], san: [attempt.san] };
  exploration = null;
  preview = {
    position: gamePositionBefore(moveIndex),
    comments: game.moves.slice(0, moveIndex).map(moveComments),
    fen: move.position_fen,
    uci: line.uci,
    sans: line.san,
    notation: move,
    comparison,
    selected,
    step: 1
  };
  showPosition();
  revealBoard();
}

function showSuggestion() {
  showComparison("suggestion");
}

playedPreview.addEventListener("click", () => selectMove(moveIndex, true));
bestPreview.addEventListener("click", showSuggestion);
attemptPreview.addEventListener("click", () => {
  const attempt = coachSession?.resolution?.attempt;
  if (attempt) showComparison("attempt", attempt);
});
function knownPlayerSide() {
  const { White, Black } = game?.headers ?? {};
  const usernames = reviewPlayer?.username ? [reviewPlayer.username] : linkedUsernames;
  const white = usernames.includes(White?.trim().toLowerCase());
  const black = usernames.includes(Black?.trim().toLowerCase());
  return reviewPlayer?.side || (white !== black ? (black ? "black" : "white") : undefined);
}

function orientBoard() {
  const side = knownPlayerSide();
  const byPosition = importedRoot ? importedRoot.split(" ")[1] === "b" : preferences.blackAtBottom;
  blackAtBottom = retry.active ? retry.active.flipped ?? retry.active.fen.split(" ")[1] === "b"
    : orientationOverride ?? (side ? side === "black" : byPosition);
  flip.setAttribute("aria-pressed", String(blackAtBottom));
}

document.addEventListener("chessplease-player-settings", event => {
  linkedUsernames = [event.detail?.chesscom_username, event.detail?.lichess_username]
    .filter(Boolean).map(name => name.toLowerCase());
  applyPreferences();
});

document.querySelector("#saved-game-side").addEventListener("change", event => {
  if (!game || coachSession) return;
  reviewPlayer = { ...reviewPlayer, side: event.target.value || undefined };
  orientationOverride = undefined;
  applyPreferences();
});

flip.addEventListener("click", () => {
  if (retry.active) retry.active.flipped = !blackAtBottom;
  else if (game || importedRoot) orientationOverride = !blackAtBottom;
  else preferences = preferenceStore.update({ blackAtBottom: !blackAtBottom });
  applyPreferences();
});
nextMate.addEventListener("click", () => {
  const nextIndex = missedMateIndices.find(index => index > moveIndex);
  selectMove(nextIndex ?? missedMateIndices[0], true);
});
gameSelect.addEventListener("change", () => {
  clearCoachSession();
  showGame(Number(gameSelect.value));
});

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  fileInput.value = "";
  if (file.size > maxImportBytes) {
    report(importSizeMessage, true);
    return;
  }
  if (!/\.(pgn|fen|txt)$/i.test(file.name)) {
    report("Choose a PGN, FEN, or TXT file.", true);
    return;
  }
  setImportBusy(true);
  try {
    pgnInput.value = await file.text();
    importFormat.value = /\.fen$/i.test(file.name) || pgnInput.value.trim().split("\n").length === 1 &&
      /^[prnbqkPRNBQK1-8]+\//.test(pgnInput.value.trim()) ? "fen" : "pgn";
    updateImportFormat();
    report("Loaded " + file.name);
  } catch {
    report("Could not read that file.", true);
  } finally {
    setImportBusy(false);
  }
});

function errorDetail(payload, status) {
  if (typeof payload.detail === "string") return payload.detail;
  if (Array.isArray(payload.detail)) return payload.detail.map(error => error.msg).join(". ");
  return "Analysis request failed (" + status + ").";
}

function updateImportFormat() {
  document.dispatchEvent(new Event("sync-options"));
  const isFen = importFormat.value === "fen";
  setText("#import-hint", isFen ? "Paste a complete FEN position" : "Paste a game or analyze the sample");
  analyzeButton.textContent = isFen ? "Analyze position" : "Analyze game";
}

document.querySelector("#fresh-analysis").onclick = () => {
  if ((game || exploration?.moves.length || importedRoot) && !confirm("Start over from the initial position? Unsaved changes will be lost.")) return;
  reviewFen(startingFen);
};
const importer = connectImporter(() => reviewGame(pgnInput.defaultValue));
importFormat.addEventListener("change", updateImportFormat);
document.querySelector("#open-import-help").addEventListener("click", () => importHelp.showModal());
function importReview(pgn, player) {
  importFormat.value = "pgn";
  updateImportFormat();
  pgnInput.value = pgn;
  if (coachSession) exitPractice();
  openWorkspace("/review", false);
  reviewGame(pgn, { player });
}

document.addEventListener("chessplease-bot-review", ({ detail }) => {
  importReview(detail.pgn, { side: detail.side });
});

function analyzeOnlineGame(pgn, username) {
  importReview(pgn, { username: username.toLowerCase() });
}

const setRecentReviewBusy = connectRecentGames({ request: postJSON, onAnalyze: analyzeOnlineGame });
connectRecentHistory({ request: postJSON, busy: () => analyzeButton.disabled, onAnalyze: analyzeOnlineGame });

function setImportBusy(busy) {
  analyzeButton.disabled = fileInput.disabled = busy;
  document.querySelector("#sample-review").disabled = busy;
  updateBoardReviewButton();
  setRecentReviewBusy(busy);
  updateEngineControls();
}

async function reviewGame(text, { preserve = false, edited = false, player, annotations } = {}) {
  if (analyzeButton.disabled) return;
  setImportBusy(true);
  report("");
  const nextEngine = engineSettings(preferences);
  try {
    const payload = await runReview(options => analyzePgn(text, nextEngine, options));
    if (annotations) applyLineComments(payload, annotations);
    applyGameReview(payload, text, nextEngine, { preserve, edited, player });
    if (edited) {
      showReviewView(true);
      selectMove(game.moves.length - 1);
    }
    return true;
  } catch (error) {
    if (error.name === "AbortError") report("Review canceled.");
    else report(error.message || "Could not analyze this PGN.", true);
    return false;
  } finally {
    setImportBusy(false);
  }
}

async function analyzePgn(text, { depth, hash_mb }, { progress, signal }) {
  if (text.length > maxImportBytes || new TextEncoder().encode(text).byteLength > maxImportBytes) {
    throw new Error(importSizeMessage);
  }
  const { games } = await postJSON("/api/review/prepare", { pgn: text }, signal);
  const browserSettings = { depth, hash_mb: Math.min(hash_mb, 128) };
  progress("Starting Stockfish…");
  const evidence = await searchGames(games, browserSettings, (done, total) => {
    progress(done + " of " + total + " moves analyzed", done, total);
  }, signal);
  progress("Preparing move explanations…");
  return postJSON("/api/review/complete", { pgn: text, ...browserSettings, games: evidence }, signal);
}

function applyGameReview(payload, text, nextEngine, { preserve = false, edited = false, player, practicing = false } = {}) {
  const playable = payload.games
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.moves.length);
  if (!playable.length) throw new Error("No moves found. Paste or choose a PGN with at least one move.");

  const index = preserve && playable.some(entry => entry.index === currentGameIndex)
    ? currentGameIndex : playable[0].index;
  const sameReview = preserve && text === reviewedPgn;
  const chosenMove = sameReview && index === currentGameIndex ? moveIndex : -1;
  const chosenBranch = sameReview && index === currentGameIndex ? exploration : null;
  if (!practicing) clearCoachSession();
  if (!sameReview) {
    if (!edited) reviewPlayer = player;
    gameExplorations.clear();
    gameOverview.open = false;
    showReviewView(true);
  }
  if (sameReview) {
    analysis.games.forEach((oldGame, index) => oldGame.moves.forEach((move, ply) => {
      payload.games[index].moves[ply].comment = move.comment;
      payload.games[index].moves[ply].comment_before = move.comment_before;
    }));
  }
  for (const reviewedGame of payload.games) {
    for (const move of reviewedGame.moves) {
      if (move.mate_status === "winning_mate_lost" && !isTeachableMate(move) && move.classification?.label !== "blunder" &&
          !(move.played_evaluation.type === "mate" && move.played_evaluation.mate_in < 0)) {
        move.mate_status = "long_mate_not_required";
        const losing = move.played_evaluation.centipawns <= -150;
        const winning = move.played_evaluation.centipawns >= 500;
        move.classification = { label: losing ? "blunder" : winning ? "excellent" : "good",
          reason: losing ? "This move gives up a winning position." : winning
            ? "This move keeps a decisive advantage." : "Stockfish found a stronger option." };
      }
      if (move.comment) move.comment = move.comment.replace(/\[%clk\s+[^\]]*\]/gi, "").trim();
      if (move.comment_before) move.comment_before = move.comment_before.replace(/\[%clk\s+[^\]]*\]/gi, "").trim();
    }
  }
  analysis = payload;
  reviewedPgn = text;
  appliedEngine = nextEngine;
  setText("#json", JSON.stringify(analysis, null, 2));
  document.querySelector("#engine-status").title = analysis.engine.name;
  setText("#engine-status", "Stockfish · Depth " + analysis.engine.settings.depth);
  gameSelect.replaceChildren(...playable.map(({ item, index }) => {
    const white = item.headers.White || "White";
    const black = item.headers.Black || "Black";
    return new Option((index + 1) + ". " + white + " vs " + black, index);
  }));
  gameSelect.value = index;
  setText("#game-file-info", playable.length + " games in this PGN");
  document.querySelector("#game-picker").hidden = playable.length < 2;
  results.hidden = false;
  importer.close();
  settingsPanel.close();
  report("");
  showGame(index, chosenMove, chosenBranch, edited, sameReview || practicing || edited);
}

const puzzleProgress = connectPuzzleProgress({
  recent: fields => postJSON("/api/recent-games", fields),
});
const showMiniGame = connectMiniGames(puzzleProgress);
const workspaceTitles = { "/bot": "Play bot", ...gameTitles, "/home": "Home", "/review": "Analyze", "/coach": "Coach", "/stats": "Stats", "/settings": "Settings", "/lessons": "Lessons", "/feed": "Feed", "/puzzles": "Puzzles", "/puzzles/daily": "Daily Puzzle" };

function renderWorkspace() {
  const path = location.pathname;
  const previousPath = "/" + (document.body.dataset.workspace ?? "");
  document.body.dataset.workspace = path.slice(1);
  if (previousPath !== path && isReviewWorkspace(path)) {
    for (const section of document.querySelectorAll("#workspace details[open]")) section.open = false;
  }
  document.title = "ChessPlease — " + (workspaceTitles[path] ?? "Game review");
  document.querySelector("#account-settings").hidden = path !== "/settings";
  document.querySelector("#daily-home").hidden = path !== "/home";
  document.querySelector("#coach-profile").hidden = path !== "/stats";
  document.querySelector("#coach-match").hidden = path !== "/bot";
  document.querySelector("#ai-coach").hidden = path !== "/coach";
  showMiniGame(path);
  document.querySelector("#puzzle-empty").hidden = path !== "/puzzles" || Boolean(coachSession);
  document.querySelector("#lessons-page").hidden = path !== "/lessons";
  document.querySelector("#feed-page").hidden = path !== "/feed";
  document.querySelector("#featured-play").hidden = path !== "/puzzles/daily";
  document.querySelector("#workspace").hidden = !isReviewWorkspace(path) && !(path === "/puzzles" && coachSession);
  if (path !== "/puzzles") ratedRun?.abort();
  for (const link of document.querySelectorAll(".workspace-nav a")) {
    if (link.pathname === path || (path.startsWith("/puzzles/") && link.pathname === "/puzzles")) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.dispatchEvent(new Event("chessplease-workspace"));
}

function openWorkspace(path, restorePuzzles = true, hash = location.pathname === path ? location.hash : "") {
  if (location.pathname !== path || location.hash !== hash) history.pushState(null, "", path + hash);
  renderWorkspace();
  if (restorePuzzles && path === "/puzzles") enterPuzzles();
  if (path === "/home") {
    puzzleProgress.refreshStreaks();
    dailyTraining.paint();
    featuredPuzzle.paint();
  } else if (path === "/puzzles/daily") featuredPuzzle.open();
  else featuredPuzzle.cancel();
  window.scrollTo(0, 0);
}

document.addEventListener("click", event => {
  const link = event.target.closest("a[data-workspace]");
  if (!link || (link.pathname === "/home" && !practiceAccount) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (isReviewWorkspace(link.pathname) && coachSession) exitPractice();
  openWorkspace(link.pathname, true, link.hash);
});
window.addEventListener("popstate", () => {
  if (isReviewWorkspace(location.pathname) && coachSession) exitPractice();
  else renderWorkspace();
  if (location.pathname === "/puzzles") enterPuzzles();
  if (location.pathname === "/home") {
    dailyTraining.paint();
    featuredPuzzle.paint();
  } else if (location.pathname === "/puzzles/daily") featuredPuzzle.open();
  else featuredPuzzle.cancel();
});
renderWorkspace();

function exitPractice() {
  retry.cancel();
  clearCoachSession();
  updateComparison(game?.moves[moveIndex]);
  showPosition();
}

const coachProfile = connectCoachProfile({
  puzzleProgress,
  request: postJSON,
  busy: () => analyzeButton.disabled,
  analyze: (pgn, progress, signal) => analyzePgn(pgn, { depth: 10, hash_mb: 64 }, {
    progress, signal,
  }),
  openExample(review, ply) {
    openWorkspace("/review");
    applyGameReview(review.result, review.pgn, engineSettings(preferences), { player: { side: review.side } });
    showReviewView(true);
    selectMove(ply - 1);
  },
  startPractice: startMistakeSession,
  preparePractice: preparePuzzleEntry,
  addPuzzles,
});

async function analyzeExercise(pgn, signal) {
  return analyzePgn(pgn, { depth: 15, hash_mb: 64 }, {
    signal, progress: () => {},
  });
}
const dailyTraining = connectDailyTraining({
  progress: puzzleProgress,
  currentAccount: () => practiceAccount,
  reviews: coachProfile.trainingReviews,
  refreshReports: coachProfile.checkForNewPuzzles,
  analyze: analyzeExercise,
  start(feed, label) {
    startMistakeSession(feed, label);
    revealBoard();
  },
});
const featuredPuzzle = connectFeaturedPuzzle({
  currentAccount: () => practiceAccount,
  refreshStreaks: puzzleProgress.refreshStreaks,
  openWorkspace,
});
if (location.pathname === "/puzzles/daily") featuredPuzzle.open();
if (location.pathname === "/home") {
  dailyTraining.paint();
  featuredPuzzle.paint();
}

document.addEventListener("chessplease-account", event => {
  if (practiceAccount === event.detail) return;
  dailyTraining.cancel();
  featuredPuzzle.cancel();
  practiceAccount = event.detail;
  if (location.pathname === "/home") {
    dailyTraining.paint();
    featuredPuzzle.paint();
  }
  if (coachSession) exitPractice();
  if (location.pathname === "/puzzles/daily") featuredPuzzle.open();
  ratedRun?.abort();
  practiceReady = puzzleProgress.ready;
});

connectLearningWorkspace(() => practiceAccount);
connectPersonalCoach(() => practiceAccount, puzzleProgress);

document.addEventListener("chessplease-player-settings", event => {
  if (location.pathname === "/puzzles") enterPuzzles();
});

function persistPractice() {
  if (!coachSession) return;
  const { feed, label, index, resolution, ratingResult, hint } = coachSession;
  return coachStorage("session:" + (practiceAccount ?? "guest"), { positions: feed.positions, label, index, resolution, ratingResult, hint });
}

async function enterPuzzles() {
  const visit = ++puzzledVisit;
  const account = practiceAccount;
  await practiceReady;
  await puzzleProgress.refreshStreaks();
  if (visit !== puzzledVisit || location.pathname !== "/puzzles" || practiceAccount !== account) return;
  const live = coachSession?.feed.positions[coachSession.index];
  if (live && puzzleProgress.seen.has(puzzleKey(live))) exitPractice();
  const liveDaily = coachSession?.feed.positions[coachSession.index]?.daily;
  if (liveDaily && !dailyTraining.isCurrent(liveDaily)) exitPractice();
  if (!coachSession) {
    const saved = await coachStorage("session:" + (account ?? "guest"));
    if (visit !== puzzledVisit || location.pathname !== "/puzzles" || practiceAccount !== account) return;
    const positions = saved && distinctPracticePositions(saved.positions.slice(saved.index).filter(entry =>
      !puzzleProgress.seen.has(puzzleKey(entry)) &&
      (entry.review.original ? Number.isFinite(entry.difficulty) && !keepsDecisiveWin(entry.move) : canRetry(entry.move)) &&
      (!entry.daily || dailyTraining.isCurrent(entry.daily)) && !entry.featured));

    if (positions?.length && !coachSession) {
      const current = saved.positions[saved.index];
      const index = positions.indexOf(current);
      coachSession = { feed: { positions, loading: false }, label: saved.label,
        index: Math.max(0, index), resolution: index >= 0 ? saved.resolution : undefined,
        ratingResult: index >= 0 ? saved.ratingResult : undefined, hint: index >= 0 ? saved.hint : undefined };
      renderWorkspace();
      showCoachMistake();
    }
  }
  if (coachSession?.feed.positions[coachSession.index]?.daily || ratedRun) return;
  if (!coachSession && account) setText("#puzzle-load-status", "Checking for new practice positions…");
  await coachProfile.checkForNewPuzzles();
  if (visit === puzzledVisit && !coachSession) {
    setText("#puzzle-load-status", account ? puzzleFallbackText : "Start a rated puzzle or sign in to practice from your own games.");
  }
}

function addPuzzles(feed) {
  if (location.pathname !== "/puzzles" || dailyTraining.preparing || ratedRun) return;
  if (!coachSession) {
    const positions = feed.positions.filter(entry => !puzzleProgress.seen.has(puzzleKey(entry)));
    if (positions.length) startMistakeSession(feed, "Coach practice", false);
    return;
  }
  const active = coachSession.feed;
  if (active === feed || coachSession.label !== "Coach practice") return;
  const known = new Set([...active.positions.map(puzzleKey), ...puzzleProgress.seen]);
  const additions = feed.positions.filter(entry => !known.has(puzzleKey(entry))).slice(0, Math.max(0, 30 - active.positions.length));
  if (additions.length) {
    active.positions.push(...additions);
    if (coachSession.resolution) nextCoachMistake.textContent = "Next mistake";
    persistPractice();
  }
}

const puzzleFallbackText = "No more puzzles from your games. Play more games or keep practicing with rated puzzles that prioritize tactics you’ve missed.";
const startRated = document.querySelector("#start-rated-puzzles");
async function launchRatedPuzzle() {
  if (ratedRun) return;
  const controller = new AbortController();
  ratedRun = controller;
  startRated.disabled = true;
  setText("#puzzle-load-status", "Preparing a fresh position…");
  try {
    const reviews = await coachProfile.trainingReviews();
    await Promise.all([puzzleProgress.initialize(reviews), puzzleProgress.refreshStreaks()]);
    const positions = await freshExercises({
      limit: 1, seen: puzzleProgress.seen, rating: puzzleProgress.rating,
      day: trainingDay(), analyze: analyzeExercise, signal: controller.signal,
      themes: missedTactics(reviews).slice(0, 4).map(({ concept }) => concept),
    });
    if (controller.signal.aborted) return;
    if (positions.length) startMistakeSession({ positions, loading: false }, "Rated puzzles", false);
    else setText("#puzzle-load-status", "You’ve reached the end of the current puzzle library.");
  } catch {
    if (!controller.signal.aborted) setText("#puzzle-load-status", "Couldn’t prepare a puzzle. Try again.");
  } finally {
    if (ratedRun === controller) ratedRun = undefined;
    startRated.disabled = false;
  }
}
startRated.addEventListener("click", launchRatedPuzzle);

function startMistakeSession(feed, label = "Coach practice", check = true) {
  // Serialize ordinary game review exercises the same way as coach exercises.
  for (const { review } of feed.positions) {
    if (review.current) {
      review.result = { ...analysis, games: [game] };
      delete review.current;
    }
  }
  const fresh = feed.positions.findIndex(entry => !puzzleProgress.seen.has(puzzleKey(entry)));
  if (fresh < 0) {
    if (check) openWorkspace("/puzzles", false);
    setText("#puzzle-load-status", "You’ve already tried these positions. Start fresh puzzles to keep practicing.");
    return;
  }
  coachSession = { feed, label, index: fresh };
  if (check) openWorkspace("/puzzles", false);
  else renderWorkspace();
  showCoachMistake();
}

function clearCoachSession() {
  coachSession?.preparation?.abort();
  coachSession = null;
  coachSessionPanel.hidden = true;
  renderWorkspace();
}

function updateFixGame() {
  const side = knownPlayerSide() || fixGameSide.value;
  fixGameSide.hidden = !game || Boolean(knownPlayerSide()) || Boolean(retry.active);
  fixGameMistakes.hidden = !game || Boolean(retry.active);
  const playable = side && game?.moves.some(move => move.color === side && canRetry(move));
  fixGameMistakes.disabled = !playable;
  fixGameMistakes.textContent = side && !playable ? "No mistakes to practice" : "Fix your mistakes";
}

fixGameSide.addEventListener("change", updateFixGame);
fixGameMistakes.addEventListener("click", () => {
  const side = knownPlayerSide() || fixGameSide.value;
  if (!game || !side || analyzeButton.disabled) return;
  const positions = coachPracticeQueue([{ pgn: reviewedPgn, side, result: { games: [game] }, current: true }]);
  if (!positions.length) return;
  startMistakeSession({ positions, loading: false }, "This game");
});

const puzzleChoices = new WeakMap();
const pendingPuzzleChoices = new WeakMap();
let inlinePuzzlePreparation;

function gradePuzzleCandidate(best, line, avoidHanging) {
  const grade = gradePreparedAttempt(best, line?.evaluation);
  if (grade === undefined) return;
  const hanging = avoidHanging && line.hangs_piece;
  return {
    accepted: grade && !hanging,
    san: line.san[0], uci: line.uci[0], evaluation: line.evaluation, line,
    feedback: hanging ? "That move still leaves a piece hanging. Try again."
      : grade ? "Good find. That move also works." : "There’s a stronger move here. Try again.",
  };
}

function preparePuzzleEntry(entry, signal) {
  if (!entry || signal.aborted) return;
  const { review, move } = entry;
  const game = review.result.games[0];
  const position = { fen: game.moves[0].position_fen, chess960: Boolean(game.chess960),
    moves: game.moves.slice(0, move.ply - 1).map(item => item.played_move.uci) };
  return preparePuzzlePosition(move, position, signal);
}

function preparePuzzlePosition(move, position, signal) {
  if (puzzleChoices.get(move)?.complete || signal.aborted) return;
  const pending = pendingPuzzleChoices.get(move);
  if (pending && !pending.signal.aborted) return pending.promise;
  let ready;
  const job = { signal, quick: new Promise(resolve => { ready = resolve; }) };
  job.promise = (async () => {
    try {
      const details = await postJSON("/api/position", position, signal);
      await searchPuzzlePosition(position, details, async lines => {
        const prepared = await postJSON("/api/position/browser", { ...position, lines }, signal);
        if (signal.aborted) return;
        const cached = puzzleChoices.get(move);
        if (!cached || prepared.depth >= cached.depth) puzzleChoices.set(move, prepared);
        ready();
        if (game?.moves[moveIndex] === move) paintPuzzleLines(move);
      }, signal);
      const cached = puzzleChoices.get(move);
      if (!signal.aborted && cached) cached.complete = true;
    } catch {
      // Keep any verified lines already received.
    } finally {
      ready();
      if (pendingPuzzleChoices.get(move) === job) pendingPuzzleChoices.delete(move);
    }
  })();
  pendingPuzzleChoices.set(move, job);
  return job.promise;
}

function paintPuzzleLines(move) {
  const panel = document.querySelector("#puzzle-engine-lines");
  const prepared = move && puzzleChoices.get(move);
  panel.hidden = !coachSession?.resolution || !prepared?.lines?.length || !preferences.showEngineLines;
  if (panel.hidden) return;
  panel.querySelector("summary").textContent = "Engine lines before your move";
  const list = panel.querySelector("ol");
  list.replaceChildren(...prepared.lines.map(line => {
    const item = document.createElement("li");
    squareReferences.render(item, whiteEvaluation(line.evaluation, prepared.color).label + " · " + line.san.join(" ") + " · depth " + line.depth);
    return item;
  }));
}

async function preparePuzzleChoices(session) {
  session.preparation?.abort();
  const controller = new AbortController();
  session.preparation = controller;
  const index = session.index;
  await preparePuzzleEntry(session.feed.positions[index], controller.signal);
  await preparePuzzleEntry(session.feed.positions[index + 1], controller.signal);
}

function showCoachMistake() {
  const { feed, index, label } = coachSession;
  const { review, move } = feed.positions[index];
  feed.shown = Math.max(feed.shown ?? 0, index + 1);
  if (!index || review !== feed.positions[index - 1].review || game !== review.result.games[0]) {
    orientationOverride = undefined;
    applyGameReview(review.result, review.pgn, engineSettings(preferences), {
      player: { side: review.side }, practicing: true,
    });
  }
  showReviewView(true);
  selectMove(move.ply - 1);
  coachSessionPanel.hidden = false;
  nextCoachMistake.disabled = false;
  nextCoachMistake.hidden = true;
  const total = feed.loading ? "" : " of " + feed.positions.length;
  const daily = feed.positions[index].daily;
  const ratings = review.result.games[0].headers;
  const players = (review.white || ratings?.White) && (review.black || ratings?.Black)
    ? [review.white || ratings.White, review.black || ratings.Black].map((name, i) => {
      const rating = i ? review.black_rating ?? ratings?.BlackElo : review.white_rating ?? ratings?.WhiteElo;
      return rating ? name + " (" + rating + ")" : name;
    }).join(" vs ") : "";
  setText("#puzzle-rating-status", coachSession.ratingResult?.message ?? puzzleProgress.label());
  setText("#coach-session-progress", daily
    ? label + " · Position " + (index + 1) + total + (review.original ? " · Original exercise" : " · " + players)
    : review.original ? "Rated puzzle · Estimated difficulty " + feed.positions[index].difficulty
      : (modeLabels[review.mode] ?? label) + " · Mistake " + (index + 1) + total);
  beginRetry(move, true, daily, review.original);
  if (coachSession.resolution) {
    const { message, reveal, attempt } = coachSession.resolution;
    finishRetry(message, reveal, attempt);
  }
  persistPractice();
  preparePuzzleChoices(coachSession);
}

nextCoachMistake.addEventListener("click", async () => {
  const session = coachSession;
  if (!session || analyzeButton.disabled) return;
  const { feed } = session;
  const findNext = () => {
    const next = feed.positions.findIndex((entry, index) =>
      index > session.index && !puzzleProgress.seen.has(puzzleKey(entry)));
    return next < 0 ? feed.positions.length : next;
  };
  let next = findNext();
  if (next >= feed.positions.length && feed.loading) {
    nextCoachMistake.disabled = true;
    nextCoachMistake.textContent = "Preparing the next game…";
    while (coachSession === session && next >= feed.positions.length && feed.loading) {
      await feed.ready();
      next = findNext();
    }
    if (coachSession !== session) return;
    nextCoachMistake.disabled = false;
  }
  if (next >= feed.positions.length) {
    const daily = feed.positions[session.index].daily;
    if (session.label === "Rated puzzles") {
      nextCoachMistake.disabled = true;
      nextCoachMistake.textContent = "Preparing next position…";
      await coachStorage("session:" + (practiceAccount ?? "guest"), null);
      if (coachSession !== session || location.pathname !== "/puzzles") return;
      await launchRatedPuzzle();
      if (coachSession === session) clearCoachSession();
      return;
    }
    if (daily) {
      nextCoachMistake.disabled = true;
      nextCoachMistake.textContent = "Preparing next activity…";
      await session.recordedDaily;
      if (coachSession !== session || location.pathname !== "/puzzles") return;
      await coachStorage("session:" + (practiceAccount ?? "guest"), null);
      if (coachSession !== session || location.pathname !== "/puzzles") return;
      await dailyTraining.advance(daily);
      if (coachSession === session && location.pathname === "/puzzles") {
        openWorkspace("/home");
        clearCoachSession();
      }
      return;
    }
    clearCoachSession();
    coachStorage("session:" + (practiceAccount ?? "guest"), null);
    setText("#puzzle-load-status", puzzleFallbackText + (feed.error ? " " + feed.error : ""));

  } else {
    session.index = next;
    session.resolution = undefined;
    session.recordedDaily = undefined;
    session.ratingResult = undefined;
    session.hint = undefined;
    showCoachMistake();
  }
});

function updateBoardReviewButton() {
  reviewBoardLine.disabled = analyzeButton.disabled || preparingBoardReview || !activePosition?.moves.length || Boolean(retry.active);
}

function moveComments(move) {
  return { before: move?.comment_before ?? "", after: move?.comment ?? "" };
}

function boardComments() {
  if (preview) return [...preview.comments, ...Array.from({ length: preview.step }, () => moveComments())];
  if (exploration) {
    return [...exploration.originComments, ...Array.from(
      { length: exploration.step }, (_, index) => ({
        before: exploration.commentsBefore[index] ?? "", after: exploration.comments[index] ?? "",
      })
    )];
  }
  return activePosition.moves.map((_, index) => moveComments(game?.moves[index]));
}

function applyLineComments(payload, annotations) {
  payload.games[0].moves.forEach((move, index) => {
    const { before, after } = annotations[index] ?? moveComments();
    move.comment_before = before;
    move.comment = after;
  });
}

function exportBoard(position = activePosition, comments = boardComments()) {
  return postJSON("/api/position/export", {
    ...position,
    white: (game?.headers.White || "White").slice(0, 200),
    black: (game?.headers.Black || "Black").slice(0, 200),
    comments: comments.map(({ after }) => after.slice(0, 500)),
    comments_before: comments.map(({ before }) => before.slice(0, 500)),
  });
}

for (const format of ["pgn", "fen"]) {
  document.querySelector("#copy-board-" + format).addEventListener("click", async () => {
    try {
      const data = await exportBoard();
      try {
        await navigator.clipboard.writeText(data[format]);
        exportStatus.textContent = format.toUpperCase() + " copied.";
      } catch {
        window.prompt("Copy " + format.toUpperCase(), data[format]);
      }
    } catch (error) {
      exportStatus.textContent = error.message;
    }
  });
}

reviewBoardLine.addEventListener("click", async () => {
  updateBoardReviewButton();
  if (reviewBoardLine.disabled) return;
  preparingBoardReview = true;
  updateBoardReviewButton();
  exportStatus.textContent = "Preparing board moves…";
  try {
    const annotations = boardComments();
    const { pgn } = await exportBoard(activePosition, annotations);
    await reviewGame(pgn, { player: reviewPlayer, annotations });
  } catch (error) {
    exportStatus.textContent = error.message;
  } finally {
    preparingBoardReview = false;
    updateBoardReviewButton();
  }
});

function closeMoveMenu() {
  moveActions.hidden = true;
}

function openMoveMenu(event, actions) {
  moveMenu = { ...actions, trigger: event.currentTarget };
  moveActions.hidden = false;
  const bounds = event.currentTarget.getBoundingClientRect();
  const x = event.clientX || bounds.left;
  const y = event.clientY || bounds.bottom;
  moveActions.style.left = Math.max(4, Math.min(x, window.innerWidth - moveActions.offsetWidth - 4)) + "px";
  moveActions.style.top = Math.max(4, Math.min(y, window.innerHeight - moveActions.offsetHeight - 4)) + "px";
  moveActions.querySelector("button").focus({ preventScroll: true });
}

document.addEventListener("pointerdown", event => {
  if (!moveActions.contains(event.target)) closeMoveMenu();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !moveActions.hidden) {
    closeMoveMenu();
    moveMenu.trigger.focus({ preventScroll: true });
  }
});
window.addEventListener("resize", closeMoveMenu);
window.addEventListener("scroll", closeMoveMenu, true);

moveActions.addEventListener("click", event => {
  const action = event.target.dataset.moveAction;
  if (!action) return;
  const actions = moveMenu;
  closeMoveMenu();
  if (action === "edit") actions.edit();
  else if (action === "continue") actions.continue();
  else if (action === "remove") {
    if (window.confirm("Delete this move and check whether the rest of the game is still legal?")) actions.remove();
  } else {
    applyAnnotation = comment => actions.apply(action, comment);
    annotationDialog.returnValue = "";
    moveComment.value = actions.comment(action) ?? "";
    setText("#move-annotation-title", action === "before" ? "Comment before" : "Comment after");
    annotationDialog.showModal();
    moveComment.focus();
  }
});

annotationDialog.addEventListener("close", () => {
  if (annotationDialog.returnValue === "save") applyAnnotation(moveComment.value.trim());
});

async function reviseReviewedMove(index, replacement) {
  if (analyzeButton.disabled) return;
  const position = gamePositionBefore(index);
  const suffix = game.moves.slice(index + 1);
  const annotations = game.moves.slice(0, index).map(moveComments);
  if (replacement) annotations.push(moveComments(game.moves[index]));
  annotations.push(...suffix.map(moveComments));
  try {
    const { pgn, moves } = await postJSON("/api/position/edit", {
      ...position, replacement, following: suffix.map(move => move.played_move.uci),
      white: game.headers.White || "White", black: game.headers.Black || "Black",
      comments: annotations.map(item => item.after.slice(0, 500)),
      comments_before: annotations.map(item => item.before.slice(0, 500)),
    });
    if (moves.length) {
      await reviewGame(pgn, { edited: true, player: reviewPlayer });
    } else await reviewFen(position.fen, { edited: true });
  } catch (error) {
    if (!replacement && suffix.length && window.confirm(error.message + " Delete this move and the rest of the line instead?")) {
      if (position.moves.length) {
        const { pgn } = await exportBoard(position, annotations.slice(0, index));
        await reviewGame(pgn, { edited: true, player: reviewPlayer });
      } else await reviewFen(position.fen, { edited: true });
    } else report(error.message, true);
  }
}

connectSavedGames({
  busy: () => analyzeButton.disabled,
  startCollectionPractice: startMistakeSession,
  currentReview() {
    return game && analysis ? {
      pgn: reviewedPgn, game_index: currentGameIndex, analysis: { ...analysis, games: [game] },
    } : null;
  },
  async currentLine() {
    if (analyzeButton.disabled) throw new Error("Wait for the current analysis to finish.");
    const position = activePosition;
    if (!position.moves.length) {
      return { pgn: position.fen, game_index: 0, analysis: null };
    }
    const annotations = boardComments();
    const { pgn } = await exportBoard(position, annotations);
    const lineAnalysis = await runReview(options => analyzePgn(pgn, engineSettings(preferences), options));
    applyLineComments(lineAnalysis, annotations);
    report("");
    return { pgn, game_index: 0, analysis: lineAnalysis };
  },
  async onOpen({ pgn, analysis: savedAnalysis, side }, edit) {
    if (analyzeButton.disabled) throw new Error("Wait for the current analysis to finish.");
    const fen = /^\S+(?:\s+\S+){5}$/.test(pgn.trim()) && pgn.includes("/");
    openWorkspace("/review", false);
    if (!savedAnalysis && fen) {
      await reviewFen(pgn, { side });
      importFormat.value = "fen";
      updateImportFormat();
      pgnInput.value = pgn;
      return;
    }
    if (edit || !savedAnalysis) {
      if (!await reviewGame(pgn, { player: { side } })) {
        throw new Error(statusMessage.textContent || "The saved game couldn’t be analyzed.");
      }
    } else applyGameReview(savedAnalysis, pgn, engineSettings(preferences), { player: { side } });
    showReviewView(true);
    importFormat.value = "pgn";
    updateImportFormat();
    pgnInput.value = pgn;
  },
});

async function reviewFen(text, { edited = false, side } = {}) {
  if (analyzeButton.disabled) return;
  setImportBusy(true);
  report("Validating the position…");
  try {
    const position = await postJSON("/api/position", { fen: text, moves: [] });
    retry.cancel();
    clearCoachSession();
    reviewPlayer = side ? { side } : undefined;
    orientationOverride = undefined;
    importedRoot = position.fen;
    game = null;
    analysis = null;
    document.dispatchEvent(new CustomEvent("chessplease-review", { detail: { edited } }));
    gameExplorations.clear();
    currentGameIndex = undefined;
    reviewedPgn = null;
    moveIndex = -1;
    preview = null;
    exploration = null;
    moveButtons = [];
    movesList.replaceChildren();
    criticalMoments = [];
    missedMateIndices = [];
    results.hidden = true;
    importer.close();
    settingsPanel.close();
    appliedEngine = engineSettings(preferences);
    document.querySelector("#engine-status").removeAttribute("title");
    setText("#engine-status", "Stockfish");
    orientBoard();
    showPlayers();
    updateComparison();
    updateCritical();
    showPosition();
    report("");
  } catch (error) {
    report(error.message || "Could not load this FEN.", true);
  } finally {
    setImportBusy(false);
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (importFormat.value === "fen") reviewFen(pgnInput.value.trim());
  else reviewGame(pgnInput.value);
});

reanalyze.addEventListener("click", () => {
  if (retry.active || analyzeButton.disabled) return;
  if (reviewedPgn) {
    settingsPanel.close();
    reviewGame(reviewedPgn, { preserve: true });
  } else {
    appliedEngine = engineSettings(preferences);
    positionKey = null;
    settingsPanel.close();
    updateEngineControls();
    showPosition();
  }
});

settingsPanel.addEventListener("change", event => {
  const input = event.target;
  if (!input.dataset.preference) return;
  const value = input.type === "checkbox" ? input.checked : Number(input.value);
  preferences = preferenceStore.update({ [input.dataset.preference]: value });
  applyPreferences();
});

document.querySelector("#restore-preferences").addEventListener("click", () => {
  preferences = preferenceStore.reset();
  applyPreferences();
});

const openSettings = document.querySelector("#open-settings");
const settingsTabs = [...settingsPanel.querySelectorAll('[role="tab"]')];

function selectSettingsTab(selected) {
  for (const tab of settingsTabs) {
    const active = tab === selected;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
}

for (const [index, tab] of settingsTabs.entries()) {
  tab.addEventListener("click", () => selectSettingsTab(tab));
  tab.addEventListener("keydown", event => {
    const last = settingsTabs.length - 1;
    const nextIndex = {
      ArrowLeft: (index + last) % settingsTabs.length,
      ArrowRight: (index + 1) % settingsTabs.length,
      Home: 0,
      End: last
    }[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    selectSettingsTab(settingsTabs[nextIndex]);
    settingsTabs[nextIndex].focus();
  });
}

openSettings.addEventListener("click", () => {
  terminology.close();
  variantPreview.close();
  settingsPanel.showModal();
  settingsTabs.find(tab => tab.getAttribute("aria-selected") === "true").focus();
});
settingsPanel.addEventListener("close", () => openSettings.focus({ preventScroll: true }));

function updateCritical() {
  criticalNav.hidden = !preferences.criticalMoments || Boolean(retry.active) || !criticalMoments.length;
  nextMate.hidden = !preferences.criticalMoments || Boolean(retry.active) || !missedMateIndices.length;
  document.querySelector("#coaching-moments").hidden = !preferences.criticalMoments;
  previousCritical.disabled = !criticalMoments.some(moment => moment.ply - 1 < moveIndex);
  nextCritical.disabled = !criticalMoments.some(moment => moment.ply - 1 > moveIndex);
  const index = criticalMoments.findIndex(moment => moment.ply === moveIndex + 1);
  setText("#critical-status", index < 0 ? criticalMoments.length + " critical moments" :
    (index + 1) + " / " + criticalMoments.length + " · " + criticalMoments[index].title);
}

function paintCoaching() {
  const sides = document.querySelector("#coaching-sides");
  const moments = document.querySelector("#coaching-moments");
  sides.replaceChildren();
  moments.replaceChildren();
  if (!game?.coaching) return;
  for (const side of ["white", "black"]) {
    const record = game.coaching.sides[side];
    const note = document.createElement("p");
    const subject = side === "white" ? "White" : "Black";
    const opportunities = (record.grades.miss ?? 0) + (record.grades.mistake ?? 0) + (record.grades.blunder ?? 0);
    const strong = (record.grades.best ?? 0) + (record.grades.great ?? 0) + (record.grades.brilliant ?? 0);
    note.textContent = subject + ": " + strong + " best, great, or brilliant moves · " +
      opportunities + " misses, mistakes, or blunders.";
    if (record.themes.length) note.textContent += " Review: " + record.themes.map(theme => theme.title.toLowerCase()).join(", ") + ".";
    sides.append(note);
  }
  for (const moment of criticalMoments) {
    const move = game.moves[moment.ply - 1];
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = positionMoveName(move, move.played_move.san) + " · " + moment.title;
    button.addEventListener("click", () => selectMove(moment.ply - 1, true));
    row.append(button);
    moments.append(row);
  }
}

previousCritical.addEventListener("click", () => {
  const moment = criticalMoments.findLast(item => item.ply - 1 < moveIndex);
  if (moment) selectMove(moment.ply - 1, true);
});
nextCritical.addEventListener("click", () => {
  const moment = criticalMoments.find(item => item.ply - 1 > moveIndex);
  if (moment) selectMove(moment.ply - 1, true);
});

function recordExercise(outcome, solved) {
  const active = retry.active;
  if (!active) return;
  const session = coachSession;
  const entry = session?.feed.positions[session.index] ?? {
    review: { side: active.move.color, result: { games: [game] } }, move: active.move,
  };
  if (session?.ratingResult && !solved) return;
  if (!session && active.recorded && !solved) return;
  active.recorded = true;
  const existing = session?.ratingResult;
  const result = existing ?? {};
  if (session) session.ratingResult = result;
  const daily = entry.daily?.day;
  puzzleProgress.record(entry, { outcome, solved, daily }).then(record => {
    if (session && coachSession === session && session.ratingResult === result) {
      if (record?.change) result.message = `Puzzle rating ${record.rating} (${record.change > 0 ? "+" : ""}${record.change})`;
      else result.message ??= puzzleProgress.label();
      setText("#puzzle-rating-status", result.message);
      persistPractice();
    }
  }).catch(error => {
    if (session && coachSession === session && session.ratingResult === result) {
      session.ratingResult = existing;
      setText("#puzzle-rating-status", error.message);
      persistPractice();
    }
  });
  if (session) persistPractice();
}

function finishRetry(message, reveal = false, attempt) {
  if (!retry.active) return;
  const coachMove = retry.active.coachMove;
  // Keep the puzzle facing the same way when switching to its solution.
  if (coachMove) orientationOverride = blackAtBottom;
  retry.cancel();
  hintSquare = undefined;
  const recommendation = coachMove && reveal && !attempt ? " Stockfish recommends " + coachMove.best_move.san + "." : "";
  squareReferences.render(document.querySelector("#retry-feedback"), message + recommendation);
  if (coachMove && coachSession) {
    coachSession.resolution = { message, reveal, attempt };
    persistPractice();
    nextCoachMistake.hidden = false;
    nextCoachMistake.textContent = !coachSession.feed.loading && coachSession.index + 1 === coachSession.feed.positions.length
      ? (coachSession.feed.positions[coachSession.index].daily ? "Continue plan"
        : coachSession.label === "Rated puzzles" ? "Next puzzle" : "Finish practice") : "Next mistake";
  }
  updateComparison(game?.moves[moveIndex]);
  updateCritical();
  updateEngineControls();
  if (attempt && attempt.uci !== coachMove.best_move.uci) showComparison("attempt", attempt);
  else if (coachMove || reveal) showSuggestion();
  else showPosition();
}

function beginRetry(move, coachPractice = false, daily, original = false) {
  if (!coachPractice && !canRetry(move)) return;
  terminology.close();
  variantPreview.close();
  hintSquare = undefined;
  const choices = daily?.type === "blunders"
    ? [move.best_move, move.played_move].sort((a, b) => a.uci.localeCompare(b.uci) * (coachSession.index % 2 ? -1 : 1))
    : undefined;
  document.querySelector("#daily-candidates").hidden = !choices;
  document.querySelector("#retry-played").hidden = Boolean(daily) || original;
  if (choices) squareReferences.render(document.querySelector("#daily-candidates"), "Blue: " + choices[0].san + " · Gold: " + choices[1].san);
  squareReferences.render(document.querySelector("#retry-played"), "You played " + positionMoveName(move, move.played_move.san) + ".");
  const hint = coachSession?.hint;
  if (hint === "piece") hintSquare = move.best_move.uci.slice(0, 2);
  squareReferences.render(document.querySelector("#retry-hint"), hintSquare ? "Look at the piece on " + hintSquare + "." : "");
  document.querySelector("#hint-tactic").hidden = !tacticHint(move);
  setText("#retry-title", coachPractice && !original ? "Practice this mistake" : "Find the best move");
  retry.start({
    position: gamePositionBefore(moveIndex), fen: move.position_fen,
    move, choices, hint, coachMove: coachPractice ? move : undefined,
  });
  if (!coachPractice) {
    inlinePuzzlePreparation?.abort();
    inlinePuzzlePreparation = new AbortController();
    preparePuzzlePosition(move, retry.active.position, inlinePuzzlePreparation.signal);
  }
  setText("#retry-feedback", "");
  updateComparison(move);
  updateCritical();
  updateEngineControls();
  showPosition();
  revealBoard();
}
const hintTactics = { fork: "Look for a fork.", skewer: "Look for a skewer.",
  double_attack: "Look for a double attack.", discovered_attack: "Look for a discovered attack.",
  forced_mating_combination: "Look for a forced mate.", hanging_piece: "Check for an undefended piece." };

function tacticHint(move) {
  return (move.tactics ?? []).find(finding => finding.action === "missing" && hintTactics[finding.concept_id]);
}

function rememberHint(hint) {
  if (!retry.active) return;
  retry.active.hint = hint;
  if (coachSession) {
    coachSession.hint = hint;
    persistPractice();
  }
}

document.querySelector("#hint-piece").addEventListener("click", () => {
  hintSquare = retry.active?.move.best_move.uci.slice(0, 2);
  if (hintSquare) {
    rememberHint("piece");
    drawBoard();
    squareReferences.render(document.querySelector("#retry-hint"), "Look at the piece on " + hintSquare + ". A solve can earn up to 2 points.");
  }
});
document.querySelector("#hint-tactic").addEventListener("click", () => {
  const finding = retry.active && tacticHint(retry.active.move);
  if (finding) {
    if (retry.active.hint !== "piece") rememberHint("tactic");
    setText("#retry-hint", hintTactics[finding.concept_id]);
  }
});

startRetry.addEventListener("click", () => {
  if (preferences.findBetterMove) beginRetry(game?.moves[moveIndex]);
});
document.querySelector("#skip-retry").addEventListener("click", () => {
  recordExercise("skip", false);
  finishRetry("Skipped.");
});
document.querySelector("#reveal-retry").addEventListener("click", () => {
  recordExercise("miss", false);
  finishRetry("Solution revealed.", true);
});

fetch("/api/concepts")
  .then(response => response.ok ? response.json() : null)
  .then(registry => {
    concepts = registry ?? undefined;
    updateComparison(game?.moves[moveIndex]);
    showLivePanel();
  })
  .catch(() => { /* The plain explanation remains readable. */ });

document.querySelector("#download").addEventListener("click", () => {
  if (!analysis) return;
  const blob = new Blob([JSON.stringify(analysis, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "chessplease-analysis.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

applyPreferences();
showPosition();
if (location.pathname === "/puzzles") enterPuzzles();

async function importScoresheet() {
  if (!isReviewWorkspace(location.pathname) || new URLSearchParams(location.search).get("source") !== "scoresheet") return;
  let pgn;
  try { pgn = sessionStorage.getItem("chessplease.scoresheet.review"); } catch { /* PGN upload remains available. */ }
  history.replaceState(history.state, "", "/review");
  renderWorkspace();
  if (!pgn) {
    report("No scoresheet draft found in this tab. Open Scoresheet or import a PGN.");
    return;
  }
  importFormat.value = "pgn";
  updateImportFormat();
  pgnInput.value = pgn;
  await reviewGame(pgn);
  if (location.pathname === "/review" && reviewedPgn === pgn) {
    try { sessionStorage.removeItem("chessplease.scoresheet.review"); } catch { /* The game is already loaded. */ }
  }
}
importScoresheet();
