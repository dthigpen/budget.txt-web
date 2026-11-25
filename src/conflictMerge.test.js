import test from "node:test";
import assert from "node:assert/strict";
import { createMergeRows, serializeMergeRows } from "./conflictMerge.js";

const base = "a\nb\nc\n";

test("marks unchanged, added and removed lines", () => {
  const rows = createMergeRows(base, "a\nb\nc\ns\n", "a\nb\nc\nd\n");
  const byLine = Object.fromEntries(rows.map((row) => [row.line, row.change]));
  assert.equal(byLine.a, "unchanged");
  assert.equal(byLine.s, "added-server");
  assert.equal(byLine.d, "added-device");
  assert.equal(rows.find((row) => row.line === "s").keep, true);
});

test("distinguishes removals on each side", () => {
  const rows = createMergeRows(base, "a\nc\n", "a\nb\n");
  assert.equal(rows.find((row) => row.line === "b").change, "removed-server");
  assert.equal(rows.find((row) => row.line === "b").keep, false);
  assert.equal(rows.find((row) => row.line === "c").change, "removed-device");
});

test("treats identical additions as added in both", () => {
  const rows = createMergeRows(base, "a\nnew\n", "a\nnew\n");
  const added = rows.filter((row) => row.change === "added-both");
  assert.equal(added.length, 1);
  assert.equal(added[0].keep, true);
});

test("serializes only kept lines", () => {
  const rows = createMergeRows(base, "a\nc\ns\n", "a\nb\nd\n");
  const text = serializeMergeRows(rows);
  assert.equal(text.includes("s\n"), true);
  assert.equal(text.includes("d\n"), true);
  assert.equal(text.endsWith("\n"), true);
  assert.equal(serializeMergeRows([{ keep: false, line: "x" }]), "");
});

test("handles duplicate lines by count", () => {
  const rows = createMergeRows("x\nx\n", "x\nx\nx\n", "x\n");
  assert.equal(rows.filter((row) => row.change === "added-server").length, 1);
  assert.equal(rows.filter((row) => row.change === "removed-device").length, 1);
});
