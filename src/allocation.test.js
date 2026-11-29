import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAllocationLines,
  fillToTargets,
  splitEvenly,
  totalOf,
} from "./allocation.js";

const build = (entries, extra = {}) =>
  buildAllocationLines({
    date: "2026-11-01",
    precision: 2,
    entries,
    ...extra,
  });

test("builds one canonical allocate line per envelope", () => {
  assert.deepEqual(
    build([
      { envelope: "groceries", minor: 75000 },
      { envelope: "rent", minor: 165000 },
    ]),
    [
      "2026-11-01 allocate groceries 750.00",
      "2026-11-01 allocate rent 1650.00",
    ],
  );
});

test("omits zero and negative entries", () => {
  assert.deepEqual(
    build([
      { envelope: "groceries", minor: 0 },
      { envelope: "dining", minor: -100 },
      { envelope: "rent", minor: 1 },
    ]),
    ["2026-11-01 allocate rent 0.01"],
  );
  assert.deepEqual(build([]), []);
  assert.deepEqual(build([{ envelope: "", minor: 100 }]), []);
  assert.deepEqual(build([{ envelope: "rent", minor: Number.NaN }]), []);
});

test("a note rides on the record when there is one allocation", () => {
  assert.deepEqual(
    build([{ envelope: "groceries", minor: 10000 }], {
      note: "  November funding  ",
    }),
    ['2026-11-01 allocate groceries 100.00 note="November funding"'],
  );
});

test("a note becomes a standalone record when there are several", () => {
  assert.deepEqual(
    build(
      [
        { envelope: "groceries", minor: 10000 },
        { envelope: "dining", minor: 20000 },
      ],
      { note: "November funding" },
    ),
    [
      "2026-11-01 allocate groceries 100.00",
      "2026-11-01 allocate dining 200.00",
      "2026-11-01 note November funding",
    ],
  );
});

test("an empty note is not written", () => {
  assert.deepEqual(build([{ envelope: "rent", minor: 100 }], { note: "   " }), [
    "2026-11-01 allocate rent 1.00",
  ]);
});

test("respects the currency's precision", () => {
  const lines = buildAllocationLines({
    date: "2026-11-01",
    precision: 0,
    entries: [{ envelope: "rent", minor: 165000 }],
  });
  assert.deepEqual(lines, ["2026-11-01 allocate rent 165000"]);
});

test("fills the gap to each monthly target", () => {
  assert.deepEqual(
    fillToTargets([
      { name: "groceries", budget: 75000, allocated: 25000 },
      { name: "rent", budget: 165000, allocated: 165000 },
      { name: "fun", budget: null, allocated: 0 },
      { name: "savings", budget: 40000, allocated: 50000 },
    ]),
    [
      { envelope: "groceries", minor: 50000 },
      { envelope: "rent", minor: 0 },
      { envelope: "fun", minor: 0 },
      { envelope: "savings", minor: 0 },
    ],
  );
});

test("a fund is filled from its balance, not from the window", () => {
  assert.deepEqual(
    fillToTargets([
      // Spending target: filled from what this window allocated.
      { name: "groceries", budget: 65000, allocated: 25000, available: 90000 },
      // Fund: filled from the balance it already holds.
      {
        name: "insurance",
        budget: 145000,
        allocated: 20000,
        available: 90000,
        accumulates: true,
      },
      // Fund already at or past its target contributes nothing.
      {
        name: "holiday",
        budget: 50000,
        allocated: 0,
        available: 50000,
        accumulates: true,
      },
    ]),
    [
      { envelope: "groceries", minor: 40000 },
      { envelope: "insurance", minor: 55000 },
      { envelope: "holiday", minor: 0 },
    ],
  );
});

test("a spending budget is funded for the window, once", () => {
  // The gap is against the money made available this window: what carried in
  // plus what was allocated. Spending does not trigger a top-up, and leftovers
  // reduce what is needed now.
  assert.deepEqual(
    fillToTargets([
      { name: "empty", budget: 25000, carriedIn: 0, allocated: 0, spent: 0 },
      {
        name: "leftover",
        budget: 25000,
        carriedIn: 4000,
        allocated: 0,
        spent: 0,
      },
      {
        name: "already-funded",
        budget: 25000,
        carriedIn: 4000,
        allocated: 21000,
        spent: 6000,
      },
      {
        name: "overspent-last-window",
        budget: 25000,
        carriedIn: -2000,
        allocated: 0,
        spent: 0,
      },
    ]),
    [
      { envelope: "empty", minor: 25000 },
      { envelope: "leftover", minor: 21000 },
      { envelope: "already-funded", minor: 0 },
      { envelope: "overspent-last-window", minor: 27000 },
    ],
  );
});

test("a fund's gap is its balance, so spending from it asks for more", () => {
  assert.deepEqual(
    fillToTargets([
      {
        name: "car-repairs",
        budget: 90000,
        carriedIn: 80000,
        allocated: 0,
        available: 70500,
        spent: 9500,
        accumulates: true,
      },
    ]),
    [{ envelope: "car-repairs", minor: 19500 }],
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
