/**
 * Browser-local documents, addressed by a stable key.
 *
 * Local files use `local:<name>.txt`; server files use
 * `server:<normalized base>:<path>`. The key is the single document identity for
 * storage, the sync queue, ETags and line history.
 */

export const DEFAULT_FILE_NAME = "budget.txt";
export const DEFAULT_CONTENT = "";

export function normalizeBase(base) {
  return String(base ?? "")
    .trim()
    .replace(/\/+$/, "");
}

export function localKey(name) {
  const trimmed = String(name ?? "").trim() || DEFAULT_FILE_NAME;
  return `local:${trimmed}`;
}

export function serverKey(base, path) {
  return `server:${normalizeBase(base).replace(/\/+$/, "")}:${String(path ?? "").replace(/^\/+/, "")}`;
}

/** @returns {{kind: "local"|"server", path: string, base: string}} */
export function parseFileKey(key) {
  const text = String(key ?? "");
  if (text.startsWith("server:")) {
    const rest = text.slice("server:".length);
    // Bases may themselves contain colons (ports), so split on the last ":"
    // that starts a path-looking segment.
    const match = rest.match(/^(.*?):(\/?[^:]*)$/);
    if (match) return { kind: "server", base: match[1], path: match[2] };
    return { kind: "server", base: "", path: rest };
  }
  return { kind: "local", path: text.replace(/^local:/, ""), base: "" };
}

export function isServerKey(key) {
  return String(key ?? "").startsWith("server:");
}

/** A safe, readable local file name. */
export function sanitizeFileName(name, fallback = DEFAULT_FILE_NAME) {
  const cleaned = String(name ?? "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+/, "");
  if (!cleaned) return fallback;
  return cleaned.endsWith(".txt") ? cleaned : `${cleaned}.txt`;
}

export function loadDocuments(storage) {
  try {
    const raw = storage.getItem("budget-txt-web.documents");
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => typeof value === "string"),
    );
  } catch {
    return {};
  }
}

export function saveDocuments(storage, documents) {
  storage.setItem("budget-txt-web.documents", JSON.stringify(documents));
}

export function loadJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function saveJson(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Callers surface storage failures from saveDocuments; auxiliary state such
    // as ETags is best-effort.
  }
}

/** Logical names of every local file, newest-first file order preserved. */
export function localFileNames(documents) {
  return Object.keys(documents)
    .filter((key) => key.startsWith("local:"))
    .map((key) => parseFileKey(key).path)
    .sort((a, b) => a.localeCompare(b));
}

export function serverFilePaths(documents) {
  return Object.keys(documents)
    .filter(isServerKey)
    .map((key) => parseFileKey(key));
}
