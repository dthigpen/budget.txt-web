/**
 * Application state and document mutations.
 *
 * State lives in signals so views stay dumb; the file text stays the source of
 * truth. Every mutation edits whole lines and records a line-level operation so
 * undo and conflict review can explain what changed.
 */
import { computed, signal } from "@preact/signals";
import {
  FORMAT_VERSION,
  createRecord,
  parseDocument,
  serializeNode,
  setKeyword,
} from "./budgetTxt.js";
import {
  appendLine,
  deleteLine,
  ensureHeader,
  insertLine,
  replaceLine,
  sortRecords,
  splitLines,
} from "./docText.js";
import { todayISO } from "./dates.js";
import { evaluate, monthReport } from "./model.js";
import { formatAmount, formatMoney } from "./money.js";
import {
  DEFAULT_FILE_NAME,
  isServerKey,
  loadDocuments,
  loadJson,
  localKey,
  parseFileKey,
  sanitizeFileName,
  saveDocuments,
  saveJson,
  serverKey,
} from "./localDocs.js";
import { loadLastList, saveLastList } from "./lastList.js";
import { buildDistribution, totalOf } from "./allocation.js";
import { recordOperation } from "./lineHistory.js";
import {
  classifyRemoteContent,
  markQueueStatus,
  queueWrite,
  settlePendingWrite,
} from "./syncQueue.js";
import { listFiles, login, readFile, writeFile } from "./server.js";

export const STORAGE_KEYS = {
  documents: "budget-txt-web.documents",
  server: "budget-txt-web.server",
  queue: "budget-txt-web.pending-sync",
  etags: "budget-txt-web.server-etags",
  history: "budget-txt-web.line-history",
  exportReminder: "budget-txt-web.export-reminder",
};

const EMPTY_SETTINGS = {
  base: "",
  username: "",
  token: "",
  knownFiles: [],
  selectedFiles: [],
  defaultAccount: "",
};

let storage = typeof localStorage === "undefined" ? null : localStorage;

/** Swaps the storage backend (tests pass a fake). */
export function setStorage(next) {
  storage = next;
}

function readDocuments() {
  return storage ? loadDocuments(storage) : {};
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

export const documents = signal({});
export const currentKey = signal("");
export const settings = signal({ ...EMPTY_SETTINGS });
export const pendingQueue = signal({});
export const serverEtags = signal({});
export const lineHistory = signal({});
export const storageError = signal("");
export const notice = signal(null);
export const remote = signal({
  status: "signed-out",
  message: "",
  lastSyncAt: null,
  busy: false,
});
export const today = signal(todayISO());
export const view = signal("envelopes");
export const month = signal(todayISO().slice(0, 7));
export const dialog = signal(null);
export const undoEntry = signal(null);
/** Per-file record of "we already told the user to export this". */
export const exportReminders = signal({});

/**
 * Content for a brand-new document: the writer profile says generated files
 * declare their format version, so the app's own files say what grammar they
 * are written in.
 */
export function newDocumentContent() {
  return ensureHeader("", { version: FORMAT_VERSION, currency: "" });
}

export const currentContent = computed(
  () => documents.value[currentKey.value] ?? "",
);
export const currentModel = computed(() =>
  evaluate(parseDocument(currentContent.value), { today: today.value }),
);
export const currentMonthReport = computed(() =>
  monthReport(currentModel.value, month.value),
);
export const fileKind = computed(() => parseFileKey(currentKey.value).kind);
export const isSignedIn = computed(() => Boolean(settings.value.token));
export const queuedForCurrent = computed(
  () => pendingQueue.value[currentKey.value] ?? null,
);
export const localFiles = computed(() =>
  Object.keys(documents.value)
    .filter((key) => key.startsWith("local:"))
    .map((key) => ({ key, name: parseFileKey(key).path })),
);
export const serverFiles = computed(() =>
  Object.keys(documents.value)
    .filter(isServerKey)
    .map((key) => ({ key, ...parseFileKey(key) })),
);

// ---------------------------------------------------------------------------
// Boot and persistence
// ---------------------------------------------------------------------------

export function refreshToday() {
  const value = todayISO();
  if (value !== today.value) {
    today.value = value;
    month.value = value.slice(0, 7);
  }
}

export function boot() {
  documents.value = readDocuments();
  settings.value = {
    ...EMPTY_SETTINGS,
    ...(storage ? loadJson(storage, STORAGE_KEYS.server, {}) : {}),
  };
  pendingQueue.value = storage ? loadJson(storage, STORAGE_KEYS.queue, {}) : {};
  serverEtags.value = storage ? loadJson(storage, STORAGE_KEYS.etags, {}) : {};
  lineHistory.value = storage
    ? loadJson(storage, STORAGE_KEYS.history, {})
    : {};
  exportReminders.value = storage
    ? loadJson(storage, STORAGE_KEYS.exportReminder, {})
    : {};

  const keys = Object.keys(documents.value);
  const remembered = storage ? loadLastList(storage, "") : "";
  const key = keys.includes(remembered)
    ? remembered
    : keys.includes(localKey(DEFAULT_FILE_NAME))
      ? localKey(DEFAULT_FILE_NAME)
      : (keys[0] ?? "");

  if (key) {
    currentKey.value = key;
  } else {
    documents.value = { [localKey(DEFAULT_FILE_NAME)]: newDocumentContent() };
    currentKey.value = localKey(DEFAULT_FILE_NAME);
    persistDocuments(documents.value);
  }
  remote.value = {
    ...remote.value,
    status: settings.value.token ? "idle" : "signed-out",
  };
  refreshToday();
}

function persistDocuments(next) {
  if (!storage) return;
  try {
    saveDocuments(storage, next);
    storageError.value = "";
  } catch {
    storageError.value =
      "The browser refused to save this file. Export it to keep a copy.";
  }
}

/** Updates settings and persists them immediately. */
export function updateSettings(patch) {
  settings.value = { ...settings.value, ...patch };
  persistAuxiliary();
}

function persistAuxiliary() {
  if (!storage) return;
  saveJson(storage, STORAGE_KEYS.server, settings.value);
  saveJson(storage, STORAGE_KEYS.queue, pendingQueue.value);
  saveJson(storage, STORAGE_KEYS.etags, serverEtags.value);
  saveJson(storage, STORAGE_KEYS.history, lineHistory.value);
}

let noticeTimer = null;
let noticeSequence = 0;
let reminderTimer = null;

/** One message channel for the whole app; newer messages replace older ones. */
export function announce(
  message,
  { kind = "info", timeout = 6000, action = null, onDismiss = null } = {},
) {
  noticeSequence += 1;
  const id = noticeSequence;
  notice.value = { id, message, kind, action, onDismiss };
  if (noticeTimer) clearTimeout(noticeTimer);
  if (timeout > 0) {
    noticeTimer = setTimeout(() => {
      if (notice.value?.id === id) notice.value = null;
    }, timeout);
  }
  return id;
}

export function dismissNotice() {
  const pending = notice.value?.onDismiss;
  notice.value = null;
  if (noticeTimer) clearTimeout(noticeTimer);
  if (typeof pending === "function") pending();
}

// ---------------------------------------------------------------------------
// Document mutations
// ---------------------------------------------------------------------------

export function insertRecordInto(content, node) {
  return appendLine(content, serializeNode(node));
}

export function updateRecordIn(content, lineIndex, node) {
  return replaceLine(content, lineIndex, serializeNode(node));
}

export function removeRecordFrom(content, lineIndex) {
  return deleteLine(content, lineIndex);
}

/** Writes new document text, recording an undo point and queueing remote sync. */
export function setContent(key, content, { label = "", undoable = true } = {}) {
  const existing = documents.value[key];
  const before = existing ?? "";
  // A brand-new but empty document still has to be created, so only treat this
  // as a no-op when the key already existed with identical content.
  if (existing !== undefined && content === before) return false;
  const next = { ...documents.value, [key]: content };
  persistDocuments(next);
  documents.value = next;

  if (label) {
    lineHistory.value = recordOperation(lineHistory.value, {
      key,
      label,
      before,
      after: content,
    });
  }
  if (undoable) setUndo(key, before, label);
  if (isServerKey(key)) {
    queueRemoteWrite(key, content, before);
    drainQueue();
  }
  persistAuxiliary();
  return true;
}

let undoTimer = null;

function setUndo(key, content, label) {
  undoEntry.value = { key, content, label, at: Date.now() };
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoEntry.value = null;
  }, 15000);
}

export function undoLast() {
  const entry = undoEntry.value;
  if (!entry) return;
  undoEntry.value = null;
  if (undoTimer) clearTimeout(undoTimer);
  setContent(entry.key, entry.content, { label: "", undoable: false });
  announce("Reverted the last change.", { kind: "info", timeout: 3000 });
}

/** Applies a mutation to the current document. */
export function editCurrent(mutate, label) {
  const key = currentKey.value;
  if (!key) return false;
  return setContent(key, mutate(documents.value[key] ?? ""), { label });
}

export function addRecord(node, label) {
  const changed = editCurrent(
    (content) => insertRecordInto(content, node),
    label,
  );
  if (changed) maybeRemindToExport();
  return changed;
}

export function updateRecord(lineIndex, node, label) {
  return editCurrent(
    (content) => updateRecordIn(content, lineIndex, node),
    label,
  );
}

export function removeRecord(lineIndex, label) {
  return editCurrent((content) => removeRecordFrom(content, lineIndex), label);
}

export function sortCurrentDocument() {
  const changed = editCurrent(
    (content) => sortRecords(content),
    "Sorted the file by date",
  );
  announce(changed ? "Records sorted by date." : "Nothing to sort.", {
    kind: "info",
    timeout: 3000,
  });
}

/** Records the operations needed to describe an edit in the conflict view. */
export function documentOperationLabel(verb, values) {
  const amount = values?.amount ?? "";
  switch (verb) {
    case "allocate":
      return `Brought ${amount} into the budget`;
    case "assign":
      return `Assigned ${amount} to ${values?.envelope ?? ""}`;
    case "spend":
      return `Spent ${amount} from ${values?.envelope ?? ""}`;
    case "move":
      return `Moved ${amount} from ${values?.from ?? ""} to ${values?.to ?? ""}`;
    case "unassign":
      return `Unassigned ${amount} from ${values?.envelope ?? ""}`;
    case "deallocate":
      return `Took ${amount} out of the budget`;
    case "envelope":
      return `Defined envelope ${values?.envelope ?? ""}`;
    case "close":
      return `Closed envelope ${values?.envelope ?? ""}`;
    default:
      return "Edited a record";
  }
}

// ---------------------------------------------------------------------------
// Local file management
// ---------------------------------------------------------------------------

export function selectFile(key) {
  // An empty document is still a document, so test for the key, not for content.
  if (!(key in documents.value) && !isServerKey(key)) return;
  currentKey.value = key;
  if (storage) saveLastList(storage, key);
}

export function createLocalFile(rawName) {
  const name = sanitizeFileName(rawName);
  const key = localKey(name);
  if (documents.value[key] !== undefined) {
    announce(`A file named ${name} already exists.`, { kind: "error" });
    return null;
  }
  setContent(key, newDocumentContent(), { label: "", undoable: false });
  selectFile(key);
  announce(`Created ${name}.`, { kind: "info", timeout: 3000 });
  return key;
}

export function renameLocalFile(name, rawNewName) {
  const key = localKey(name);
  const nextName = sanitizeFileName(rawNewName);
  const nextKey = localKey(nextName);
  if (nextKey === key) return false;
  if (documents.value[nextKey] !== undefined) {
    announce(`A file named ${nextName} already exists.`, { kind: "error" });
    return false;
  }
  const content = documents.value[key] ?? "";
  const next = { ...documents.value };
  delete next[key];
  next[nextKey] = content;
  persistDocuments(next);
  documents.value = next;
  if (currentKey.value === key) selectFile(nextKey);
  persistAuxiliary();
  return true;
}

export function deleteLocalFile(name) {
  const key = localKey(name);
  const next = { ...documents.value };
  delete next[key];
  persistDocuments(next);
  documents.value = next;
  const nextQueue = { ...pendingQueue.value };
  delete nextQueue[key];
  pendingQueue.value = nextQueue;
  persistAuxiliary();
  if (currentKey.value === key) {
    const fallback = Object.keys(next)[0];
    if (fallback) selectFile(fallback);
    else {
      documents.value = { [localKey(DEFAULT_FILE_NAME)]: "" };
      selectFile(localKey(DEFAULT_FILE_NAME));
    }
  }
  return true;
}

export function importText(rawName, content) {
  const name = sanitizeFileName(rawName);
  const key = localKey(name);
  setContent(key, content, { label: `Imported ${name}`, undoable: false });
  selectFile(key);
  announce(`Imported ${name}.`, { kind: "success", timeout: 4000 });
  return key;
}

// ---------------------------------------------------------------------------
// Envelope and record helpers
// ---------------------------------------------------------------------------

/**
 * Defines an envelope, changes its budget or note, or clears either.
 *
 * Clearing writes the unquoted `none` sentinel, which stops the previous value
 * from being inherited; omitting a property keeps inheriting it.
 */
export function defineEnvelope(
  name,
  {
    budgetMinor = null,
    clearBudget = false,
    note = "",
    clearNote = false,
    accumulates = null,
    formerly = "",
  } = {},
) {
  const values = { envelope: name };
  const cleared = [];
  if (clearBudget) {
    cleared.push("budget");
  } else if (
    budgetMinor !== null &&
    budgetMinor !== undefined &&
    budgetMinor !== ""
  ) {
    const minor = Math.round(Number(budgetMinor));
    if (!Number.isFinite(minor)) return false;
    values.budget = formatAmount(minor, currentModel.value.precision);
  }
  if (clearNote) cleared.push("note");
  else if (note) values.note = note;
  if (accumulates !== null) {
    values.accumulates = accumulates ? "true" : "false";
  }
  // A rename rides along with the other changes: one dated definition line.
  if (formerly) values.formerly = formerly;
  const node = createRecord({
    date: today.value,
    verb: "envelope",
    values,
    cleared,
  });
  const changed = [
    cleared.length > 0 ? `cleared ${cleared.join(" and ")}` : "",
    values.budget ? `budget ${values.budget}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return addRecord(
    node,
    `Updated envelope ${name}${changed ? ` (${changed})` : ""}`,
  );
}

export function closeEnvelope(name, { returnRemainder = false } = {}) {
  const model = currentModel.value;
  const view = model.envelopeByName.get(name);
  if (!view) return false;
  const lines = [];
  if (returnRemainder && view.available > 0) {
    // The remainder goes back to the pool, not out of the budget: it is still
    // the user's money to assign elsewhere.
    const node = createRecord({
      date: today.value,
      verb: "unassign",
      values: {
        amount: formatAmount(view.available, model.precision),
        envelope: name,
        note: "Remainder on close",
      },
    });
    lines.push(serializeNode(node));
  }
  const closeNode = createRecord({
    date: today.value,
    verb: "close",
    values: { kind: "envelope", envelope: name },
  });
  lines.push(serializeNode(closeNode));
  return editCurrent(
    (content) =>
      lines.reduce((current, line) => appendLine(current, line), content),
    `Closed envelope ${name}`,
  );
}

/**
 * Every name an envelope used to have, mapped to the name it has now, so typing
 * an old name still resolves (and the file gets the current one).
 */
export const envelopeAliases = computed(() => {
  const direct = {};
  for (const rename of currentModel.value.renames) {
    direct[rename.from] = rename.to;
  }
  const resolve = (name) => (direct[name] ? resolve(direct[name]) : name);
  return Object.fromEntries(
    Object.keys(direct).map((name) => [name, resolve(name)]),
  );
});

/** Envelope names for autocompletion: active envelopes first. */
export const envelopeNames = computed(() =>
  currentModel.value.envelopes
    .filter((entry) => entry.active)
    .map((entry) => entry.name),
);

export const allEnvelopeNames = computed(() =>
  currentModel.value.envelopes.map((entry) => entry.name),
);

// ---------------------------------------------------------------------------
// Remote (Plain File Server) orchestration
// ---------------------------------------------------------------------------

function queueRemoteWrite(key, content, previousContent) {
  const { base, path } = parseFileKey(key);
  pendingQueue.value = queueWrite(pendingQueue.value, key, {
    base,
    path,
    content,
    etag: serverEtags.value[key] ?? null,
    baseContent: previousContent ?? "",
  });
  persistAuxiliary();
}

export async function signIn(base, username, password) {
  const normalized = String(base ?? "").trim();
  if (!normalized) throw new Error("Enter the server URL.");
  const { token } = await login(normalized, username, password);
  if (!token) throw new Error("The server did not return a token.");
  settings.value = {
    ...settings.value,
    base: normalized,
    username,
    token,
  };
  persistAuxiliary();
  remote.value = { ...remote.value, status: "idle", message: "" };
  announce("Signed in to the file server.", { kind: "success" });
  drainQueue();
  return token;
}

export function signOut({ forget = false } = {}) {
  settings.value = forget
    ? { ...EMPTY_SETTINGS }
    : { ...settings.value, token: "" };
  persistAuxiliary();
  remote.value = { ...remote.value, status: "signed-out", message: "" };
  if (forget) {
    serverEtags.value = {};
    persistAuxiliary();
  }
}

function setRemote(patch) {
  remote.value = { ...remote.value, ...patch };
}

/** Reads one known server file, reconciling with local edits. */
export async function refreshRemote(key) {
  const { base, path } = parseFileKey(key);
  const token = settings.value.token;
  if (!token || !base) return null;
  const localContent = documents.value[key] ?? "";
  const queued = pendingQueue.value[key];
  const remoteRead = await readFile(base, token, path, serverEtags.value[key]);
  const action = classifyRemoteContent(localContent, queued, remoteRead);

  if (remoteRead.etag) {
    serverEtags.value = { ...serverEtags.value, [key]: remoteRead.etag };
  }

  switch (action) {
    case "fast-forward": {
      const next = { ...documents.value, [key]: remoteRead.content ?? "" };
      documents.value = next;
      persistDocuments(next);
      return action;
    }
    case "already-synced": {
      pendingQueue.value = settlePendingWrite(
        pendingQueue.value,
        key,
        pendingQueue.value[key]?.content ?? localContent,
        remoteRead.etag,
      );
      return action;
    }
    case "conflict": {
      pendingQueue.value = markQueueStatus(
        pendingQueue.value,
        key,
        "conflict",
        "The server copy changed while this device had unsaved edits.",
      );
      setRemote({
        status: "conflict",
        message: "This file changed on the server. Review the differences.",
      });
      return action;
    }
    case "deleted": {
      if (queued) {
        pendingQueue.value = markQueueStatus(
          pendingQueue.value,
          key,
          "conflict",
          "The file no longer exists on the server.",
        );
        setRemote({
          status: "conflict",
          message: "The server file was deleted.",
        });
      }
      return action;
    }
    default:
      return action;
  }
}

/** Pushes queued writes; stops at the first conflict so data is not lost. */
export async function drainQueue() {
  if (remote.value.busy) return;
  const queue = pendingQueue.value;
  const keys = Object.keys(queue);
  if (keys.length === 0) return;
  const token = settings.value.token;
  if (!token) {
    setRemote({
      status: "signed-out",
      message: "Sign in to sync changes to the server.",
    });
    return;
  }
  setRemote({ busy: true, status: "syncing", message: "" });
  try {
    for (const key of keys) {
      const entry = pendingQueue.value[key];
      if (!entry || entry.status === "conflict") continue;
      const { base, path } = parseFileKey(key);
      try {
        const response = await writeFile(
          base,
          token,
          path,
          entry.content,
          entry.etag ?? null,
        );
        const etag = response.headers.get("ETag");
        if (etag) serverEtags.value = { ...serverEtags.value, [key]: etag };
        pendingQueue.value = settlePendingWrite(
          pendingQueue.value,
          key,
          entry.content,
          etag,
        );
      } catch (error) {
        if (error.status === 412 || error.status === 428) {
          pendingQueue.value = markQueueStatus(
            pendingQueue.value,
            key,
            "conflict",
            "The server rejected this write because the file changed.",
          );
          setRemote({
            status: "conflict",
            message: "A server edit needs review before it can sync.",
          });
          persistAuxiliary();
          return;
        }
        if (error.status === 401) {
          settings.value = { ...settings.value, token: "" };
          setRemote({
            status: "error",
            message: "The server session expired. Sign in again.",
          });
          persistAuxiliary();
          return;
        }
        if (error instanceof TypeError) {
          pendingQueue.value = markQueueStatus(
            pendingQueue.value,
            key,
            "error",
            "Offline; the change will sync when the server is reachable.",
          );
          setRemote({
            status: "offline",
            message: "Offline. Changes are saved here and queued.",
          });
          persistAuxiliary();
          return;
        }
        pendingQueue.value = markQueueStatus(
          pendingQueue.value,
          key,
          "error",
          error.message,
        );
        setRemote({ status: "error", message: error.message });
        persistAuxiliary();
        return;
      }
    }
    pendingQueue.value = { ...pendingQueue.value };
    setRemote({ status: "idle", message: "", lastSyncAt: Date.now() });
    persistAuxiliary();
  } finally {
    setRemote({ busy: false });
  }
}

export async function refreshAllRemote() {
  const token = settings.value.token;
  if (!token) return;
  const keys = serverFiles.value.map((entry) => entry.key);
  if (keys.length === 0) {
    setRemote({ status: "idle" });
    return;
  }
  setRemote({ busy: true });
  try {
    for (const key of keys) {
      try {
        await refreshRemote(key);
      } catch (error) {
        if (error.status === 401) {
          settings.value = { ...settings.value, token: "" };
          setRemote({
            status: "error",
            message: "The server session expired. Sign in again.",
          });
          return;
        }
        if (error instanceof TypeError) {
          setRemote({
            status: "offline",
            message: "The server is unreachable.",
          });
          return;
        }
        setRemote({ status: "error", message: error.message });
      }
    }
    await drainQueue();
  } finally {
    setRemote({ busy: false });
    persistAuxiliary();
  }
}

export async function listServerPaths() {
  const { base, token } = settings.value;
  if (!token) throw new Error("Sign in first.");
  const paths = await listFiles(base, token);
  settings.value = {
    ...settings.value,
    knownFiles: [...new Set([...settings.value.knownFiles, ...paths])].sort(),
  };
  persistAuxiliary();
  return paths;
}

/** Opens (and caches) a server file, creating it when missing. */
export async function openServerPath(path, { create = false } = {}) {
  const { base, token } = settings.value;
  if (!token) throw new Error("Sign in first.");
  const clean = String(path ?? "")
    .trim()
    .replace(/^\/+/, "");
  if (!clean) throw new Error("Enter a file path, for example budget.txt.");
  const { content, etag, exists } = await readFile(base, token, clean);
  const key = serverKey(base, clean);
  if (!exists && !create) {
    throw new Error(`${clean} does not exist on the server yet.`);
  }
  if (!exists && create) {
    const response = await writeFile(base, token, clean, "", null);
    const createdEtag = response.headers.get("ETag");
    if (createdEtag) {
      serverEtags.value = { ...serverEtags.value, [key]: createdEtag };
    }
  } else if (etag) {
    serverEtags.value = { ...serverEtags.value, [key]: etag };
  }
  const text = exists ? (content ?? "") : "";
  const next = { ...documents.value, [key]: text };
  documents.value = next;
  persistDocuments(next);
  settings.value = {
    ...settings.value,
    knownFiles: [...new Set([...settings.value.knownFiles, clean])].sort(),
    selectedFiles: [...new Set([...settings.value.selectedFiles, clean])],
  };
  selectFile(key);
  persistAuxiliary();
  return key;
}

/** Resolves a conflict by taking one copy wholesale. */
export async function resolveConflict(key, { use, content } = {}) {
  const { base, path } = parseFileKey(key);
  const token = settings.value.token;
  if (!token) throw new Error("Sign in first.");
  const latest = await readFile(base, token, path);
  if (latest.etag) {
    serverEtags.value = { ...serverEtags.value, [key]: latest.etag };
  }
  if (use === "server") {
    const next = { ...documents.value, [key]: latest.content ?? "" };
    documents.value = next;
    persistDocuments(next);
    const queue = { ...pendingQueue.value };
    delete queue[key];
    pendingQueue.value = queue;
  } else {
    const resolved = content ?? documents.value[key] ?? "";
    const next = { ...documents.value, [key]: resolved };
    documents.value = next;
    persistDocuments(next);
    pendingQueue.value = queueWrite(pendingQueue.value, key, {
      base,
      path,
      content: resolved,
      etag: latest.etag,
      baseContent: latest.content ?? "",
      status: "pending",
    });
  }
  persistAuxiliary();
  setRemote({ status: "idle", message: "" });
  await drainQueue();
}

const EXPORT_REMINDER_THRESHOLD = 20;

export function countLines(text) {
  return splitLines(text).filter((line) => line.trim()).length;
}

/**
 * Sets a file-level `!options` value, editing the existing declaration when
 * there is one and inserting a new one otherwise.
 */
export function setFileOption(option, value) {
  return editCurrent((content) => {
    // Canonical files declare their format version; add it while we are writing
    // options anyway, so the file says which grammar it is written in.
    let source = content;
    const hasVersion = parseDocument(source).nodes.some(
      (node) =>
        node.kind === "declaration" &&
        node.name === "!options" &&
        node.keywords.some((keyword) => keyword.key === "version"),
    );
    if (!hasVersion && option !== "version") {
      source = ensureHeader(source, { version: FORMAT_VERSION, currency: "" });
    }

    const nodes = parseDocument(source).nodes;
    const declaration = nodes.find(
      (node) =>
        node.kind === "declaration" &&
        node.name === "!options" &&
        node.keywords.some((keyword) => keyword.key === option),
    );
    if (declaration) {
      const updated = setKeyword(declaration, option, value);
      return replaceLine(source, declaration.line, serializeNode(updated));
    }
    const lastOptions = [...nodes]
      .reverse()
      .find((node) => node.kind === "declaration" && node.name === "!options");
    const line = `!options ${option}=${value}`;
    if (lastOptions) {
      return insertLine(source, lastOptions.line + 1, line);
    }
    return insertLine(source, 0, line);
  }, `Set ${option}=${value}`);
}

/**
 * Writes a distribution as one undoable edit: one `allocate` for the money
 * being brought into the budget, then one `assign` per envelope.
 */
export function distribute(
  date,
  { allocateMinor = 0, entries, note = "" } = {},
) {
  const model = currentModel.value;
  if (!model.currencyReady) return false;
  const lines = buildDistribution({
    date,
    allocateMinor,
    entries,
    precision: model.precision,
    note,
  });
  if (lines.length === 0) return false;
  const assigned = totalOf(entries);
  const count = entries.filter((entry) => Math.round(entry.minor) > 0).length;
  const label =
    count > 0
      ? `Assigned ${formatMoney(assigned, model.precision, model.fileCurrency)} across ${count} envelope${count === 1 ? "" : "s"}`
      : `Brought ${formatMoney(allocateMinor, model.precision, model.fileCurrency)} into the budget`;
  const changed = editCurrent(
    (content) =>
      lines.reduce((current, line) => appendLine(current, line), content),
    label,
  );
  if (changed) maybeRemindToExport();
  return changed;
}

/** Records that a file has been exported (so the app stops reminding). */
function markExported(key) {
  if (!key) return;
  exportReminders.value = { ...exportReminders.value, [key]: "exported" };
  if (storage)
    saveJson(storage, STORAGE_KEYS.exportReminder, exportReminders.value);
}

export function dismissExportReminder(key = currentKey.value) {
  if (!key) return;
  exportReminders.value = { ...exportReminders.value, [key]: "dismissed" };
  if (storage)
    saveJson(storage, STORAGE_KEYS.exportReminder, exportReminders.value);
}

/** Downloads the given document as a .txt file. */
export function exportFileContent(key = currentKey.value) {
  const content = documents.value[key] ?? "";
  const { path } = parseFileKey(key);
  const name = path || DEFAULT_FILE_NAME;
  if (
    typeof document === "undefined" ||
    typeof URL?.createObjectURL !== "function"
  ) {
    return false;
  }
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  markExported(key);
  announce(`Exported ${name}.`, { kind: "success", timeout: 3000 });
  return true;
}

/**
 * Local files live only in this browser, so once one holds real content and has
 * never been exported, say so once — permanently, until acted on — rather than
 * waiting for a cleared cache to make the point.
 */
export function maybeRemindToExport() {
  const key = currentKey.value;
  if (!key || isServerKey(key)) return false;
  if (exportReminders.value[key]) return false;
  if (countLines(documents.value[key] ?? "") < EXPORT_REMINDER_THRESHOLD)
    return false;
  if (notice.value?.action?.type === "export") return false;
  // Recording a transaction announces its own confirmation, which would
  // immediately replace this reminder. Wait for the channel to clear instead of
  // talking over it (at most one pending retry).
  if (notice.value) {
    if (!reminderTimer) {
      reminderTimer = setTimeout(() => {
        reminderTimer = null;
        maybeRemindToExport();
      }, 1500);
    }
    return false;
  }
  announce(
    "This budget exists only in this browser. Export a copy so clearing site data cannot lose it.",
    {
      kind: "warning",
      timeout: 0,
      action: { type: "export", label: "Export" },
      onDismiss: () => dismissExportReminder(key),
    },
  );
  return true;
}

/** Replaces the current document with the built-in example budget. */
export function loadExampleBudget(exampleContent) {
  return setContent(currentKey.value, exampleContent, {
    label: "Loaded the example budget",
    undoable: true,
  });
}
