import { searchLivePosition } from "./browser-stockfish.js?v=live";

// Fetch legal moves before enabling board input, then evaluate without blocking it.
export function createLiveBoard({ onLegal, onEvaluation, onError }) {
  let currentRequest;

  async function request(url, body, signal) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal
    });
    const result = await response.json();
    if (!response.ok) {
      const detail = typeof result.detail === "string" ? result.detail : "Could not load this position.";
      throw new Error(detail);
    }
    return result;
  }

  return {
    cancel() { currentRequest?.abort(); },
    async load(position, settings, { evaluate, classifyLast, opponentMistake }) {
      currentRequest?.abort();
      const controller = new AbortController();
      currentRequest = controller;
      try {
        const details = await request("/api/position", position, controller.signal);
        if (controller.signal.aborted) return;
        onLegal(details);
        if (!evaluate) return;
        const evidence = await searchLivePosition(position, details, settings, classifyLast, controller.signal);
        const evaluation = await request("/api/position/browser", {
          ...position, ...evidence, opponent_mistake: opponentMistake
        }, controller.signal);
        if (!controller.signal.aborted) onEvaluation(evaluation);
      } catch (error) {
        if (!controller.signal.aborted) onError(error.message);
      }
    }
  };
}
