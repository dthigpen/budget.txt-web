import test from "node:test";
import assert from "node:assert/strict";
import {
  amountParts,
  currencyPrecision,
  formatAmount,
  formatMoney,
  isKnownCurrency,
  minorFromParts,
  parseAmount,
  parseLooseAmount,
  rescale,
} from "./money.js";

test("parses amounts into exact minor units", () => {
  assert.deepEqual(parseAmount("42", { precision: 2 }), {
    ok: true,
    minor: 4200,
    precision: 2,
  });
  assert.equal(parseAmount("42.1", { precision: 2 }).minor, 4210);
  assert.equal(parseAmount("42.10", { precision: 2 }).minor, 4210);
  assert.equal(parseAmount("0.00", { precision: 2 }).minor, 0);
  assert.equal(parseAmount("001", { precision: 2 }).minor, 100);
  assert.equal(parseAmount("1200", { precision: 0 }).minor, 1200);
  assert.equal(parseAmount("1.234", { precision: 3 }).minor, 1234);
});

test("the amount grammar is `[0-9]+(\\.[0-9]+)?`", () => {
  for (const invalid of [
    ".5",
    "1.",
    "+1",
    "-1",
    "1,000",
    "1e3",
    "",
    "abc",
    " ",
  ]) {
    assert.equal(
      parseAmount(invalid, { precision: 2 }).ok,
      false,
      `expected "${invalid}" to be invalid`,
    );
  }
  assert.equal(
    parseAmount("-50", { precision: 2, allowNegative: true }).minor,
    -5000,
  );
  assert.equal(parseAmount("-50", { precision: 2 }).ok, false);
});

test("over-precision is rejected rather than rounded", () => {
  const result = parseAmount("5.005", { precision: 2 });
  assert.equal(result.ok, false);
  assert.match(result.reason, /decimal/);
});

test("amount parts expose the file's own scale", () => {
  assert.deepEqual(amountParts("001.20"), {
    ok: true,
    negative: false,
    whole: "001",
    fraction: "20",
    decimals: 2,
  });
  assert.equal(amountParts("42").decimals, 0);
  assert.equal(amountParts("-42", { allowNegative: true }).negative, true);
  assert.equal(amountParts("-42").ok, false);
  assert.equal(minorFromParts(amountParts("1.5"), 2).minor, 150);
  assert.equal(minorFromParts(amountParts("1.234"), 2).ok, false);
});

test("formats minor units without floating point drift", () => {
  assert.equal(formatAmount(4218, 2), "42.18");
  assert.equal(formatAmount(5, 2), "0.05");
  assert.equal(formatAmount(-5, 2), "-0.05");
  assert.equal(formatAmount(1200, 0), "1200");
  assert.equal(formatAmount(15, 1), "1.5");
  assert.equal(formatMoney(123456789, 2, "USD"), "$1,234,567.89");
  assert.equal(formatMoney(-4218, 2, "USD"), "-$42.18");
  assert.equal(formatMoney(1200, 0, "JPY"), "¥1,200");
  assert.equal(formatMoney(4218, 2, ""), "42.18");
});

test("currency precision is normative and never guessed", () => {
  assert.equal(currencyPrecision("USD"), 2);
  assert.equal(currencyPrecision("jpy"), 0);
  assert.equal(currencyPrecision("BHD"), 3);
  assert.equal(currencyPrecision("CLF"), 4);
  assert.equal(currencyPrecision("MGA"), 1);
  // Unknown and absent currencies resolve to null: callers must report them
  // rather than assume two decimals.
  assert.equal(currencyPrecision("XYZ"), null);
  assert.equal(currencyPrecision(""), null);
  assert.equal(isKnownCurrency("usd"), true);
  assert.equal(isKnownCurrency("XYZ"), false);
});

test("rescales between precisions", () => {
  assert.equal(rescale(4218, 2, 0), 42);
  assert.equal(rescale(42, 0, 2), 4200);
  assert.equal(rescale(4218, 2, 3), 42180);
});

test("loose amounts tolerate typed symbols and separators", () => {
  assert.equal(parseLooseAmount("$1,234.50").minor, 123450);
  assert.equal(parseLooseAmount(" 42 ").minor, 4200);
  assert.equal(parseLooseAmount(".5").minor, 50);
  assert.equal(parseLooseAmount("(12.30)").minor, -1230);
  assert.equal(parseLooseAmount("-8").minor, -800);
  assert.equal(parseLooseAmount("").ok, false);
  assert.equal(parseLooseAmount("abc").ok, false);
  // Input leniency never produces an invalid file value: the UI writes 0.50.
  assert.equal(formatAmount(parseLooseAmount(".5").minor, 2), "0.50");
});
