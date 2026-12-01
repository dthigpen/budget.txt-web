import test from "node:test";
import assert from "node:assert/strict";
import {
  appendLine,
  applyEdits,
  deleteLine,
  ensureHeader,
  insertLine,
  joinLines,
  normalizeDocument,
  replaceLine,
  sortRecords,
  splitLines,
} from "./docText.js";

const doc = [
  "!options currency=USD",
  "",
  "2026-01-01 envelope groceries budget=500",
  "2026-09-01 allocate 500 groceries",
  "2026-09-03 spend 42.18 groceries account=visa",
  "",
].join("\n");

test("splits and joins while keeping one trailing newline", () => {
  const lines = splitLines(doc);
  assert.equal(lines.length, 5);
  assert.equal(joinLines(lines), `${lines.join("\n")}\n`);
  assert.deepEqual(splitLines(""), []);
  assert.equal(joinLines([]), "");
  assert.deepEqual(splitLines("a\r\nb\r\n"), ["a", "b"]);
});

test("edits leave every other line untouched", () => {
  const replaced = replaceLine(
    doc,
    4,
    "2026-09-03 spend 40.00 groceries account=visa",
  );
  assert.equal(
    splitLines(replaced)[4],
    "2026-09-03 spend 40.00 groceries account=visa",
  );
  assert.equal(splitLines(replaced)[3], "2026-09-01 allocate 500 groceries");
  assert.equal(splitLines(replaced)[1], "");

  const inserted = insertLine(doc, 3, "2026-08-30 note hello");
  assert.equal(splitLines(inserted)[3], "2026-08-30 note hello");
  assert.equal(splitLines(inserted)[4], "2026-09-01 allocate 500 groceries");

  const deleted = deleteLine(doc, 1);
  assert.equal(splitLines(deleted).length, 4);
  assert.equal(
    splitLines(deleted)[1],
    "2026-01-01 envelope groceries budget=500",
  );
});

test("appends after the last non-blank line", () => {
  const appended = appendLine(doc, "2026-09-04 spend 10 dining");
  const lines = splitLines(appended);
  assert.equal(lines.length, 6);
  assert.equal(lines[5], "2026-09-04 spend 10 dining");
  assert.equal(appendLine("", "x"), "x\n");
});

test("applies a batch of edits by original line index", () => {
  const result = applyEdits(doc, [
    { index: 2, remove: true },
    { index: 1, remove: true },
    { insertAt: 0, text: "!options version=0.1" },
    { index: 4, text: "2026-09-03 spend 41.00 groceries account=visa" },
  ]);
  assert.deepEqual(splitLines(result), [
    "!options version=0.1",
    "!options currency=USD",
    "2026-09-01 allocate 500 groceries",
    "2026-09-03 spend 41.00 groceries account=visa",
  ]);
});

test("sorts dated records stably and keeps declarations first", () => {
  const sorted = sortRecords(
    [
      "2026-09-03 spend 42.18 groceries",
      "!options currency=USD",
      "2026-09-01 allocate 500 groceries",
      "2026-09-03 spend 1.00 dining",
      "",
    ].join("\n"),
  );
  assert.deepEqual(splitLines(sorted), [
    "!options currency=USD",
    "2026-09-01 allocate 500 groceries",
    "2026-09-03 spend 42.18 groceries",
    "2026-09-03 spend 1.00 dining",
  ]);
});

test("normalizes trailing blank lines and adds missing options", () => {
  assert.equal(normalizeDocument("a\n\n\n"), "a\n");
  assert.equal(
    ensureHeader("", { currency: "USD", version: "0.1" }),
    "!options version=0.1\n!options currency=USD\n",
  );
  const existing = "!options version=0.1\n!options currency=EUR\n";
  assert.equal(
    ensureHeader(existing, { currency: "USD", version: "0.1" }),
    existing,
  );
  // The version is the caller's to supply; this module does not know it.
  assert.equal(
    ensureHeader("", { currency: "USD" }),
    "!options currency=USD\n",
  );
});
