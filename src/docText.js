/**
 * Text-level editing helpers.
 *
 * Every mutation edits whole lines and leaves every other byte of the file
 * alone. That is what keeps unsupported syntax, comments and hand-written
 * formatting intact when the UI changes a single record.
 */

export function normalizeNewlines(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n");
}

/** Splits into lines, ignoring a single trailing newline. */
export function splitLines(text) {
  const source = normalizeNewlines(text);
  if (source === "") return [];
  const lines = source.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Joins lines with `\n`, adding a trailing newline for non-empty documents. */
export function joinLines(lines) {
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

export function lineAt(text, index) {
  return splitLines(text)[index] ?? "";
}

export function lineCount(text) {
  return splitLines(text).length;
}

export function replaceLine(text, index, replacement) {
  const lines = splitLines(text);
  if (index < 0 || index >= lines.length) return text;
  lines[index] = String(replacement ?? "");
  return joinLines(lines);
}

export function insertLine(text, index, line) {
  const lines = splitLines(text);
  const position = Math.max(0, Math.min(index, lines.length));
  lines.splice(position, 0, String(line ?? ""));
  return joinLines(lines);
}

export function deleteLine(text, index) {
  const lines = splitLines(text);
  if (index < 0 || index >= lines.length) return text;
  lines.splice(index, 1);
  return joinLines(lines);
}

/** Appends a line after the last non-blank line. */
export function appendLine(text, line) {
  const lines = splitLines(text);
  let index = lines.length;
  while (index > 0 && lines[index - 1].trim() === "") index -= 1;
  lines.splice(index, 0, String(line ?? ""));
  return joinLines(lines);
}

/** Appends several lines in order. */
export function appendLines(text, newLines) {
  return newLines.reduce((current, line) => appendLine(current, line), text);
}

/**
 * Applies a list of line edits to a document in one pass.
 *
 * Edits use the original line indices, so callers never have to renumber after
 * each change: `[{index, text}]` replaces, `{index, remove: true}` deletes,
 * and `{insertAt, text}` inserts before that original index.
 */
export function applyEdits(text, edits) {
  const lines = splitLines(text);
  const removals = new Set();
  const replacements = new Map();
  const insertions = new Map();

  for (const edit of edits) {
    if (edit.remove) {
      removals.add(edit.index);
      continue;
    }
    if (edit.insertAt !== undefined) {
      const list = insertions.get(edit.insertAt) ?? [];
      list.push(String(edit.text ?? ""));
      insertions.set(edit.insertAt, list);
      continue;
    }
    replacements.set(edit.index, String(edit.text ?? ""));
  }

  const output = [];
  for (let index = 0; index <= lines.length; index += 1) {
    for (const line of insertions.get(index) ?? []) output.push(line);
    if (index === lines.length) break;
    if (removals.has(index)) continue;
    output.push(
      replacements.has(index) ? replacements.get(index) : lines[index],
    );
  }
  return joinLines(output);
}

/** Validates that the document only ends with one newline. */
export function normalizeDocument(text) {
  const lines = splitLines(text);
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  return joinLines(lines);
}

/**
 * Sorts dated records chronologically while leaving `!` declarations at the
 * top. Physical order has no semantic meaning, so this is presentation only;
 * it is offered as an explicit action, never done implicitly.
 */
export function sortRecords(text) {
  const lines = splitLines(text);
  const declarations = [];
  const dated = [];
  const other = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("!")) declarations.push({ line: trimmed, index });
    else if (/^\d{4}-\d{2}-\d{2}\s/.test(trimmed))
      dated.push({ line: trimmed, index });
    else other.push({ line: trimmed, index });
  });
  dated.sort((a, b) => {
    const dateA = a.line.slice(0, 10);
    const dateB = b.line.slice(0, 10);
    return dateA < dateB ? -1 : dateA > dateB ? 1 : a.index - b.index;
  });
  return joinLines([
    ...declarations.map((entry) => entry.line),
    ...dated.map((entry) => entry.line),
    ...other.map((entry) => entry.line),
  ]);
}

/** Inserts `!options` lines a document is missing (used by the setup flow). */
export function ensureHeader(text, { currency = "", version = "1.0" } = {}) {
  const lines = splitLines(text);
  const hasVersion = lines.some(
    (line) => /^\s*!options\b/.test(line) && /\bversion=/.test(line),
  );
  const hasCurrency = lines.some(
    (line) => /^\s*!options\b/.test(line) && /\bcurrency=/.test(line),
  );
  const additions = [];
  if (version && !hasVersion) additions.push(`!options version=${version}`);
  if (currency && !hasCurrency) additions.push(`!options currency=${currency}`);
  if (additions.length === 0) return text;
  return joinLines([...additions, ...lines]);
}
