import test from "node:test";
import assert from "node:assert/strict";
import {
  diffLines,
  groupMergeRows,
  operationsForKey,
  recordOperation,
} from "./lineHistory.js";

test("diffs documents as line multisets", () => {
  assert.deepEqual(diffLines("a\nb\n", "a\nc\n"), {
    removed: ["b"],
    added: ["c"],
  });
  assert.deepEqual(diffLines("", "x\nx\n"), { removed: [], added: ["x", "x"] });
  assert.deepEqual(diffLines("x\n", "x\n"), { removed: [], added: [] });
});

test("records operations per file and ignores no-ops", () => {
  let history = {};
  history = recordOperation(history, {
    key: "local:budget.txt",
    label: "Spent 42.18 from groceries",
    before: "a\nb",
    after: "a\nc",
    timestamp: 1,
  });
  assert.equal(operationsForKey(history, "local:budget.txt").length, 1);
  const same = recordOperation(history, {
    key: "local:budget.txt",
    label: "no change",
    before: "a\nc",
    after: "a\nc",
    timestamp: 2,
  });
  assert.equal(same, history);
  assert.deepEqual(operationsForKey({}, "nope"), []);
});

test("caps history length", () => {
  let history = {};
  for (let index = 0; index < 60; index += 1) {
    history = recordOperation(history, {
      key: "k",
      label: `op ${index}`,
      before: `line ${index}`,
      after: `line ${index + 1}`,
      timestamp: index,
    });
  }
  assert.equal(history.k.length, 50);
  assert.equal(history.k.at(-1).label, "op 59");
});

test("groups the removal and addition of one edit", () => {
  const rows = [
    {
      id: 0,
      line: "2026-09-03 spend 42.18 groceries",
      change: "removed-device",
    },
    { id: 1, line: "2026-09-03 spend 40.00 groceries", change: "added-device" },
    { id: 2, line: "2026-09-04 spend 5.00 dining", change: "added-device" },
  ];
  const operations = [
    {
      id: "op1",
      label: "Edited a spend",
      removed: ["2026-09-03 spend 42.18 groceries"],
      added: ["2026-09-03 spend 40.00 groceries"],
      timestamp: 10,
    },
  ];
  const items = groupMergeRows(rows, operations);
  assert.equal(items[0].type, "group");
  assert.equal(items[0].rows.length, 2);
  assert.equal(items[1].type, "row");
  assert.equal(items[1].row.id, 2);
});

test("does not group a single unrelated line", () => {
  const rows = [{ id: 0, line: "x", change: "added-device" }];
  const items = groupMergeRows(rows, [
    { id: "op", label: "add", removed: [], added: ["x"], timestamp: 1 },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].type, "row");
});
