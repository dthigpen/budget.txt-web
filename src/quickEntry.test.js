import test from "node:test";
import assert from "node:assert/strict";
import {
  parseQuickEntry,
  resolveEnvelope,
  suggestEnvelopes,
} from "./quickEntry.js";

const envelopes = ["groceries", "dining-out", "car-repairs", "travel"];
const parse = (input, extra = {}) =>
  parseQuickEntry(input, {
    envelopes,
    today: "2026-09-15",
    precision: 2,
    currency: "USD",
    ...extra,
  });

test("parses a plain spend with note text", () => {
  const result = parse("42.18 groceries weekly shop");
  assert.equal(result.ok, true);
  assert.deepEqual(result.draft, {
    date: "2026-09-15",
    verb: "spend",
    values: { amount: "42.18", envelope: "groceries", note: "weekly shop" },
    extras: [],
  });
});

test("accepts currency symbols and normalizes the amount", () => {
  const result = parse("$7 groceries");
  assert.equal(result.draft.values.amount, "7.00");
  const result2 = parse("7.5 groceries");
  assert.equal(result2.draft.values.amount, "7.50");
});

test("reads @account and keyword arguments", () => {
  const result = parse('12.50 dining-out @visa merchant="Corner Cafe" lunch');
  assert.equal(result.draft.values.account, "visa");
  assert.equal(result.draft.values.merchant, "Corner Cafe");
  assert.equal(result.draft.values.note, "lunch");
});

test("preserves unknown keywords for the record", () => {
  const result = parse("10 groceries category=food");
  assert.deepEqual(result.draft.extras, [
    { type: "kw", key: "category", value: "food", raw: undefined },
  ]);
  assert.equal(result.draft.values.note, undefined);
});

test("switches verbs with words and the + shortcut", () => {
  assert.equal(parse("+500 groceries").draft.verb, "allocate");
  assert.equal(parse("allocate 500 groceries").draft.verb, "allocate");
  assert.equal(parse("500 groceries").draft.verb, "spend");
  assert.equal(parse("deallocate 20 travel").draft.verb, "deallocate");
  assert.equal(parse("mv 50 groceries travel").draft.verb, "move");
});

test("parses moves with two envelopes including the optional 'to'", () => {
  for (const input of [
    "move 50 groceries travel",
    "move 50 groceries to travel",
  ]) {
    const result = parse(input);
    assert.equal(result.ok, true, input);
    assert.equal(result.draft.values.from, "groceries");
    assert.equal(result.draft.values.to, "travel");
    assert.equal(result.draft.values.envelope, undefined);
  }
});

test("accepts a leading date", () => {
  const result = parse("2026-08-31 9.00 groceries");
  assert.equal(result.draft.date, "2026-08-31");
  assert.equal(result.draft.values.amount, "9.00");
});

test("resolves envelopes case-insensitively, by prefix and with multi-word names", () => {
  assert.equal(parse("5 GROCERIES").draft.values.envelope, "groceries");
  assert.equal(parse("5 groc").draft.values.envelope, "groceries");
  assert.equal(parse("5 dining out").draft.values.envelope, "dining-out");
  assert.equal(parse("5 car repairs").draft.values.envelope, "car-repairs");
});

test("reports unknown envelopes with suggestions instead of creating them", () => {
  const result = parse("42 grocery");
  assert.equal(result.ok, false);
  assert.match(result.error, /No envelope called "grocery"/);
  assert.ok(result.suggestions.includes("groceries"));
});

test("reports ambiguous prefixes", () => {
  const result = resolveEnvelope("car", ["car-repairs", "car-insurance"]);
  assert.equal(result.name, null);
  assert.equal(result.reason, "ambiguous");
  assert.deepEqual(result.candidates, ["car-repairs", "car-insurance"]);
});

test("requires an amount, an envelope and distinct move envelopes", () => {
  assert.match(parse("groceries").error, /not an amount/);
  assert.match(parse("").error ?? "", /^$/);
  assert.match(parse("42").error, /Which envelope/);
  assert.match(
    parse("move 50 groceries groceries").error,
    /two different envelopes/,
  );
  assert.match(parse("move 50 groceries").error, /needs two envelopes/);
});

test("rejects negative amounts", () => {
  assert.match(parse("-5 groceries").error, /positive amount/);
});

test("applies a default account only to spends", () => {
  assert.equal(
    parse("5 groceries", { defaultAccount: "checking" }).draft.values.account,
    "checking",
  );
  assert.equal(
    parse("+5 groceries", { defaultAccount: "checking" }).draft.values.account,
    undefined,
  );
});

test("warns when an amount is in another currency", () => {
  const result = parse("5 groceries currency=EUR");
  assert.equal(result.draft.values.currency, "EUR");
  assert.equal(result.warnings.length, 1);
});

test("suggests envelopes by exact, prefix and subsequence match", () => {
  assert.deepEqual(suggestEnvelopes("groc", envelopes), ["groceries"]);
  assert.deepEqual(suggestEnvelopes("grcs", envelopes), ["groceries"]);
  assert.deepEqual(suggestEnvelopes("", envelopes), []);
});
