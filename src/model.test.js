import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument } from "./budgetTxt.js";
import {
  accountOptions,
  dailyBalances,
  evaluate,
  isReportIncomplete,
  monthReport,
  propsAt,
} from "./model.js";

const header = "!options version=0.1\n!options currency=USD\n";

function model(text, options = {}) {
  return evaluate(parseDocument(text), {
    today: options.today ?? "2026-09-30",
    ...options,
  });
}

const available = (result, name) =>
  result.envelopeByName.get(name)?.available ?? null;

test("derives available balances from the event stream", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450.00
2026-09-01 allocate 1000000.00
2026-09-01 assign groceries 500.00
2026-09-03 spend groceries 42.18
2026-09-08 spend groceries 7.82
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.currencyStatus, "ok");
  assert.equal(result.verifiedPrecision, true);
  assert.equal(available(result, "groceries"), 45000);
  assert.equal(result.envelopeByName.get("groceries").budget, 45000);
  assert.equal(result.totals.available, 45000);
  assert.equal(result.transactions.length, 4);
  assert.equal(result.totals.incomplete, false);
});

test("budget target and available balance are independent", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=500.00
2026-01-01 allocate 1000000.00
2026-01-01 assign groceries 400.00
2026-01-03 spend groceries 250.00
`);
  const view = result.envelopeByName.get("groceries");
  assert.equal(view.budget, 50000);
  assert.equal(view.available, 15000);
});

test("negative balances are valid but counted", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=50.00
2026-01-01 allocate 1000000.00
2026-01-01 assign groceries 50.00
2026-01-05 spend groceries 200.00
`);
  assert.deepEqual(result.errors, []);
  assert.equal(available(result, "groceries"), -15000);
  assert.equal(result.totals.negativeCount, 1);
});

test("redefinitions inherit unspecified properties and apply from their date", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450.00 note="Monthly food"
2026-06-01 envelope groceries budget=500.00
`);
  const lifetime = result.envelopeModels.get("groceries").lifetimes[0];
  assert.equal(propsAt(lifetime, "2026-05-31").budget, 45000);
  assert.equal(propsAt(lifetime, "2026-06-01").budget, 50000);
  assert.equal(propsAt(lifetime, "2026-06-01").note, "Monthly food");
});

test("non-conflicting same-date definitions merge", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450.00
2026-01-01 envelope groceries note="Monthly food"
`);
  assert.deepEqual(result.errors, []);
  const view = result.envelopeByName.get("groceries");
  assert.equal(view.budget, 45000);
  assert.equal(view.note, "Monthly food");
});

test("conflicting same-date definitions are reported", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450.00
2026-01-01 envelope groceries budget=500.00
`);
  assert.ok(
    result.errors.some((error) => error.code === "redefinition-conflict"),
  );
});

test("the none sentinel clears inherited properties", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=400.00 note="Weekly food"
2026-06-01 envelope groceries budget=none
2026-07-01 envelope groceries note=none
`);
  assert.deepEqual(result.errors, []);
  const lifetime = result.envelopeModels.get("groceries").lifetimes[0];
  assert.equal(propsAt(lifetime, "2026-05-31").budget, 40000);
  assert.equal(propsAt(lifetime, "2026-06-01").budget, undefined);
  assert.equal(propsAt(lifetime, "2026-06-01").note, "Weekly food");
  assert.equal(propsAt(lifetime, "2026-07-01").note, undefined);
  assert.equal(result.envelopeByName.get("groceries").budget, null);
  assert.equal(result.envelopeByName.get("groceries").note, "");
});

test("accumulates=true switches the comparison to the balance", () => {
  const result = model(`${header}
2026-01-01 envelope insurance budget=1450.00 accumulates=true
2026-01-01 envelope groceries budget=650.00
2026-02-01 allocate 1000000.00
2026-02-01 assign insurance 900.00
2026-02-05 spend insurance 120.00
`);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  const insurance = result.envelopeByName.get("insurance");
  assert.equal(insurance.accumulates, true);
  assert.equal(insurance.period, null);
  assert.equal(insurance.periodApplied, true);
  // The balance is the figure a fund is judged on; window spending is not.
  assert.equal(insurance.available, 78000);
  assert.equal(insurance.budget, 145000);
  assert.equal(result.envelopeByName.get("groceries").accumulates, false);
});

test("accumulates is inherited, and turned off with false", () => {
  const result = model(`${header}
2026-01-01 envelope savings budget=400.00 accumulates=true
2026-06-01 envelope savings budget=500.00
2026-09-01 envelope savings accumulates=false
`);
  const lifetime = result.envelopeModels.get("savings").lifetimes[0];
  assert.equal(propsAt(lifetime, "2026-05-31").accumulates, true);
  assert.equal(propsAt(lifetime, "2026-07-01").accumulates, true);
  assert.equal(propsAt(lifetime, "2026-09-01").accumulates, false);
  assert.equal(result.envelopeByName.get("savings").accumulates, false);
  assert.equal(result.envelopeByName.get("savings").budget, 50000);
});

test("accumulates only takes true or false", () => {
  const result = model(`${header}
2026-01-01 envelope savings budget=400.00 accumulates=maybe
2026-01-01 envelope holiday budget=400.00 accumulates=none
`);
  const codes = result.errors.map((entry) => entry.code);
  assert.equal(codes.filter((code) => code === "accumulates-value").length, 2);
  // A bad value is an error on that line; the envelope still exists.
  assert.equal(result.envelopeByName.get("savings").accumulates, false);
  assert.equal(result.envelopeByName.get("holiday").accumulates, false);
});

test("a reserved period is reported, not fatal", () => {
  const result = model(`${header}
2026-01-01 envelope food budget=150.00 period=week
2026-02-01 spend food 40.00
`);
  const warning = result.warnings.find(
    (entry) => entry.code === "period-not-applied",
  );
  assert.ok(warning);
  assert.match(warning.message, /period extension/);
  // Money is read exactly: an unapplied period never makes figures incomplete.
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.unsupported, []);
  assert.equal(result.totals.incomplete, false);
  assert.equal(available(result, "food"), -4000);
  const food = result.envelopeByName.get("food");
  assert.equal(food.period, "week");
  assert.equal(food.periodApplied, false);
  assert.equal(food.accumulates, false);
});

test("a period-free envelope is compared in the window in use", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=650.00
`);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.envelopeByName.get("groceries").periodApplied, true);
  assert.equal(result.envelopeByName.get("groceries").accumulates, false);
});

test("funds are not summed into the window's spending targets", () => {
  const result = model(
    `${header}
2026-01-01 envelope groceries budget=650.00
2026-01-01 envelope insurance budget=1450.00 accumulates=true
2026-01-01 allocate 1000000.00
2026-01-01 assign insurance 900.00
2026-09-02 spend groceries 100.00
`,
    { today: "2026-09-15" },
  );
  const report = monthReport(result, "2026-09");
  assert.equal(report.totals.spendingTargets, 65000);
  assert.equal(report.totals.fundTarget, 145000);
  assert.equal(report.totals.fundBalance, 90000);
  assert.equal(report.totals.fundCount, 1);
  assert.equal(report.totals.unappliedPeriods, 0);
  // budget still totals everything, for callers that want the raw sum.
  assert.equal(report.totals.budget, 210000);
  assert.equal(
    report.rows.find((row) => row.name === "insurance").accumulates,
    true,
  );
});

test("a quoted none is literal text, not a clear", () => {
  const result = model(`${header}
2026-01-01 envelope groceries note="none"
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.envelopeByName.get("groceries").note, "none");
});

test("a later definition after a close starts a new lifetime with no inheritance", () => {
  const result = model(`${header}
2026-01-01 envelope vacation budget=1000.00 note="Summer"
2026-03-01 allocate 1000000.00
2026-03-01 assign vacation 1000.00
2026-04-01 unassign vacation 1000.00
2026-04-01 close envelope vacation
2026-06-01 envelope vacation budget=1500.00
`);
  assert.deepEqual(result.errors, []);
  const envelope = result.envelopeModels.get("vacation");
  assert.equal(envelope.lifetimes.length, 2);
  assert.equal(envelope.lifetimes[0].endDate, "2026-04-01");
  assert.equal(result.envelopeByName.get("vacation").budget, 150000);
  assert.equal(result.envelopeByName.get("vacation").note, "");
  assert.equal(available(result, "vacation"), 0);
});

test("closing a nonzero envelope is an error", () => {
  const result = model(`${header}
2026-01-01 envelope vacation
2026-03-01 allocate 1000000.00
2026-03-01 assign vacation 100.00
2026-04-01 close envelope vacation
`);
  const error = result.errors.find((entry) => entry.code === "close-balance");
  assert.ok(error);
  assert.match(error.message, /100\.00/);
});

test("events before a definition or after a close are errors", () => {
  const result = model(`${header}
2026-05-01 envelope groceries
2026-04-01 assign groceries 10.00
2026-05-15 close envelope groceries
2026-06-01 spend groceries 5.00
`);
  const codes = result.errors.map((error) => error.code);
  assert.ok(codes.includes("inactive-envelope"));
  assert.equal(result.transactions.length, 0);
});

test("allocate needs no envelope, and does not create one", () => {
  const result = model(`${header}
2026-01-01 allocate 100.00
2026-02-01 assign groceries 50.00
`);
  // The allocation is valid on its own; the assignment to an undefined
  // envelope is not.
  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].verb, "allocate");
  assert.equal(result.pool, 10000);
  assert.ok(result.errors.some((error) => error.code === "unknown-envelope"));
  assert.equal(result.envelopes.length, 0);
});

test("unknown envelopes are reported with a helpful code", () => {
  const result = model(`${header}
2026-09-08 spend grocery 12.00
`);
  assert.equal(result.errors[0].code, "unknown-envelope");
  assert.match(result.errors[0].message, /not defined/);
});

test("same-day record order does not change the result", () => {
  const a = model(`${header}
2026-01-01 envelope entertainment budget=100.00
2026-09-30 spend entertainment 50.00
2026-09-30 allocate 1000000.00
2026-09-30 assign entertainment 100.00
`);
  const b = model(`${header}
2026-01-01 envelope entertainment budget=100.00
2026-09-30 allocate 1000000.00
2026-09-30 assign entertainment 100.00
2026-09-30 spend entertainment 50.00
`);
  assert.equal(a.totals.available, b.totals.available);
  assert.equal(a.totals.available, 5000);
});

test("moves transfer money and may not overdraw the source", () => {
  const ok = model(`${header}
2026-01-01 envelope groceries
2026-01-01 envelope dining
2026-01-01 allocate 1000000.00
2026-01-01 assign groceries 80.00
2026-02-01 move groceries dining 80.00
`);
  assert.deepEqual(ok.errors, []);
  assert.equal(available(ok, "groceries"), 0);
  assert.equal(available(ok, "dining"), 8000);
  const move = ok.transactions.at(-1);
  assert.equal(move.verb, "move");
  assert.equal(move.from, "groceries");
  assert.equal(move.to, "dining");

  // The source must hold the amount, so a deficit cannot be carried across.
  const over = model(`${header}
2026-01-01 envelope groceries
2026-01-01 envelope dining
2026-01-01 allocate 1000000.00
2026-01-01 assign groceries 50.00
2026-02-01 move groceries dining 80.00
`);
  const error = over.errors.find(
    (entry) => entry.code === "envelope-insufficient",
  );
  assert.ok(error);
  assert.match(error.message, /only 50\.00 is available/);
  assert.equal(available(over, "groceries"), 5000);
  assert.equal(available(over, "dining"), 0);
});

test("moving to the same envelope is rejected", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 move groceries groceries 10.00
`);
  assert.equal(result.errors[0].code, "move-same");
  assert.equal(result.transactions.length, 0);
});

test("balance assertions never change state and report mismatches", () => {
  const result = model(`${header}
2026-01-01 envelope entertainment
2026-01-05 allocate 1000000.00
2026-01-05 assign entertainment 50.00
2026-01-31 balance entertainment 50.00
2026-02-01 balance entertainment 40.00
`);
  assert.equal(result.assertions.length, 2);
  assert.equal(result.assertions[0].ok, true);
  assert.equal(result.assertions[1].ok, false);
  assert.equal(available(result, "entertainment"), 5000);
  assert.ok(result.warnings.some((warning) => warning.code === "assertion"));
});

test("a negative balance assertion is allowed", () => {
  const result = model(`${header}
2026-01-01 envelope entertainment
2026-01-05 spend entertainment 50.00
2026-01-31 balance entertainment -50.00
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.assertions[0].ok, true);
});

test("zero amounts are accepted and change nothing", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-01-02 allocate 1000000.00
2026-01-02 assign groceries 0.00
2026-01-02 spend groceries 0.00
`);
  assert.deepEqual(result.errors, []);
  assert.equal(available(result, "groceries"), 0);
});

test("month reports separate flows from balances", () => {
  const text = `${header}
2026-01-01 envelope groceries budget=500.00
2026-01-01 envelope dining budget=200.00
2026-01-01 allocate 1000000.00
2026-01-01 assign groceries 500.00
2026-01-01 allocate 1000000.00
2026-01-01 assign dining 200.00
2026-09-02 spend groceries 42.18 account=mastercard merchant="Whole Foods"
2026-09-05 spend dining 27.18 account=mastercard
2026-09-08 move groceries dining 50.00
`;
  const result = model(text, { today: "2026-09-15" });
  const report = monthReport(result, "2026-09");
  assert.equal(report.totals.spent, 6936);
  assert.equal(report.totals.assigned, 0);
  const groceries = report.rows.find((row) => row.name === "groceries");
  assert.equal(groceries.spent, 4218);
  assert.equal(groceries.movedOut, 5000);
  assert.equal(groceries.available, 40782);
  const dining = report.rows.find((row) => row.name === "dining");
  assert.equal(dining.movedIn, 5000);
  assert.equal(dining.available, 22282);
  assert.equal(report.totals.available, 63064);
  assert.equal(report.totals.budget, 70000);
  assert.equal(report.byAccount[0].account, "mastercard");
  assert.equal(report.byAccount[0].spent, 6936);
  assert.equal(report.incomplete, false);

  const august = monthReport(result, "2026-08");
  assert.equal(august.rows.length, 2);
  assert.equal(august.totals.spent, 0);
});

test("future-dated records are excluded from a month's flows", () => {
  const result = model(
    `${header}
2026-01-01 envelope groceries
2026-09-10 spend groceries 10.00
2026-09-20 spend groceries 20.00
2026-09-28 spend groceries 30.00
`,
    { today: "2026-09-15" },
  );
  const report = monthReport(result, "2026-09");
  assert.equal(report.totals.spent, 1000);
  assert.equal(report.rows[0].count, 1);
});

test("closed envelopes stay in historical month reports", () => {
  const text = `${header}
2026-01-01 envelope holiday budget=300.00
2026-02-01 allocate 1000000.00
2026-02-01 assign holiday 300.00
2026-02-10 spend holiday 120.00
2026-02-28 unassign holiday 180.00
2026-02-28 close envelope holiday
`;
  const result = model(text, { today: "2026-03-05" });
  assert.deepEqual(result.errors, []);
  const february = monthReport(result, "2026-02");
  const row = february.rows.find((entry) => entry.name === "holiday");
  assert.equal(row.spent, 12000);
  assert.equal(row.available, 0);
  assert.equal(row.active, false);
  assert.equal(result.totals.activeCount, 0);
  assert.equal(result.totals.closedCount, 1);
});

test("a month row knows what the envelope carried in", () => {
  const text = `${header}
2026-01-01 envelope groceries budget=250.00
2026-09-05 allocate 1000000.00
2026-09-05 assign groceries 100.00
2026-09-20 spend groceries 40.00
2026-10-02 allocate 1000000.00
2026-10-02 assign groceries 150.00
`;
  const result = model(text, { today: "2026-10-15" });
  const september = monthReport(result, "2026-09");
  const row = september.rows.find((entry) => entry.name === "groceries");
  assert.equal(row.carriedIn, 0, "a new envelope carries nothing in");
  assert.equal(row.assigned, 10000);
  assert.equal(row.spent, 4000);

  const october = monthReport(result, "2026-10");
  const next = october.rows.find((entry) => entry.name === "groceries");
  assert.equal(next.carriedIn, 6000, "100 allocated less 40 spent");
  assert.equal(next.assigned, 15000);
  assert.equal(next.available, 21000);
});

test("an envelope defined inside a month carries nothing in", () => {
  const text = `${header}
2026-09-10 envelope groceries budget=250.00
2026-09-12 allocate 1000000.00
2026-09-12 assign groceries 250.00
2026-10-01 allocate 1000000.00
2026-10-01 assign groceries 50.00
`;
  const result = model(text, { today: "2026-10-15" });
  assert.equal(
    monthReport(result, "2026-09").rows[0].carriedIn,
    0,
    "the lifetime started inside the window",
  );
  assert.equal(monthReport(result, "2026-10").rows[0].carriedIn, 25000);
});

test("daily balances follow the running total", () => {
  const text = `${header}
2026-01-01 envelope groceries
2026-09-01 allocate 1000000.00
2026-09-01 assign groceries 100.00
2026-09-03 spend groceries 40.00
`;
  const result = model(text, { today: "2026-09-05" });
  const series = dailyBalances(result, "groceries", "2026-09");
  assert.equal(series.length, 30);
  assert.equal(series[0].minor, 10000);
  assert.equal(series[1].minor, 10000);
  assert.equal(series[2].minor, 6000);
  assert.equal(series[29].minor, 6000);
  const before = dailyBalances(result, "groceries", "2025-12");
  assert.equal(before[0].minor, null);
});

test("strict-keys files reject undeclared keywords but accept allow", () => {
  const strict = model(`!options version=0.1
!options currency=USD
!options strict-keys=true
2026-01-01 envelope groceries category=food
`);
  assert.ok(strict.errors.some((error) => error.code === "strict-key"));

  const allowed = model(`!options version=0.1
!options currency=USD
!options strict-keys=true
!options allow=envelope.category
2026-01-01 envelope groceries category=food
`);
  assert.deepEqual(allowed.errors, []);
});

test("reports account suggestions from spend events", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 spend groceries 10.00 account=visa
2026-02-02 spend groceries 10.00 account=mastercard
2026-02-03 spend groceries 10.00 account=visa
`);
  assert.deepEqual(
    accountOptions(result).map((entry) => entry.value),
    ["visa", "mastercard"],
  );
});

test("bounded precision is enforced per currency", () => {
  const result = model(`!options currency=JPY
2026-01-01 envelope food
2026-02-01 spend food 10.5
`);
  assert.ok(result.errors.some((error) => error.code === "amount"));

  const result2 = model(`!options currency=USD
2026-01-01 envelope food
2026-02-01 spend food 10.005
`);
  assert.ok(result2.errors.some((error) => error.code === "amount"));
});

// ---------------------------------------------------------------------------
// Currency resolution
// ---------------------------------------------------------------------------

test("a missing currency is reported and figures are unverified", () => {
  const result = model(`2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 12.50
2026-02-02 spend groceries 2.50
`);
  assert.equal(result.currencyStatus, "missing");
  assert.equal(result.currencyReady, false);
  assert.equal(result.verifiedPrecision, false);
  // Balances are still exact, using the file's own scale.
  assert.equal(result.precision, 2);
  assert.equal(available(result, "groceries"), 1000);
  assert.ok(
    result.unsupported.some((entry) => entry.code === "currency-missing"),
  );
  assert.equal(result.incompleteFrom, "");
  assert.equal(result.totals.incomplete, true);
});

test("an unknown currency is reported rather than assumed to be two decimals", () => {
  const result = model(`!options currency=XYZ
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 12.500
`);
  assert.equal(result.currencyStatus, "unsupported");
  assert.equal(result.precision, 3);
  assert.equal(available(result, "groceries"), 12500);
  assert.ok(
    result.unsupported.some((entry) => entry.code === "currency-unsupported"),
  );
});

test("an event cannot name a currency other than the file's", () => {
  const result = model(`${header}
2026-01-01 envelope travel
2026-02-01 spend travel 25.00 currency=EUR
`);
  const error = result.errors.find((entry) => entry.code === "event-currency");
  assert.ok(error);
  assert.match(error.message, /one currency per file/);
  assert.equal(result.transactions.length, 0);

  const matching = model(`${header}
2026-01-01 envelope travel
2026-02-01 spend travel 25.00 currency=USD
`);
  assert.deepEqual(matching.errors, []);
});

// ---------------------------------------------------------------------------
// Unsupported records and partial evaluation
// ---------------------------------------------------------------------------

test("unsupported verbs are reported and never evaluated", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 100.00
2026-02-02 reinvest groceries 50.00 fund=emergency
`);
  const unsupported = result.unsupported.find(
    (entry) => entry.code === "unknown-verb",
  );
  assert.ok(unsupported);
  assert.equal(unsupported.line, 6);
  // The record is not evaluated, so the balance contains only known records.
  assert.equal(available(result, "groceries"), 10000);
  // The allocation and the assignment, but not the unsupported verb.
  assert.equal(result.transactions.length, 2);
});

test("figures from the first unsupported record onward are incomplete", () => {
  const result = model(
    `${header}
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 100.00
2026-03-01 reinvest groceries 50.00
`,
    { today: "2026-04-01" },
  );
  assert.equal(result.incompleteFrom, "2026-03-01");
  const view = result.envelopeByName.get("groceries");
  assert.equal(view.incomplete, true);
  assert.equal(result.totals.incomplete, true);
  assert.equal(isReportIncomplete(result, "2026-02-28"), false);
  assert.equal(isReportIncomplete(result, "2026-03-01"), true);
  assert.equal(monthReport(result, "2026-02").incomplete, false);
  assert.equal(monthReport(result, "2026-03").incomplete, true);
  assert.deepEqual([...result.possiblyAffectedEnvelopes], ["groceries"]);
});

test("a malformed dated record makes the whole file incomplete", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-30 spend groceries 50.00
2026-04-01 allocate 1000000.00
2026-04-01 assign groceries 10.00
`);
  assert.equal(result.incompleteFrom, "");
  assert.equal(result.totals.incomplete, true);
  assert.equal(monthReport(result, "2026-01").incomplete, true);
  assert.ok(result.errors.some((entry) => entry.code === "date"));
});

test("an unsupported record with no usable date is treated the same way", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-13-45 reinvest groceries 50.00
`);
  assert.equal(result.incompleteFrom, "");
  assert.equal(result.totals.incomplete, true);
});

test("assertions and closes that depend on unsupported records are not judged", () => {
  const result = model(
    `${header}
2026-01-01 envelope vacation
2026-02-01 allocate 1000000.00
2026-02-01 assign vacation 100.00
2026-02-02 mystery vacation 100.00
2026-03-01 balance vacation 100.00
2026-03-02 unassign vacation 100.00
2026-03-02 close envelope vacation
`,
    { today: "2026-03-05" },
  );
  const assertion = result.assertions[0];
  assert.equal(assertion.verifiable, false);
  assert.equal(assertion.ok, false);
  assert.ok(
    result.warnings.some((entry) => entry.code === "assertion-unverifiable"),
  );
  assert.ok(
    result.warnings.some((entry) => entry.code === "close-unverifiable"),
  );
  assert.equal(
    result.errors.some((entry) => entry.code === "close-balance"),
    false,
  );
});

test("a version this tool does not implement marks results incomplete", () => {
  const result = model(`!options version=1.1
!options currency=USD
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 10.00
`);
  assert.ok(
    result.unsupported.some((entry) => entry.code === "version-unsupported"),
  );
  assert.equal(result.incompleteFrom, "");
  assert.equal(result.totals.incomplete, true);
  // Records still evaluate under the current rules so the file is readable.
  assert.equal(available(result, "groceries"), 1000);
});

test("a file from an earlier draft is detected by its version", () => {
  // Pre-1.0 drafts declared 1.0 with a different verb grammar. The version
  // alone is enough to flag the file, before any line is read.
  const result = model(`!options version=1.0
!options currency=USD
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 10.00
`);
  const version = result.unsupported.find(
    (entry) => entry.code === "version-unsupported",
  );
  assert.ok(version);
  assert.match(version.message, /1\.0/);
  assert.equal(result.totals.incomplete, true);

  // A file with no version at all is the current version, and complete.
  const current = model(`!options currency=USD
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 10.00
`);
  assert.deepEqual(current.unsupported, []);
  assert.equal(current.totals.incomplete, false);
});

test("standalone notes are exposed for the activity stream", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-09-10 note Stocked up  for  the month
2026-09-11 note Bought "extra" groceries
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.notes.length, 2);
  const [first, second] = result.notes;
  assert.equal(first.date, "2026-09-10");
  assert.equal(first.text, "Stocked up  for  the month");
  assert.equal(first.month, "2026-09");
  assert.equal(second.text, 'Bought "extra" groceries');
  // Notes are not money events.
  assert.equal(result.transactions.length, 0);
  assert.equal(result.totals.available, 0);
});

test("notes are excluded when their line is invalid", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-09-10 note
`);
  assert.equal(result.notes.length, 0);
  assert.ok(result.errors.some((entry) => entry.code === "missing-argument"));
});

// ---------------------------------------------------------------------------
// Renaming (formerly=)
// ---------------------------------------------------------------------------

const renameFixture = `${header}
2026-01-01 envelope groceries budget=650.00
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 650.00
2026-02-14 spend groceries 84.20 account=visa

2026-03-01 envelope food formerly=groceries budget=700.00

2026-03-02 allocate 1000000.00

2026-03-02 assign food 700.00
2026-03-20 spend food 91.10 account=visa

2026-06-01 envelope provisions formerly=food
2026-06-02 spend provisions 40.00 account=cash
`;

test("formerly renames one envelope and keeps its identity", () => {
  const result = model(renameFixture, { today: "2026-06-30" });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  // One envelope, under its current name.
  assert.equal(result.envelopes.length, 1);
  const view = result.envelopes[0];
  assert.equal(view.name, "provisions");
  assert.deepEqual(view.formerNames, ["groceries", "food"]);
  assert.equal(view.renamedFrom, "food");
  // Balance, properties and history all carried over.
  assert.equal(view.available, 65000 + 70000 - 8420 - 9110 - 4000);
  assert.equal(view.budget, 70000);
  assert.equal(view.lifetimeCount, 1);
  assert.equal(view.lifetime.definitions.length, 3);
  assert.deepEqual(
    result.renames.map((entry) => `${entry.from}->${entry.to}@${entry.date}`),
    ["groceries->food@2026-03-01", "food->provisions@2026-06-01"],
  );
  // Reports present the chain under the current name.
  const report = monthReport(result, "2026-02");
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].name, "provisions");
  assert.equal(report.rows[0].spent, 8420);
  assert.equal(report.rows[0].available, 65000 - 8420);
});

test("a renamed name is an error afterwards, but fine on the rename date", () => {
  const after = model(`${header}
2026-01-01 envelope groceries
2026-03-01 envelope food formerly=groceries
2026-03-02 spend groceries 10.00
`);
  const error = after.errors.find((entry) => entry.code === "renamed-name");
  assert.ok(error);
  assert.match(error.message, /renamed to "food" on 2026-03-01/);

  const sameDay = model(`${header}
2026-01-01 envelope groceries
2026-03-01 envelope food formerly=groceries
2026-03-01 spend groceries 10.00
2026-03-01 spend food 20.00
`);
  assert.deepEqual(sameDay.errors, []);
  assert.equal(sameDay.envelopes.length, 1);
  assert.equal(sameDay.envelopes[0].available, -3000);
});

test("a rename can carry other property changes in the same line", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=650.00 note="Weekly"
2026-03-01 envelope food formerly=groceries budget=700.00 note="Split from dining"
2026-03-05 spend food 10.00
`);
  assert.deepEqual(result.errors, []);
  const view = result.envelopes[0];
  assert.equal(view.budget, 70000);
  assert.equal(view.note, "Split from dining");
  // Properties set before the rename are still inherited after it.
  const lifetime = result.envelopeModels.get("food").lifetimes[0];
  assert.equal(propsAt(lifetime, "2026-02-01").budget, 65000);
  assert.equal(propsAt(lifetime, "2026-03-01").budget, 70000);
});

test("a same-date redefinition of the new name joins the same lifetime", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-03-01 envelope food formerly=groceries
2026-03-01 envelope food budget=750.00
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.envelopes.length, 1);
  assert.equal(result.envelopes[0].budget, 75000);
  assert.equal(result.envelopes[0].lifetimeCount, 1);
});

test("renaming reports each way it can fail", () => {
  const cases = [
    {
      name: "unknown predecessor",
      file: `${header}
2026-01-01 envelope groceries
2026-03-01 envelope food formerly=grocery
`,
      code: "formerly-unknown",
      match: /Did you mean groceries/,
    },
    {
      name: "predecessor is closed",
      file: `${header}
2026-01-01 envelope groceries
2026-02-01 close envelope groceries
2026-03-01 envelope food formerly=groceries
`,
      code: "formerly-unknown",
      match: /no active envelope/,
    },
    {
      name: "target is active",
      file: `${header}
2026-01-01 envelope groceries
2026-01-01 envelope food
2026-03-01 envelope food formerly=groceries
`,
      code: "formerly-taken",
      match: /already an active envelope/,
    },
    {
      name: "target name was used before",
      file: `${header}
2026-01-01 envelope groceries
2026-01-01 envelope food
2026-02-01 close envelope food
2026-03-01 envelope food formerly=groceries
`,
      code: "formerly-reused",
      match: /already used/,
    },
    {
      name: "rename to itself",
      file: `${header}
2026-01-01 envelope groceries
2026-03-01 envelope groceries formerly=groceries
`,
      code: "formerly-self",
      match: /cannot be renamed to itself/,
    },
    {
      name: "clearing formerly",
      file: `${header}
2026-01-01 envelope groceries
2026-03-01 envelope food formerly=none
`,
      code: "formerly-value",
      match: /nothing to clear/,
    },
    {
      name: "rename after a close",
      file: `${header}
2026-01-01 envelope groceries
2026-02-01 close envelope groceries
2026-03-01 envelope food formerly=groceries
`,
      code: "formerly-unknown",
      match: /no active envelope/,
    },
  ];
  for (const testCase of cases) {
    const result = model(testCase.file);
    const error = result.errors.find((entry) => entry.code === testCase.code);
    assert.ok(error, `${testCase.name}: expected ${testCase.code}`);
    assert.match(error.message, testCase.match, testCase.name);
  }
});

test("closing uses the current name, and a former name can be reused later", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 100.00
2026-03-01 envelope food formerly=groceries
2026-04-01 unassign food 100.00
2026-04-01 close envelope food
2026-06-01 envelope groceries
2026-06-02 allocate 1000000.00
2026-06-02 assign groceries 5.00
`);
  assert.deepEqual(result.errors, []);
  // The renamed envelope (now closed) and a new one that reused the old name.
  assert.equal(result.envelopes.length, 2);
  const closed = result.envelopeByName.get("food");
  assert.equal(closed.active, false);
  assert.equal(closed.endDate, "2026-04-01");
  assert.equal(closed.available, 0);
  const fresh = result.envelopeByName.get("groceries");
  assert.equal(fresh.active, true);
  assert.equal(fresh.available, 500);
  assert.deepEqual(fresh.formerNames, []);
});

test("assertions use the name valid on their date", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 100.00
2026-03-01 envelope food formerly=groceries
2026-03-01 balance groceries 100.00
2026-03-31 balance food 100.00
2026-04-30 balance groceries 100.00
`);
  // Both names resolve on the rename date itself; only the new name works after.
  assert.equal(result.assertions.length, 2);
  assert.equal(result.assertions[0].ok, true);
  assert.equal(result.assertions[1].ok, true);
  const error = result.errors.find((entry) => entry.code === "renamed-name");
  assert.ok(error);
  assert.match(error.message, /renamed to "food"/);
});

test("nothing is incomplete in an ordinary well-formed file", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=100.00
2026-02-01 allocate 1000000.00
2026-02-01 assign groceries 100.00
2026-02-05 spend groceries 20.00
`);
  assert.deepEqual(result.unsupported, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.incompleteFrom, null);
  assert.equal(result.totals.incomplete, false);
  assert.equal(result.envelopeByName.get("groceries").incomplete, false);
  assert.equal(result.month.incomplete, false);
});
