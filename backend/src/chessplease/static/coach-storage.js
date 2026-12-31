const database = globalThis.indexedDB && new Promise((resolve, reject) => {
  const request = indexedDB.open("chessplease-coach", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("coach");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
database?.catch(() => {});

export async function coachStorage(key, value) {
  try {
    const db = await database;
    if (!db) return undefined;
    const reading = arguments.length === 1;
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("coach", reading ? "readonly" : "readwrite");
      const store = transaction.objectStore("coach");
      const request = reading ? store.get(key) : store.put(value, key);
      transaction.oncomplete = () => resolve(reading ? request.result : true);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    return undefined;
  }
}

export function normalizePuzzleKey(fen) {
  const fields = fen.split("|", 1)[0].trim().split(/\s+/).slice(0, 4);
  return fields.join(" ");
}

export function puzzleKey({ move }) {
  return normalizePuzzleKey(move.position_fen);
}
