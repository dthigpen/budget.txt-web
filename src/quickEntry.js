/**
 * Quick entry: a forgiving one-line syntax for the transaction bar.
 *
 * The file format is subject-first (`spend groceries 42.18`). Typing is allowed
 * to be either way round, because "amount then category" is a common habit:
 *
 *  groceries 42.18 @visa lunch
 *  42.18 groceries @visa lunch            (same record)
 *  groceries +500                         (+ allocates)
 *  groceries dining 50                    (a move)
 *  move groceries dining 50
 *  spend dining 12.50 merchant="Corner Cafe" note="lunch"
 *  2026-08-31 coffee 9.00
 *
 * What is written to the file is always the canonical subject-first line.
 */
import { keywordOf, tokenize } from "./budgetTxt.js";
import { formatAmount, parseLooseAmount } from "./money.js";
import { isDate } from "./dates.js";
import {
  matchEnvelopeTokens,
  resolveEnvelope,
  suggestEnvelopes,
} from "./envelopeNames.js";

// Re-exported so existing callers (and tests) keep one import site.
export { resolveEnvelope, suggestEnvelopes };

export const QUICK_VERBS = ["spend", "allocate", "move", "deallocate"];

const VERB_ALIASES = {
  spend: "spend",
  buy: "spend",
  paid: "spend",
  assign: "assign",
  fund: "assign",
  allocate: "allocate",
  alloc: "allocate",
  move: "move",
  mv: "move",
  shift: "move",
  unassign: "unassign",
  deallocate: "deallocate",
  dealloc: "deallocate",
};

/** Verbs that act on the budget boundary, with no envelope. */
const BOUNDARY_VERBS = new Set(["allocate", "deallocate"]);

/** A token that could be an amount (never "aisle2" or a note word). */
const AMOUNT_LIKE = /^[+$(-]?\.?\d/;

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
 *   order: "subject-first"|"amount-first",
 * }}
 */
export function parseQuickEntry(input, options = {}) {
  const {
    envelopes = [],
    today = "",
    precision = 2,
    currency = "",
    defaultAccount = "",
    aliases = {},
  } = options;
  const empty = {
    ok: false,
    error: null,
    draft: null,
    envelope: null,
    unknownEnvelope: null,
    suggestions: [],
    warnings: [],
    order: "subject-first",
  };

  const text = String(input ?? "").trim();
  if (!text) return { ...empty, error: "" };

  const lexed = tokenize(text);
  if (lexed.error) return { ...empty, error: lexed.error };
  const tokens = [...lexed.tokens];
  const warnings = [];
  let cursor = 0;
  let verb = "spend";
  let explicitVerb = false;
  let date = today;

  if (VERB_ALIASES[tokens[0]?.value.toLowerCase()]) {
    verb = VERB_ALIASES[tokens[0].value.toLowerCase()];
    explicitVerb = true;
    cursor += 1;
  } else if (/^\+\d/.test(tokens[0]?.value ?? "")) {
    // Leading "+500" means an allocation.
    verb = "allocate";
  }

  if (isDate(tokens[cursor]?.value)) {
    date = tokens[cursor].value;
    cursor += 1;
  }

  const rest = tokens.slice(cursor);
  if (rest.length === 0) {
    return {
      ...empty,
      error:
        "Start with an envelope and an amount, for example groceries 42.18.",
    };
  }

  const amountPosition = rest.findIndex(
    (token) => !token.value.startsWith("@") && AMOUNT_LIKE.test(token.value),
  );
  if (amountPosition === -1) {
    return {
      ...empty,
      error: `No amount found in “${text}”. Try groceries 42.18.`,
    };
  }

  const amountToken = rest[amountPosition];
  const plusPrefix = amountToken.value.startsWith("+");
  const amount = parseLooseAmount(amountToken.value.replace(/^\+/, ""), {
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
  // A `+` means money going into an envelope from the pool when an envelope
  // follows, and money being brought into the budget when nothing does.
  if (plusPrefix && !explicitVerb) verb = "assign";

  const order = amountPosition === 0 ? "amount-first" : "subject-first";
  let envelopeCount = BOUNDARY_VERBS.has(verb) ? 0 : verb === "move" ? 2 : 1;
  const values = { amount: formatAmount(amount.minor, precision) };
  const extras = [];
  let matchedEnvelope = null;
  let renamedFrom = null;

  /** Greedily resolves up to `envelopeCount` names between `from` and `until`. */
  function consumeEnvelopes(from, until, count) {
    let index = from;
    const names = [];
    let unknown = null;
    let suggestions = [];
    while (names.length < count && index < until) {
      const token = rest[index];
      // Keyword arguments and @accounts belong to the tail, not to envelopes.
      if (keywordOf(token)) break;
      if (
        verb === "move" &&
        names.length === 1 &&
        token.value.toLowerCase() === "to"
      ) {
        index += 1;
        continue;
      }
      if (count === 0)
        return {
          names: [],
          nextIndex: from,
          leftover: until - from,
          leftoverTokens: [],
          unknown: null,
          suggestions: [],
        };
      const room = Math.min(3, until - index);
      const match = matchEnvelopeTokens(rest, envelopes, index, room, aliases);
      if (match) {
        names.push(match.name);
        if (match.corrected) matchedEnvelope = match.name;
        if (match.renamedFrom) renamedFrom = match.renamedFrom;
        index += match.consumed;
        continue;
      }
      const direct = resolveEnvelope(token.value, envelopes, aliases);
      if (direct.name) {
        names.push(direct.name);
        if (direct.corrected) matchedEnvelope = direct.name;
        index += 1;
        continue;
      }
      unknown = token.value;
      suggestions = direct.suggestions ?? direct.candidates ?? [];
      index += 1;
    }
    return {
      names,
      nextIndex: index,
      unknown,
      suggestions,
      leftover: until - index,
      leftoverTokens: rest.slice(index, until).map((entry) => entry.value),
    };
  }

  let consumed;
  let tailStart;
  if (amountPosition === 0) {
    // Amount first: envelopes follow, then any note text.
    consumed = consumeEnvelopes(1, rest.length, envelopeCount);
    tailStart = consumed.nextIndex;
  } else {
    consumed = consumeEnvelopes(0, amountPosition, envelopeCount);
    // Two resolvable envelopes before the amount is a move, even without the
    // keyword: `groceries travel 50`. An unresolvable word is not.
    if (verb === "spend" && consumed.leftover > 0 && !consumed.unknown) {
      const asMove = consumeEnvelopes(0, amountPosition, 2);
      if (asMove.names.length === 2 && asMove.nextIndex === amountPosition) {
        verb = "move";
        envelopeCount = 2;
        consumed = asMove;
      }
    }
    tailStart = amountPosition + 1;
  }
  const resolvedNames = consumed.names;

  if (consumed.unknown) {
    const hint = consumed.suggestions.length
      ? ` Did you mean ${consumed.suggestions.slice(0, 3).join(", ")}?`
      : " Define it first with an envelope line.";
    return {
      ...empty,
      error: `No envelope called "${consumed.unknown}".${hint}`,
      unknownEnvelope: consumed.unknown,
      suggestions: consumed.suggestions,
      order,
    };
  }

  if (resolvedNames.length < envelopeCount) {
    // `+2500` with no envelope brings money into the budget rather than
    // assigning it: the pool is the only place an amount can go on its own.
    if (
      plusPrefix &&
      !explicitVerb &&
      verb === "assign" &&
      resolvedNames.length === 0
    ) {
      verb = "allocate";
      envelopeCount = 0;
    } else {
      return {
        ...empty,
        error:
          verb === "move"
            ? "A move needs two envelopes: move groceries dining 50.00"
            : "Which envelope? For example groceries 42.18",
        order,
      };
    }
  }

  // Only the subject-first order has tokens that cannot be note text: words
  // between the envelope and the amount. In amount-first order everything after
  // the envelopes is the tail (keywords, @account, note text).
  if (amountPosition !== 0 && consumed.leftover > 0) {
    return {
      ...empty,
      error:
        verb === "move"
          ? `A move takes two envelopes, but I also found ${consumed.leftoverTokens.join(" ")} before the amount.`
          : `I found extra words (“${consumed.leftoverTokens.join(" ")}”) before the amount. Note text goes after it: ${resolvedNames[0] ?? "groceries"} ${values.amount} ${consumed.leftoverTokens.join(" ")}`,
      order,
    };
  }

  if (verb === "move") {
    [values.from, values.to] = resolvedNames;
    if (values.from === values.to) {
      return {
        ...empty,
        error: "A move needs two different envelopes.",
        order,
      };
    }
  } else if (resolvedNames.length > 0) {
    [values.envelope] = resolvedNames;
  }

  // Everything after the amount (or after the envelopes) is keywords, an
  // @account, or note text.
  let account = "";
  const noteParts = [];
  for (const token of rest.slice(tailStart)) {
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
      continue;
    }
    if (token.value.startsWith("@") && token.value.length > 1) {
      // Only a spend carries a payment account; elsewhere the token would be
      // dropped, so it stays as note text instead.
      if (verb === "spend") account = token.value.slice(1);
      else noteParts.push(token.value);
      continue;
    }
    noteParts.push(token.value);
  }

  if (account) values.account = account;
  else if (defaultAccount && verb === "spend") values.account = defaultAccount;
  if (noteParts.length > 0) values.note = noteParts.join(" ");

  if (
    values.currency &&
    currency &&
    String(values.currency).toUpperCase() !== currency
  ) {
    warnings.push(
      `This amount is in ${String(values.currency).toUpperCase()}, but the file uses ${currency}. The file has one currency.`,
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
    order,
    matchedEnvelope,
    renamedFrom,
    amountMinor: amount.minor,
  };
}

/** Short help text for the quick-entry bar. */
export const QUICK_ENTRY_HINT =
  "groceries 42.18  ·  +2500 to bring money in  ·  groceries +500 to assign it  ·  @visa for an account";
