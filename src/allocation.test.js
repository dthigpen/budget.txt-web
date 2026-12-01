import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDistribution,
  fillToBudgets,
  splitEvenly,
  totalOf,
} from "./allocation.js";

const build = (entries, extra = {}) =>
  buildDistribution({
    date: "2026-11-01",
    allocateMinor: totalOf(entries),
    precision: 2,
    entries,
    ...extra,
  });

test("a distribution is one allocate plus one assign per envelope", () => {
  assert.deepEqual(
    build([
      { envelope: "groceries", minor: 75000 },
      { envelope: "rent", minor: 165000 },
    ]),
    [
      "2026-11-01 allocate 2400.00",
      "2026-11-01 assign groceries 750.00",
      "2026-11-01 assign rent 1650.00",
    ],
  );
});

test("a note rides on the allocation, not on every assignment", () => {
  assert.deepEqual(
    build(
      [
        { envelope: "groceries", minor: 10000 },
        { envelope: "dining", minor: 20000 },
      ],
      { note: "  November funding  " },
    ),
    [
      '2026-11-01 allocate 300.00 note="November funding"',
      "2026-11-01 assign groceries 100.00",
      "2026-11-01 assign dining 200.00",
    ],
  );
});

test("assignments can come from money already in the pool", () => {
  assert.deepEqual(
    buildDistribution({
      date: "2026-11-15",
      allocateMinor: 0,
      precision: 2,
      entries: [{ envelope: "vacation", minor: 50000 }],
    }),
    ["2026-11-15 assign vacation 500.00"],
  );
});

test("omits zero and negative entries, and empty allocations", () => {
  assert.deepEqual(
    build([
      { envelope: "groceries", minor: 0 },
      { envelope: "dining", minor: -100 },
      { envelope: "rent", minor: 1 },
    ]),
    ["2026-11-01 allocate 0.01", "2026-11-01 assign rent 0.01"],
  );
  // Unusable entries are dropped; an explicit allocation on its own is still
  // valid, because money may sit in the pool unassigned.
  assert.deepEqual(build([]), []);
  assert.deepEqual(
    buildDistribution({
      date: "2026-11-01",
      allocateMinor: 0,
      precision: 2,
      entries: [{ envelope: "", minor: 100 }],
    }),
    [],
  );
  assert.deepEqual(
    buildDistribution({
      date: "2026-11-01",
      allocateMinor: 0,
      precision: 2,
      entries: [{ envelope: "rent", minor: Number.NaN }],
    }),
    [],
  );
});

test("respects the currency's precision", () => {
  assert.deepEqual(
    buildDistribution({
      date: "2026-11-01",
      allocateMinor: 165000,
      precision: 0,
      entries: [{ envelope: "rent", minor: 165000 }],
    }),
    ["2026-11-01 allocate 165000", "2026-11-01 assign rent 165000"],
  );
});

test("fills each envelope up to its budget from what it holds", () => {
  assert.deepEqual(
    fillToBudgets([
      // A spending budget short of its plan.
      { name: "groceries", budget: 75000, available: 25000 },
      // Already at its budget.
      { name: "rent", budget: 165000, available: 165000 },
      // No budget at all: nothing to fill.
      { name: "fun", budget: null, available: 0 },
      // A fund: the same rule, against its target.
      { name: "savings", budget: 200000, available: 80000 },
      // Over-funded contributes nothing.
      { name: "holiday", budget: 50000, available: 60000 },
    ]),
    [
      { envelope: "groceries", minor: 50000 },
      { envelope: "rent", minor: 0 },
      { envelope: "fun", minor: 0 },
      { envelope: "savings", minor: 120000 },
      { envelope: "holiday", minor: 0 },
    ],
  );
});

test("splits a total exactly, giving minor-unit leftovers to the first", () => {
  assert.deepEqual(splitEvenly(10000, ["a", "b", "c"]), [
    { envelope: "a", minor: 3334 },
    { envelope: "b", minor: 3333 },
    { envelope: "c", minor: 3333 },
  ]);
  assert.equal(totalOf(splitEvenly(10000, ["a", "b", "c"])), 10000);
  assert.deepEqual(splitEvenly(0, ["a"]), []);
  assert.deepEqual(splitEvenly(1000, []), []);
  assert.deepEqual(splitEvenly(1000, ["a"]), [{ envelope: "a", minor: 1000 }]);
});

test("totals ignore unusable entries", () => {
  assert.equal(
    totalOf([
      { minor: 1000 },
      { minor: 0 },
      { minor: -5 },
      { minor: Number.NaN },
      {},
    ]),
    1000,
  );
});
