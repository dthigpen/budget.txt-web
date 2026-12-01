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

test("parses the canonical subject-first spend", () => {
  const result = parse("groceries 42.18 weekly shop");
  assert.equal(result.ok, true);
  assert.equal(result.order, "subject-first");
  assert.deepEqual(result.draft, {
    date: "2026-09-15",
    verb: "spend",
    values: { amount: "42.18", envelope: "groceries", note: "weekly shop" },
    extras: [],
  });
});

test("also accepts amount-first typing and reports the order", () => {
  const result = parse("42.18 groceries @visa lunch");
  assert.equal(result.ok, true);
  assert.equal(result.order, "amount-first");
  assert.deepEqual(result.draft.values, {
    amount: "42.18",
    envelope: "groceries",
    account: "visa",
    note: "lunch",
  });
});

test("currency symbols and loose amounts are normalized for the file", () => {
  assert.equal(parse("groceries $7").draft.values.amount, "7.00");
  assert.equal(parse("groceries 7.5").draft.values.amount, "7.50");
  assert.equal(parse("groceries .5").draft.values.amount, "0.50");
});

test("reads @account and keyword arguments", () => {
  const result = parse('dining-out 12.50 @visa merchant="Corner Cafe" lunch');
  assert.equal(result.draft.values.account, "visa");
  assert.equal(result.draft.values.merchant, "Corner Cafe");
  assert.equal(result.draft.values.note, "lunch");
});

test("preserves unknown keywords for the record", () => {
  const result = parse("groceries 10 category=food");
  assert.deepEqual(result.draft.extras, [
    { type: "kw", key: "category", value: "food", raw: undefined },
  ]);
  assert.equal(result.draft.values.note, undefined);
});

test("switches verbs with words and the + shortcut", () => {
  // `+` with an envelope assigns from the pool; on its own it brings money in.
  assert.equal(parse("groceries +500").draft.verb, "assign");
  assert.equal(parse("+500 groceries").draft.verb, "assign");
  assert.equal(parse("+2500").draft.verb, "allocate");
  assert.equal(parse("+2500 note=paycheck").draft.values.note, "paycheck");
  assert.equal(parse("assign groceries 500").draft.verb, "assign");
  assert.equal(parse("allocate 2500").draft.verb, "allocate");
  assert.equal(parse("unassign groceries 50").draft.verb, "unassign");
  assert.equal(parse("deallocate 250").draft.verb, "deallocate");
  assert.equal(parse("groceries 500").draft.verb, "spend");
  assert.equal(parse("mv groceries travel 50").draft.verb, "move");
});

test("boundary verbs need no envelope, and envelope verbs still do", () => {
  assert.deepEqual(parse("+2500").draft.values, { amount: "2500.00" });
  assert.deepEqual(parse("deallocate 250").draft.values, { amount: "250.00" });
  assert.match(parse("500").error, /No amount found|Which envelope/);
  assert.match(parse("42 grocery").error, /No envelope called/);
});

test("parses moves in either order, with or without 'to'", () => {
  for (const input of [
    "move groceries travel 50",
    "move groceries to travel 50",
    "groceries travel 50",
    "move 50 groceries travel",
  ]) {
    const result = parse(input);
    assert.equal(result.ok, true, input);
    assert.equal(result.draft.values.from, "groceries");
    assert.equal(result.draft.values.to, "travel");
    assert.equal(result.draft.values.envelope, undefined);
  }
});

test("accepts a leading date", () => {
  const result = parse("2026-08-31 groceries 9.00");
  assert.equal(result.draft.date, "2026-08-31");
  assert.equal(result.draft.values.amount, "9.00");
});

test("resolves envelopes case-insensitively, by prefix and with multi-word names", () => {
  assert.equal(parse("GROCERIES 5").draft.values.envelope, "groceries");
  assert.equal(parse("groc 5").draft.values.envelope, "groceries");
  assert.equal(parse("dining out 5").draft.values.envelope, "dining-out");
  assert.equal(parse("car repairs 5").draft.values.envelope, "car-repairs");
  assert.equal(parse("5 dining out").draft.values.envelope, "dining-out");
});

test("reports unknown envelopes with suggestions instead of creating them", () => {
  const result = parse("grocery 42");
  assert.equal(result.ok, false);
  assert.match(result.error, /No envelope called "grocery"/);
  assert.ok(result.suggestions.includes("groceries"));
});

test("a former name resolves to the current one, and says so", () => {
  const result = parse("groceries 12.50", {
    // The current-name list no longer contains the old name.
    envelopes: ["provisions", "dining-out", "car-repairs", "travel"],
    aliases: { groceries: "provisions", food: "provisions" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.draft.values.envelope, "provisions");
  assert.equal(result.renamedFrom, "groceries");

  // A name that was never used still fails with suggestions.
  const unknown = parse("grocery 12.50", {
    envelopes: ["provisions", "dining-out", "car-repairs", "travel"],
    aliases: { groceries: "provisions" },
  });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /No envelope called/);
});

test("reports ambiguous prefixes", () => {
  const result = resolveEnvelope("car", ["car-repairs", "car-insurance"]);
  assert.equal(result.name, null);
  assert.equal(result.reason, "ambiguous");
  assert.deepEqual(result.candidates, ["car-repairs", "car-insurance"]);
});

test("requires an amount and an envelope", () => {
  assert.match(parse("groceries").error, /No amount found/);
  assert.equal(parse("").error, "");
  assert.match(parse("42").error, /No amount found|Which envelope/);
  assert.match(parse("move groceries travel").error, /No amount found/);
  assert.match(parse("move 50 groceries").error, /needs two envelopes/);
  assert.match(
    parse("move groceries groceries 5").error,
    /two different envelopes/,
  );
});

test("word order is explained when it is ambiguous", () => {
  const result = parse("groceries lunch 42.18");
  assert.equal(result.ok, false);
  assert.match(result.error, /extra words/);
  assert.match(result.error, /Note text goes after it/);
});

test("words containing digits are not mistaken for amounts", () => {
  const result = parse("groceries 42.18 aisle2");
  assert.equal(result.ok, true);
  assert.equal(result.draft.values.note, "aisle2");
  assert.equal(result.draft.values.amount, "42.18");
});

test("rejects negative amounts", () => {
  assert.match(parse("-5 groceries").error, /positive amount|No amount/);
});

test("applies a default account only to spends", () => {
  assert.equal(
    parse("groceries 5", { defaultAccount: "checking" }).draft.values.account,
    "checking",
  );
  assert.equal(
    parse("groceries +5", { defaultAccount: "checking" }).draft.values.account,
    undefined,
  );
});

test("warns when the file's currency and a typed currency disagree", () => {
  const result = parse("groceries 5 currency=EUR");
  assert.equal(result.draft.values.currency, "EUR");
  assert.equal(result.warnings.length, 1);
});

test("suggests envelopes by exact, prefix and subsequence match", () => {
  assert.deepEqual(suggestEnvelopes("groc", envelopes), ["groceries"]);
  assert.deepEqual(suggestEnvelopes("grcs", envelopes), ["groceries"]);
  assert.deepEqual(suggestEnvelopes("", envelopes), []);
});
