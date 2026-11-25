/**
 * Exact-decimal money handling.
 *
 * budget.txt requires money to be exact decimal quantities, so every amount is
 * stored as an integer number of minor units (cents for USD, yen for JPY, ...)
 * and only converted to a string at the edges.
 */

// Currencies whose minor unit is the currency itself.
const ZERO_DECIMAL = new Set([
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
]);

// Currencies with three decimal places.
const THREE_DECIMAL = new Set([
  "BHD",
  "IQD",
  "JOD",
  "KWD",
  "LYD",
  "OMR",
  "TND",
]);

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

export const DEFAULT_PRECISION = 2;

/** Uppercases and trims a currency code, returning "" when absent. */
export function normalizeCurrency(code) {
  return typeof code === "string" ? code.trim().toUpperCase() : "";
}

/**
 * Number of decimal places for a currency. Unknown/absent currencies fall back
 * to the caller's default (two decimals unless the file says otherwise).
 */
export function currencyPrecision(code, fallback = DEFAULT_PRECISION) {
  const normalized = normalizeCurrency(code);
  if (!normalized) return fallback;
  if (ZERO_DECIMAL.has(normalized)) return 0;
  if (THREE_DECIMAL.has(normalized)) return 3;
  return DEFAULT_PRECISION;
}

export function currencySymbol(code) {
  const normalized = normalizeCurrency(code);
  return SYMBOLS[normalized] || normalized;
}

/**
 * Parses a monetary amount string into integer minor units.
 *
 * Accepts `42`, `42.5`, `42.50`, `.5` and, when `allowNegative` is set, a
 * leading `-`. Rejects thousands separators, exponents, a leading `+`, and
 * more decimal places than the currency allows.
 *
 * @returns {{ok: true, minor: number, precision: number} | {ok: false, reason: string}}
 */
export function parseAmount(text, options = {}) {
  const { precision = DEFAULT_PRECISION, allowNegative = false } = options;
  if (typeof text !== "string" || text === "") {
    return { ok: false, reason: "An amount is required." };
  }
  const match = text.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!match) {
    return {
      ok: false,
      reason: `"${text}" is not a plain decimal amount.`,
    };
  }
  const [, sign, whole, fraction = ""] = match;
  if (whole === "" && fraction === "") {
    return { ok: false, reason: `"${text}" is not a plain decimal amount.` };
  }
  const negative = sign === "-";
  if (negative && !allowNegative) {
    return {
      ok: false,
      reason: "Negative amounts are not allowed here; use the opposite verb.",
    };
  }
  if (fraction.length > precision) {
    return {
      ok: false,
      reason: `"${text}" has more than ${precision} decimal place${precision === 1 ? "" : "s"}.`,
    };
  }
  const wholeValue = whole === "" ? 0 : Number(whole);
  if (!Number.isSafeInteger(wholeValue)) {
    return { ok: false, reason: `"${text}" is too large.` };
  }
  const scale = 10 ** precision;
  const minor = wholeValue * scale + Number(fraction.padEnd(precision, "0"));
  if (!Number.isSafeInteger(minor)) {
    return { ok: false, reason: `"${text}" is too large.` };
  }
  return { ok: true, minor: negative ? -minor : minor, precision };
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
 * For an unknown currency it returns `1,204.00` with no symbol.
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
 * Parses a user-typed amount with optional currency symbols/separators. Used by
 * UI inputs only; the file parser is strict.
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
