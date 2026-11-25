const LAST_LIST_KEY = "budget-txt-web.last-list";

export function loadLastList(storage, fallback) {
  try {
    const saved = storage.getItem(LAST_LIST_KEY);
    return typeof saved === "string" && saved.length > 0 ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function saveLastList(storage, key) {
  try {
    storage.setItem(LAST_LIST_KEY, key);
  } catch {
    // Remembering the last file is a nicety; storage failures are reported
    // elsewhere and must not break saving the budget itself.
  }
}
