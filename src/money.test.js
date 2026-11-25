import test from "node:test";
import assert from "node:assert/strict";
import {
  currencyPrecision,
  formatAmount,
  formatMoney,
  parseAmount,
  parseLooseAmount,
  rescale,
} from "./money.js";

test("parses whole and fractional amounts into minor units", () => {
  assert.deepEqual(parseAmount("42", { precision: 2 }), {
    ok: true,
    minor: 4200,
    precision: 2,
  });
  assert.equal(parseAmount("42.1", { precision: 2 }).minor, 4210);
  assert.equal(parseAmount("42.18", { precision: 2 }).minor, 4218);
  assert.equal(parseAmount(".5", { precision: 2 }).minor, 50);
  assert.equal(parseAmount("0", { precision: 2 }).minor, 0);
  assert.equal(parseAmount("1200", { precision: 0 }).minor, 1200);
  assert.equal(parseAmount("1.234", { precision: 3 }).minor, 1234);
});

test("formats minor units without floating point drift", () => {
  assert.equal(formatAmount(4218, 2), "42.18");
  assert.equal(formatAmount(5, 2), "0.05");
  assert.equal(formatAmount(-5, 2), "-0.05");
  assert.equal(formatAmount(1200, 0), "1200");
  assert.equal(formatAmount(0, 2), "0.00");
  assert.equal(formatMoney(123456789, 2, "USD"), "$1,234,567.89");
  assert.equal(formatMoney(-4218, 2, "USD"), "-$42.18");
  assert.equal(formatMoney(1200, 0, "JPY"), "¥1,200");
  assert.equal(formatMoney(4218, 2, ""), "42.18");
});

test("rejects negative, malformed and over-precise amounts", () => {
  assert.equal(parseAmount("-5", { precision: 2 }).ok, false);
  assert.equal(
    parseAmount("-5", { precision: 2, allowNegative: true }).minor,
    -500,
  );
  assert.equal(parseAmount("1,000", { precision: 2 }).ok, false);
  assert.equal(parseAmount("1e3", { precision: 2 }).ok, false);
  assert.equal(parseAmount("+5", { precision: 2 }).ok, false);
  assert.equal(parseAmount("5.005", { precision: 2 }).ok, false);
  assert.equal(parseAmount("", { precision: 2 }).ok, false);
  assert.equal(parseAmount("-", { precision: 2 }).ok, false);
});

test("knows currency precision", () => {
  assert.equal(currencyPrecision("USD"), 2);
  assert.equal(currencyPrecision("JPY"), 0);
  assert.equal(currencyPrecision("bhd"), 3);
  assert.equal(currencyPrecision(""), 2);
  assert.equal(currencyPrecision("GBP", 3), 2);
  assert.equal(currencyPrecision("XYZ"), 2);
});

test("rescales between precisions", () => {
  assert.equal(rescale(4218, 2, 0), 42);
  assert.equal(rescale(42, 0, 2), 4200);
  assert.equal(rescale(4218, 2, 3), 42180);
});

test("loose amounts tolerate typed symbols and separators", () => {
  assert.equal(parseLooseAmount("$1,234.50").minor, 123450);
  assert.equal(parseLooseAmount(" 42 ").minor, 4200);
  assert.equal(parseLooseAmount("(12.30)").minor, -1230);
  assert.equal(parseLooseAmount("-8").minor, -800);
  assert.equal(parseLooseAmount("").ok, false);
  assert.equal(parseLooseAmount("abc").ok, false);
});
