const grades = ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"];

function winChance(score) {
  if (score?.type === "mate") return score.mate_in > 0 ? 100 : 0;
  if (score?.type === "cp" && Number.isFinite(score.centipawns)) {
    return 100 / (1 + Math.exp(-0.00368208 * score.centipawns));
  }
}

export function moveAccuracy(move) {
  const best = winChance(move.best_evaluation);
  const played = winChance(move.played_evaluation);
  if (best === undefined || played === undefined) return undefined;
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, best - played)) - 3.1669));
}

export function reviewStats(game) {
  function playerName(color) {
    const name = game.headers[color]?.trim();
    return name && name !== "?" ? name : color;
  }
  const stats = {
    white: { name: playerName("White"), counts: {}, sum: 0, scored: 0 },
    black: { name: playerName("Black"), counts: {}, sum: 0, scored: 0 },
  };
  for (const move of game.moves) {
    const side = stats[move.color];
    const grade = move.classification?.label;
    if (grades.includes(grade)) side.counts[grade] = (side.counts[grade] ?? 0) + 1;
    const accuracy = moveAccuracy(move);
    if (accuracy !== undefined) {
      side.sum += accuracy;
      side.scored++;
    }
  }
  return stats;
}

export function paintOverview(table, game) {
  const { white, black } = reviewStats(game);

  function row(label, whiteValue, blackValue, grade) {
    const item = document.createElement("tr");
    const heading = document.createElement("th");
    heading.scope = label === "Player" ? "col" : "row";
    heading.textContent = label;
    item.append(heading);
    for (const value of [whiteValue, blackValue]) {
      const cell = document.createElement(label === "Player" ? "th" : "td");
      if (label === "Player") cell.scope = "col";
      cell.textContent = value;
      if (grade) cell.className = "overview-grade grade-" + grade;
      item.append(cell);
    }
    return item;
  }

  function accuracy(side) {
    return side.scored ? (side.sum / side.scored).toFixed(1) + "%" : "—";
  }

  const accuracyRow = row("Accuracy", accuracy(white), accuracy(black));
  accuracyRow.title = "Average move accuracy estimated from engine evaluations.";
  table.tHead.replaceChildren(row("Player", white.name, black.name));
  table.tBodies[0].replaceChildren(accuracyRow, ...grades.map(grade =>
    row(grade[0].toUpperCase() + grade.slice(1), white.counts[grade] ?? 0, black.counts[grade] ?? 0, grade)
  ));
}
