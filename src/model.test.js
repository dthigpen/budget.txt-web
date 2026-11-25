import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument } from "./budgetTxt.js";
import {
  accountOptions,
  dailyBalances,
  evaluate,
  monthReport,
  propsAt,
} from "./model.js";

const header = "!options version=1.0\n!options currency=USD\n";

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
2026-01-01 envelope groceries budget=450
2026-09-01 allocate 500 groceries
2026-09-03 spend 42.18 groceries
2026-09-08 spend 7.82 groceries
`);
  assert.deepEqual(result.errors, []);
  assert.equal(result.envelopeByName.get("groceries").available, 45000);
  assert.equal(result.envelopeByName.get("groceries").budget, 45000);
  assert.equal(result.totals.available, 45000);
  assert.equal(result.transactions.length, 3);
});

test("budget target and available balance are independent", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=500
2026-01-01 allocate 400 groceries
2026-01-03 spend 250 groceries
`);
  const view = result.envelopeByName.get("groceries");
  assert.equal(view.budget, 50000);
  assert.equal(view.available, 15000);
});

test("negative balances are valid but counted", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=50
2026-01-01 allocate 50 groceries
2026-01-05 spend 200 groceries
`);
  assert.deepEqual(result.errors, []);
  assert.equal(available(result, "groceries"), -15000);
  assert.equal(result.totals.negativeCount, 1);
});

test("redefinitions inherit unspecified properties and apply from their date", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450 note="Monthly food"
2026-06-01 envelope groceries budget=500
`);
  const envelope = result.envelopeModels.get("groceries");
  const lifetime = envelope.lifetimes[0];
  assert.equal(propsAt(lifetime, "2026-05-31").budget, 45000);
  assert.equal(propsAt(lifetime, "2026-06-01").budget, 50000);
  assert.equal(propsAt(lifetime, "2026-06-01").note, "Monthly food");
});

test("conflicting same-date definitions are reported", () => {
  const result = model(`${header}
2026-01-01 envelope groceries budget=450
2026-01-01 envelope groceries budget=500
`);
  assert.ok(
    result.errors.some((error) => error.code === "redefinition-conflict"),
  );
});

test("a later definition after a close starts a new lifetime with no inheritance", () => {
  const result = model(`${header}
2026-01-01 envelope vacation budget=1000 note="Summer"
2026-03-01 allocate 1000 vacation
2026-04-01 deallocate 1000 vacation
2026-04-01 close envelope vacation
2026-06-01 envelope vacation budget=1500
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
2026-03-01 allocate 100 vacation
2026-04-01 close envelope vacation
`);
  const error = result.errors.find((entry) => entry.code === "close-balance");
  assert.ok(error);
  assert.match(error.message, /100\.00/);
});

test("events before a definition or after a close are errors", () => {
  const result = model(`${header}
2026-05-01 envelope groceries
2026-04-01 allocate 10 groceries
2026-05-15 close envelope groceries
2026-06-01 spend 5 groceries
`);
  const codes = result.errors.map((error) => error.code);
  assert.ok(codes.includes("inactive-envelope"));
  assert.equal(result.transactions.length, 0);
});

test("unknown envelopes are reported with a helpful code", () => {
  const result = model(`${header}
2026-09-08 spend 12 grocery
`);
  assert.equal(result.errors[0].code, "unknown-envelope");
  assert.match(result.errors[0].message, /not defined/);
});

test("same-day record order does not change the result", () => {
  const a = model(`${header}
2026-01-01 envelope entertainment budget=100
2026-09-30 spend 50 entertainment
2026-09-30 allocate 100 entertainment
`);
  const b = model(`${header}
2026-01-01 envelope entertainment budget=100
2026-09-30 allocate 100 entertainment
2026-09-30 spend 50 entertainment
`);
  assert.equal(a.totals.available, b.totals.available);
  assert.equal(a.totals.available, 5000);
});

test("moves transfer money and may overdraw the source", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-01-01 envelope dining
2026-01-01 allocate 50 groceries
2026-02-01 move 80 groceries dining
`);
  assert.deepEqual(result.errors, []);
  assert.equal(available(result, "groceries"), -3000);
  assert.equal(available(result, "dining"), 8000);
  const move = result.transactions.at(-1);
  assert.equal(move.verb, "move");
  assert.equal(move.from, "groceries");
  assert.equal(move.to, "dining");
});

test("moving to the same envelope is rejected", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 move 10 groceries groceries
`);
  assert.equal(result.errors[0].code, "move-same");
  assert.equal(result.transactions.length, 0);
});

test("balance assertions never change state and report mismatches", () => {
  const result = model(`${header}
2026-01-01 envelope entertainment
2026-01-05 allocate 50 entertainment
2026-01-31 balance entertainment 50
2026-02-01 balance entertainment 40
`);
  assert.equal(result.assertions.length, 2);
  assert.equal(result.assertions[0].ok, true);
  assert.equal(result.assertions[1].ok, false);
  assert.equal(available(result, "entertainment"), 5000);
  assert.ok(result.warnings.some((warning) => warning.code === "assertion"));
});

test("zero amounts are accepted and change nothing", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-01-02 allocate 0 groceries
2026-01-02 spend 0 groceries
`);
  assert.deepEqual(result.errors, []);
  assert.equal(available(result, "groceries"), 0);
});

test("month reports separate flows from balances", () => {
  const text = `${header}
2026-01-01 envelope groceries budget=500
2026-01-01 envelope dining budget=200
2026-01-01 allocate 500 groceries
2026-01-01 allocate 200 dining
2026-09-02 spend 42.18 groceries account=mastercard merchant="Whole Foods"
2026-09-05 spend 27.18 dining account=mastercard
2026-09-08 move 50 groceries dining
`;
  const result = model(text, { today: "2026-09-15" });
  const report = monthReport(result, "2026-09");
  assert.equal(report.totals.spent, 6936);
  assert.equal(report.totals.allocated, 0);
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

  const august = monthReport(result, "2026-08");
  assert.equal(august.rows.length, 2);
  assert.equal(august.totals.spent, 0);
});

test("closed envelopes stay in historical month reports", () => {
  const text = `${header}
2026-01-01 envelope holiday budget=300
2026-02-01 allocate 300 holiday
2026-02-10 spend 120 holiday
2026-02-28 deallocate 180 holiday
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

test("daily balances follow the running total", () => {
  const text = `${header}
2026-01-01 envelope groceries
2026-09-01 allocate 100 groceries
2026-09-03 spend 40 groceries
`;
  const result = model(text, { today: "2026-09-05" });
  const series = dailyBalances(result, "groceries", "2026-09");
  assert.equal(series.length, 30);
  assert.equal(series[0].minor, 10000);
  assert.equal(series[1].minor, 10000);
  assert.equal(series[2].minor, 6000);
  assert.equal(series[3].minor, 6000);
  assert.equal(series[29].minor, 6000);
  const before = dailyBalances(result, "groceries", "2025-12");
  assert.equal(before[0].minor, null);
});

test("cross-currency events are flagged and kept out of the file balance", () => {
  const result = model(`${header}
2026-01-01 envelope travel
2026-02-01 spend 25 travel currency=EUR
`);
  assert.ok(
    result.warnings.some((warning) => warning.code === "cross-currency"),
  );
  const view = result.envelopeByName.get("travel");
  assert.equal(view.available, 0);
  assert.deepEqual(view.otherCurrencies, [
    { currency: "EUR", minor: -2500, precision: 2 },
  ]);
});

test("strict-keys files reject undeclared keywords but accept allow", () => {
  const strict = model(`!options version=1.0
!options currency=USD
!options strict-keys=true
2026-01-01 envelope groceries category=food
`);
  assert.ok(strict.errors.some((error) => error.code === "strict-key"));

  const allowed = model(`!options version=1.0
!options currency=USD
!options strict-keys=true
!options allow=envelope.category
2026-01-01 envelope groceries category=food
`);
  assert.deepEqual(allowed.errors, []);
});

test("preserves unsupported verbs as errors without losing them", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 reinvest 100 groceries
`);
  assert.ok(result.errors.some((error) => error.code === "unknown-verb"));
  assert.equal(result.nodes.at(-1).kind, "unsupported");
});

test("reports account suggestions from spend events", () => {
  const result = model(`${header}
2026-01-01 envelope groceries
2026-02-01 spend 10 groceries account=visa
2026-02-02 spend 10 groceries account=mastercard
2026-02-03 spend 10 groceries account=visa
`);
  assert.deepEqual(
    accountOptions(result).map((entry) => entry.value),
    ["visa", "mastercard"],
  );
});

test("bounded precision is enforced per currency", () => {
  const result = model(`!options currency=JPY
2026-01-01 envelope food
2026-02-01 spend 10.5 food
`);
  assert.ok(result.errors.some((error) => error.code === "amount"));

  const result2 = model(`!options currency=USD
2026-01-01 envelope food
2026-02-01 spend 10.005 food
`);
  assert.ok(result2.errors.some((error) => error.code === "amount"));
});
