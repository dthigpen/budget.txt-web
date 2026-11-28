/**
 * Exact-decimal money handling.
 *
 * budget.txt requires money to be exact decimal quantities, so every amount is
 * stored as an integer number of minor units (cents for USD, yen for JPY, …)
 * and only converted to a string at the edges.
 *
 * The grammar for an ordinary amount is `[0-9]+(\.[0-9]+)?`. A leading `-` is
 * only accepted where the format says so (a `balance` assertion, which asserts
 * a resulting balance rather than performing an operation). A value with more
 * fractional digits than the currency permits is rejected, never rounded.
 */

/** ISO 4217 minor units, grouped by number of decimal places. */
const ZERO_DECIMAL = [
  // Currencies with no minor unit.
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "UYI",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
  // Funds, metals and testing codes: no minor unit either.
  "XAU",
  "XAG",
  "XBA",
  "XBB",
  "XBC",
  "XBD",
  "XDR",
  "XPD",
  "XPT",
  "XSU",
  "XTS",
  "XUA",
  "XXX",
];

// Currencies whose minor unit is one fifth of the major unit.
const ONE_DECIMAL = ["MGA", "MRU"];

const THREE_DECIMAL = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];

const FOUR_DECIMAL = ["CLF", "UYW"];

// Every remaining ISO 4217 code uses two decimal places. Currency codes that
// are not in this set are unsupported: the format does not allow guessing a
// precision, so tools must report them instead of assuming two decimals.
const TWO_DECIMAL = `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN
BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CNY COP COU CRC
CUC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ
GYD HKD HNL HRK HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP
LKR LRD LSL LYD MAD MDL MKD MMK MNT MOP MUR MVR MWK MXN MXV MYR MZN NAD NGN
NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK
SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS
UAH USD USN UYU UZS VED VEF VES WST XCD YER ZAR ZMW ZWL`.split(/\s+/);

const BY_CURRENCY = new Map();
for (const code of ZERO_DECIMAL) BY_CURRENCY.set(code, 0);
for (const code of ONE_DECIMAL) BY_CURRENCY.set(code, 1);
for (const code of THREE_DECIMAL) BY_CURRENCY.set(code, 3);
for (const code of FOUR_DECIMAL) BY_CURRENCY.set(code, 4);
for (const code of TWO_DECIMAL) BY_CURRENCY.set(code, 2);

export const DEFAULT_PRECISION = 2;

const SYMBOLS = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  CNY: "¥",
  INR: "₹",
  KRW: "₩",
  RUB: "₽",
  CAD: "CA$",
  AUD: "A$",
  NZD: "NZ$",
  CHF: "CHF",
  SEK: "kr",
  NOK: "kr",
  DKK: "kr",
  BRL: "R$",
  MXN: "MX$",
  ZAR: "R",
};

/** Uppercases and trims a currency code, returning "" when absent. */
export function normalizeCurrency(code) {
  return typeof code === "string" ? code.trim().toUpperCase() : "";
}

export function isKnownCurrency(code) {
  return BY_CURRENCY.has(normalizeCurrency(code));
}

/** Every currency code this implementation understands, for pickers. */
export function currencyCodes() {
  return [...BY_CURRENCY.keys()].sort();
}

/**
 * Decimal places for a currency, or `null` when the code is missing or not
 * recognised. Callers must not substitute a default: the precision has to be
 * resolved, or the amounts reported as unverifiable.
 */
export function currencyPrecision(code) {
  return BY_CURRENCY.get(normalizeCurrency(code)) ?? null;
}

export function currencySymbol(code) {
  const normalized = normalizeCurrency(code);
  return SYMBOLS[normalized] || normalized;
}

/**
 * Splits an amount token into exact decimal parts without applying a currency
 * precision. Used to inspect the file's own scale (for example when the
 * currency is unsupported) without assuming a number of decimal places.
 *
 * @returns {{ok: true, negative: boolean, whole: string, fraction: string,
 *            decimals: number} | {ok: false, reason: string}}
 */
export function amountParts(text, options = {}) {
  const { allowNegative = false } = options;
  if (typeof text !== "string" || text === "") {
    return { ok: false, reason: "An amount is required." };
  }
  const match = text.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) {
    return {
      ok: false,
      reason: `"${text}" is not a valid amount; expected digits, optionally with a decimal point.`,
    };
  }
  const [, sign, whole, fraction = ""] = match;
  const negative = sign === "-";
  if (negative && !allowNegative) {
    return {
      ok: false,
      reason:
        "Negative amounts are not allowed here; use the verb that matches the direction.",
    };
  }
  return { ok: true, negative, whole, fraction, decimals: fraction.length };
}

/** Converts exact decimal parts to integer minor units at a given precision. */
export function minorFromParts(parts, precision) {
  if (!parts?.ok)
    return { ok: false, reason: parts?.reason ?? "Invalid amount." };
  if (parts.decimals > precision) {
    return {
      ok: false,
      reason: `Too many decimal places for this currency (at most ${precision}).`,
    };
  }
  const whole = Number(parts.whole);
  if (!Number.isSafeInteger(whole)) {
    return { ok: false, reason: "This amount is too large." };
  }
  const suffix = parts.fraction.padEnd(precision, "0");
  const minor = whole * 10 ** precision + Number(suffix === "" ? 0 : suffix);
  if (!Number.isSafeInteger(minor)) {
    return { ok: false, reason: "This amount is too large." };
  }
  return { ok: true, minor: parts.negative ? -minor : minor };
}

/**
 * Parses an amount token against a currency's precision.
 *
 * @returns {{ok: true, minor: number, precision: number} | {ok: false, reason: string}}
 */
export function parseAmount(text, options = {}) {
  const { precision = DEFAULT_PRECISION, allowNegative = false } = options;
  const parts = amountParts(text, { allowNegative });
  if (!parts.ok) return parts;
  const minor = minorFromParts(parts, precision);
  if (!minor.ok) return minor;
  return { ok: true, minor: minor.minor, precision };
}

/** Formats integer minor units as a plain decimal string. */
export function formatAmount(minor, precision = DEFAULT_PRECISION) {
  if (!Number.isFinite(minor)) return "";
  const negative = minor < 0;
  const absolute = Math.abs(Math.round(minor));
  const scale = 10 ** precision;
  const whole = Math.floor(absolute / scale);
  const fraction = absolute % scale;
  const body =
    precision === 0
      ? String(whole)
      : `${whole}.${String(fraction).padStart(precision, "0")}`;
  return negative ? `-${body}` : body;
}

/**
 * Human-facing money string, e.g. `$42.18`, `-$1,204.00`, `¥1,200`.
 * With no currency it returns `1,204.00` and no symbol.
 */
export function formatMoney(
  minor,
  precision = DEFAULT_PRECISION,
  currency = "",
) {
  const amount = formatAmount(minor, precision);
  const [whole, fraction] = amount.split(".");
  const negative = whole.startsWith("-");
  const digits = (negative ? whole.slice(1) : whole).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ",",
  );
  const magnitude = fraction === undefined ? digits : `${digits}.${fraction}`;
  const symbol = currency ? currencySymbol(currency) : "";
  const body = symbol ? `${symbol}${magnitude}` : magnitude;
  return negative ? `-${body}` : body;
}

/** Re-scales minor units from one precision to another, rounding if needed. */
export function rescale(minor, from, to) {
  if (from === to) return minor;
  if (to > from) return minor * 10 ** (to - from);
  return Math.round(minor / 10 ** (from - to));
}

/**
 * Parses a user-typed amount. UI inputs may accept symbols, separators,
 * parentheses and a leading `.5`; what gets written to the file is always the
 * canonical form produced by `formatAmount`.
 */
export function parseLooseAmount(text, options = {}) {
  const { precision = DEFAULT_PRECISION, allowNegative = true } = options;
  if (typeof text !== "string")
    return { ok: false, reason: "Enter an amount." };
  let cleaned = text.trim();
  if (!cleaned) return { ok: false, reason: "Enter an amount." };
  let negative = false;
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.replace(/[\s,_]/g, "").replace(/[^\d.\-+]/g, "");
  if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
  if (cleaned.startsWith("-")) {
    negative = true;
    cleaned = cleaned.slice(1);
  }
  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === "" || cleaned === ".") {
    return { ok: false, reason: `"${text}" is not a number.` };
  }
  // Accept a bare decimal fraction on input (`0.5` once written).
  if (cleaned.startsWith(".")) cleaned = `0${cleaned}`;
  if (cleaned.endsWith(".")) cleaned = cleaned.slice(0, -1);
  const parsed = parseAmount(cleaned, {
    precision,
    allowNegative: allowNegative || negative,
  });
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    minor: negative ? -Math.abs(parsed.minor) : parsed.minor,
    precision,
  };
}
