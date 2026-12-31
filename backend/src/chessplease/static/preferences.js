// Versioned local storage. A future account sync can provide the same adapter.
export const PREFERENCES_KEY = "chessplease.review.preferences";
export const DEFAULT_PREFERENCES = Object.freeze({
  version: 1,
  showEngineLines: true,
  multipv: 3,
  depth: 14,
  threads: 1,
  hash_mb: 128,
  findBetterMove: false,
  showThreats: false,
  interactiveTerms: true,
  criticalMoments: true,
  variationPreviews: true,
  bestMoveArrows: true,
  blackAtBottom: false,
});

const numericOptions = {
  multipv: [1, 2, 3, 4, 5],
  depth: [8, 10, 12, 14, 16, 18, 20, 22],
  threads: [1, 2, 4, 8],
  hash_mb: [16, 32, 64, 128, 256, 512],
};

export function normalizePreferences(values) {
  const result = { ...DEFAULT_PREFERENCES };
  if (!values || values.version !== result.version) return result;
  for (const [key, fallback] of Object.entries(DEFAULT_PREFERENCES)) {
    if (typeof fallback === "boolean" && typeof values[key] === "boolean") result[key] = values[key];
    if (numericOptions[key]?.includes(values[key])) result[key] = values[key];
  }
  return result;
}

export function createPreferenceStore(storage) {
  let state;
  try {
    state = normalizePreferences(JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? "null"));
  } catch {
    state = { ...DEFAULT_PREFERENCES };
  }
  return {
    get: () => ({ ...state }),
    update(changes) {
      state = normalizePreferences({ ...state, ...changes, version: DEFAULT_PREFERENCES.version });
      try {
        storage?.setItem(PREFERENCES_KEY, JSON.stringify(state));
      } catch {
        // Users can still change preferences for this page when storage is disabled.
      }
      return { ...state };
    },
    reset() {
      return this.update(DEFAULT_PREFERENCES);
    },
  };
}

export function engineSettings(preferences) {
  const { depth, threads, hash_mb, multipv } = preferences;
  return { depth, threads, hash_mb, multipv };
}

export function engineSettingsChanged(preferences, applied) {
  return Object.entries(engineSettings(preferences)).some(([key, value]) => value !== applied[key]);
}
