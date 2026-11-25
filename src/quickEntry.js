/**
 * Quick entry: a forgiving one-line syntax for the transaction bar.
 *
 *  42.18 groceries @visa lunch
 *  +500 groceries
 *  move 50 groceries dining
 *  spend 12.50 dining merchant="Corner Cafe" note="lunch"
 *  2026-08-31 9.00 coffee
 *
 * The first token is the amount, the next is the envelope, `verb` may lead, and
 * the rest is interpreted as: `key=value` keywords (as in the file format),
 * `@account`, or note text.
 */
import { keywordOf, tokenize } from "./budgetTxt.js";
import { formatAmount, parseLooseAmount } from "./money.js";
import { isDate } from "./dates.js";

export const QUICK_VERBS = ["spend", "allocate", "move", "deallocate"];

const VERB_ALIASES = {
  spend: "spend",
  buy: "spend",
  paid: "spend",
  allocate: "allocate",
  alloc: "allocate",
  fund: "allocate",
  budget: "allocate",
  move: "move",
  mv: "move",
  shift: "move",
  deallocate: "deallocate",
  dealloc: "deallocate",
  withdraw: "deallocate",
};

/** Levenshtein distance with an early cutoff for long strings. */
function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

/** Rank of envelope-name suggestions for a fuzzy input. */
function scoreName(name, query) {
  const target = name.toLowerCase().replace(/-/g, " ");
  const needle = query.toLowerCase().replace(/-/g, " ").trim();
  if (!needle) return 0;
  if (target === needle) return 100;
  if (target.startsWith(needle)) {
    return 90 - Math.min(30, target.length - needle.length);
  }
  if (target.includes(needle)) return 70;
  const distance = editDistance(target, needle);
  const similarity = 1 - distance / Math.max(target.length, needle.length);
  if (similarity >= 0.6) return Math.round(similarity * 60);
  // Subsequence match: "grcs" matches "groceries".
  let position = 0;
  for (const character of target) {
    if (character === needle[position]) position += 1;
    if (position === needle.length) return 25;
  }
  return 0;
}

export function suggestEnvelopes(query, names, limit = 5) {
  const trimmed = String(query ?? "").trim();
  if (!trimmed) return [];
  return names
    .map((name) => ({ name, score: scoreName(name, trimmed) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.name);
}

/**
 * Resolves a typed envelope reference against existing envelopes.
 * Accepts an exact name, a case-insensitive name, or a unique prefix.
 */
export function resolveEnvelope(query, names) {
  const needle = String(query ?? "").trim();
  if (!needle) return { name: null, reason: "missing" };
  if (names.includes(needle)) return { name: needle, corrected: false };
  const lower = needle.toLowerCase();
  const exact = names.find((name) => name.toLowerCase() === lower);
  if (exact) return { name: exact, corrected: exact !== needle };
  const prefixed = names.filter((name) => name.toLowerCase().startsWith(lower));
  if (prefixed.length === 1) return { name: prefixed[0], corrected: true };
  if (prefixed.length > 1) {
    return { name: null, reason: "ambiguous", candidates: prefixed };
  }
  return {
    name: null,
    reason: "unknown",
    suggestions: suggestEnvelopes(needle, names),
  };
}

/** Greedy multi-token envelope match: "eating out" -> "eating-out". */
function matchEnvelopeTokens(tokens, names, startIndex) {
  const candidates = [];
  for (let length = 3; length >= 1; length -= 1) {
    const slice = tokens.slice(startIndex, startIndex + length);
    if (slice.length < length) continue;
    candidates.push({
      length,
      text: slice.map((token) => token.value).join("-"),
    });
  }
  for (const candidate of candidates) {
    const resolved = resolveEnvelope(candidate.text, names);
    if (resolved.name) return { ...resolved, consumed: candidate.length };
  }
  return null;
}

/**
 * Parses a quick-entry line into a draft record.
 *
 * @returns {{
 *   ok: boolean,
 *   error: string|null,
 *   draft: object|null,
 *   envelope: string|null,
 *   unknownEnvelope: string|null,
 *   suggestions: string[],
 *   warnings: string[],
 *   consumed: number,
 * }}
 */
export function parseQuickEntry(input, options = {}) {
  const {
    envelopes = [],
    today = "",
    precision = 2,
    currency = "",
    defaultAccount = "",
  } = options;
  const empty = {
    ok: false,
    error: null,
    draft: null,
    envelope: null,
    unknownEnvelope: null,
    suggestions: [],
    warnings: [],
    consumed: 0,
  };

  const text = String(input ?? "").trim();
  if (!text) return { ...empty, error: "" };

  const lexed = tokenize(text);
  if (lexed.error) return { ...empty, error: lexed.error };
  const tokens = [...lexed.tokens];
  const warnings = [];
  let cursor = 0;

  let verb = "spend";
  let date = today;

  // "+" prefix is an allocation shortcut.
  if (tokens[0]?.value === "+" || tokens[0]?.value.startsWith("+")) {
    verb = "allocate";
    const value = tokens[0].value;
    if (value.length > 1)
      tokens[0] = { ...tokens[0], value: value.slice(1), raw: undefined };
    else cursor += 1;
  } else if (VERB_ALIASES[tokens[0]?.value.toLowerCase()]) {
    verb = VERB_ALIASES[tokens[0].value.toLowerCase()];
    cursor += 1;
  }

  if (isDate(tokens[cursor]?.value)) {
    date = tokens[cursor].value;
    cursor += 1;
  }

  const amountToken = tokens[cursor];
  if (!amountToken) {
    return {
      ...empty,
      error: "Start with an amount, for example 42.18 groceries.",
    };
  }
  const amount = parseLooseAmount(amountToken.value, {
    precision,
    allowNegative: false,
  });
  if (!amount.ok) {
    return {
      ...empty,
      error: `"${amountToken.value}" is not an amount. ${amount.reason}`,
    };
  }
  if (amount.minor < 0) {
    return {
      ...empty,
      error: "Use a positive amount; pick the verb that matches the direction.",
    };
  }
  cursor += 1;

  const envelopeNames = envelopes;
  const values = { amount: formatAmount(amount.minor, precision) };
  const extras = [];
  let matchedEnvelope = null;
  let unknownEnvelope = null;
  let suggestions = [];

  function takeEnvelope(field, { required = true } = {}) {
    const match = matchEnvelopeTokens(tokens, envelopeNames, cursor);
    if (match) {
      values[field] = match.name;
      cursor += match.consumed;
      if (match.corrected) matchedEnvelope = match.name;
      return true;
    }
    const token = tokens[cursor];
    if (!token) {
      if (required) {
        const reason =
          verb === "move"
            ? "Which envelopes? Try: move 50 groceries dining"
            : "Which envelope?";
        warnings.push(reason);
      }
      return false;
    }
    const resolved = resolveEnvelope(token.value, envelopeNames);
    if (resolved.name) {
      values[field] = resolved.name;
      cursor += 1;
      if (resolved.corrected) matchedEnvelope = resolved.name;
      return true;
    }
    unknownEnvelope = token.value;
    suggestions = resolved.suggestions ?? resolved.candidates ?? [];
    cursor += 1;
    return false;
  }

  if (verb === "move") {
    takeEnvelope("from");
    // An explicit "to" separator is optional: `move 50 a to b`.
    if (tokens[cursor]?.value.toLowerCase() === "to") cursor += 1;
    takeEnvelope("to");
  } else {
    takeEnvelope("envelope");
  }

  let account = "";
  let merchant = "";
  const noteParts = [];

  while (cursor < tokens.length) {
    const token = tokens[cursor];
    const keyword = keywordOf(token);
    if (keyword) {
      const key = keyword.key.toLowerCase();
      if (["account", "merchant", "note", "currency"].includes(key)) {
        values[key] = keyword.value;
      } else {
        extras.push({
          type: "kw",
          key: keyword.key,
          value: keyword.value,
          raw: undefined,
        });
      }
      cursor += 1;
      continue;
    }
    if (token.value.startsWith("@") && token.value.length > 1) {
      account = token.value.slice(1);
      cursor += 1;
      continue;
    }
    noteParts.push(token.value);
    cursor += 1;
  }

  if (account) values.account = account;
  else if (defaultAccount && verb === "spend") values.account = defaultAccount;
  if (merchant) values.merchant = merchant;
  if (noteParts.length > 0) {
    const note = noteParts.join(" ");
    values.note = note;
  }

  if (unknownEnvelope) {
    const hint = suggestions.length
      ? ` Did you mean ${suggestions.slice(0, 3).join(", ")}?`
      : " Define it first with an envelope line.";
    return {
      ...empty,
      error: `No envelope called "${unknownEnvelope}".${hint}`,
      envelope: null,
      unknownEnvelope,
      suggestions,
    };
  }

  if (verb === "move" && (!values.from || !values.to)) {
    return {
      ...empty,
      error: "A move needs two envelopes: move 50 groceries dining",
    };
  }
  if (verb !== "move" && !values.envelope) {
    return {
      ...empty,
      error: "Which envelope? For example 42.18 groceries",
    };
  }
  if (verb === "move" && values.from === values.to) {
    return {
      ...empty,
      error: "A move needs two different envelopes.",
    };
  }

  if (
    values.currency &&
    String(values.currency).toUpperCase() !== currency &&
    currency
  ) {
    warnings.push(
      `This amount is in ${String(values.currency).toUpperCase()}, not the file currency (${currency}).`,
    );
  }

  return {
    ok: true,
    error: null,
    draft: { date, verb, values, extras },
    envelope: values.envelope ?? values.from,
    unknownEnvelope: null,
    suggestions: [],
    warnings,
    consumed: tokens.length,
    matchedEnvelope,
    amountMinor: amount.minor,
  };
}

/** Short help text for the quick-entry bar. */
export const QUICK_ENTRY_HINT =
  "42.18 groceries  ·  +500 groceries  ·  move 50 groceries dining  ·  @visa for an account";
