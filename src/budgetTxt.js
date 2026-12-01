/**
 * Parsing and serialization for the budget.txt plain-text format.
 *
 * Grammar rules this module implements:
 *  - Money verbs are subject-first: the envelope(s) come before the amount.
 *  - `note` consumes the rest of the line as literal text.
 *  - `meta` is exactly `KEY VALUE` with a single-token value and no keywords.
 *  - Amounts are `[0-9]+(\.[0-9]+)?` (with an explicit negative exception for
 *    the `balance` verb, which asserts a resulting balance).
 *  - Unknown verbs are *unsupported*: reported, preserved, never evaluated.
 *  - Parsing never throws; problems become `issues` on the parsed line.
 *  - Every token keeps its original text (`raw`) so a line that was not edited
 *    can be rewritten byte-for-byte, including unknown keyword arguments.
 */
import { isDate } from "./dates.js";
import { amountParts, minorFromParts } from "./money.js";

/** The sentinel that clears a clearable definition property. */
export const CLEAR_SENTINEL = "none";

/** Envelope properties that may be cleared with an unquoted `none`. */
export const CLEARABLE_ENVELOPE_PROPERTIES = ["budget", "note"];

/**
 * `accumulates=true` marks a target as cumulative: money builds up here rather
 * than being spent down each window, so the figure to compare the target against
 * is the available balance instead of spending in a window. Booleans use values
 * rather than the `none` sentinel: `accumulates=false` is how you turn it off.
 */
export const ENVELOPE_ACCUMULATES = "accumulates";

/** A keyword reserved by the period extension: recognised, not applied yet. */
export const ENVELOPE_PERIOD = "period";

/** The reserved word that names the unallocated pool in assertions. */
export const POOL_NAME = "unassigned";

/** Verb schemas: positional arguments in order, plus core keywords. */
export const VERBS = {
  allocate: {
    label: "Allocate",
    help: "Bring money into the budget, increasing the unallocated pool.",
    args: [{ name: "amount", kind: "amount" }],
    keywords: ["note", "currency"],
  },
  assign: {
    label: "Assign",
    help: "Give money in the unallocated pool a purpose.",
    args: [
      { name: "envelope", kind: "name" },
      { name: "amount", kind: "amount" },
    ],
    keywords: ["note"],
  },
  spend: {
    label: "Spend",
    help: "Record spending out of an envelope.",
    args: [
      { name: "envelope", kind: "name" },
      { name: "amount", kind: "amount" },
    ],
    keywords: ["account", "merchant", "note", "currency"],
  },
  unassign: {
    label: "Unassign",
    help: "Return assigned money from an envelope to the unallocated pool.",
    args: [
      { name: "envelope", kind: "name" },
      { name: "amount", kind: "amount" },
    ],
    keywords: ["note"],
  },
  deallocate: {
    label: "Deallocate",
    help: "Take money out of the budget, decreasing the unallocated pool.",
    args: [{ name: "amount", kind: "amount" }],
    keywords: ["note", "currency"],
  },
  move: {
    label: "Move",
    help: "Move available money between two envelopes.",
    args: [
      { name: "from", kind: "name" },
      { name: "to", kind: "name" },
      { name: "amount", kind: "amount" },
    ],
    keywords: ["note", "currency"],
  },
  envelope: {
    label: "Envelope",
    help: "Define an envelope and its budget target.",
    args: [{ name: "envelope", kind: "name" }],
    // `formerly` first so a rename reads as a sentence: "food, formerly groceries".
    keywords: ["formerly", "budget", "note", "accumulates"],
    // A file has exactly one currency, so a currency here is rejected rather
    // than preserved as unknown extension vocabulary.
    forbidden: ["currency"],
  },
  close: {
    label: "Close",
    help: "End an envelope's current lifetime (balance must be zero).",
    args: [
      { name: "kind", kind: "literal", literal: "envelope" },
      { name: "envelope", kind: "name" },
    ],
    keywords: ["note"],
  },
  balance: {
    label: "Balance",
    help: "Assert a derived balance: an envelope's, or the unallocated pool's.",
    args: [
      // The reserved word `unassigned` addresses the pool here.
      { name: "envelope", kind: "balance-subject" },
      { name: "amount", kind: "signed-amount" },
    ],
    keywords: ["note"],
  },
  note: {
    label: "Note",
    help: "Record a standalone dated note; the rest of the line is the text.",
    args: [{ name: "text", kind: "raw-text" }],
    keywords: [],
    // The rest of the line is literal text, so nothing after the verb is
    // tokenized into arguments.
    restOfLine: true,
  },
  meta: {
    label: "Meta",
    help: "Store dated metadata for tools and extensions.",
    args: [
      { name: "key", kind: "meta-key" },
      { name: "value", kind: "token" },
    ],
    keywords: [],
    allowExtras: false,
  },
};

export const CORE_VERB_NAMES = Object.keys(VERBS);
export const DECLARATIONS = ["!options", "!meta"];
export const FORMAT_VERSION = "1.0";
export const VERSION_PATTERN = /^\d+\.\d+$/;

const KEY = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const META_KEY = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function issue(severity, code, message) {
  return { severity, code, message };
}

/**
 * Splits a line into tokens, honoring double quotes and `\"` / `\\` escapes.
 * Tokens carry their offsets so rest-of-line values can be sliced verbatim.
 */
export function tokenize(line) {
  const tokens = [];
  let index = 0;
  const length = line.length;
  while (index < length) {
    while (index < length && /\s/.test(line[index])) index += 1;
    if (index >= length) break;
    const start = index;
    let value = "";
    let quoted = false;
    while (index < length && !/\s/.test(line[index])) {
      const character = line[index];
      if (character !== '"') {
        value += character;
        index += 1;
        continue;
      }
      quoted = true;
      index += 1;
      let closed = false;
      while (index < length) {
        const inner = line[index];
        if (
          inner === "\\" &&
          (line[index + 1] === '"' || line[index + 1] === "\\")
        ) {
          value += line[index + 1];
          index += 2;
          continue;
        }
        if (inner === '"') {
          index += 1;
          closed = true;
          break;
        }
        value += inner;
        index += 1;
      }
      if (!closed) {
        return {
          tokens,
          error: `Unterminated quote in "${line.slice(start)}".`,
          position: start,
        };
      }
    }
    tokens.push({
      raw: line.slice(start, index),
      value,
      quoted,
      start,
      end: index,
    });
  }
  return { tokens };
}

/** True when a token is `key=value` rather than a positional argument. */
export function keywordOf(token) {
  const equals = token.raw.indexOf("=");
  if (equals <= 0) return null;
  const key = token.raw.slice(0, equals);
  if (!KEY.test(key)) return null;
  if (token.value.length < key.length + 1) return null;
  return { key, value: token.value.slice(key.length + 1), raw: token.raw };
}

/**
 * True when the value was written inside quotes. Keyword entries keep the whole
 * `key=value` token as `raw`, so the value segment is what matters.
 */
export function wasQuoted(entry) {
  if (typeof entry?.raw !== "string") return false;
  const equals = entry.raw.indexOf("=");
  const value = equals === -1 ? entry.raw : entry.raw.slice(equals + 1);
  return value.startsWith('"');
}

/** True when a definition property value is the unquoted `none` sentinel. */
export function isCleared(entry) {
  return entry?.value === CLEAR_SENTINEL && !wasQuoted(entry);
}

/**
 * Quotes a value only when the grammar requires it.
 *
 * `forceQuote` is used for text values whose literal content is the clear
 * sentinel: writing `none` unquoted would clear the property instead.
 */
export function formatValue(value, { forceQuote = false } = {}) {
  if (typeof value !== "string") return "";
  if (value === "") return '""';
  if (
    forceQuote ||
    /[\s"=\\]/.test(value) ||
    value.startsWith("!") ||
    value.startsWith("#")
  ) {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return value;
}

/** Canonical multi-word text for free-form values (always quoted). */
export function formatText(text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed === "" ? '""' : formatValue(trimmed);
}

/**
 * Envelope-name problems. Canonical names are kebab-case; anything that cannot
 * round-trip unquoted is an error, mild deviations are warnings.
 *
 * With subject-first money verbs the first positional is always a name, so a
 * name that looks like an amount or a date would be genuinely ambiguous.
 */
export function nameIssue(name) {
  if (!name) {
    return { severity: "error", message: "An envelope name is required." };
  }
  if (/\s/.test(name)) {
    return {
      severity: "error",
      message: "Envelope names cannot contain whitespace (use hyphens).",
    };
  }
  if (name.includes("=")) {
    return {
      severity: "error",
      message: "Envelope names cannot contain '='.",
    };
  }
  if (name.startsWith('"') || name.endsWith('"')) {
    return {
      severity: "error",
      message: "Envelope names cannot start or end with a quote.",
    };
  }
  if (isDate(name) || /^\d+(?:\.\d+)?$/.test(name)) {
    return {
      severity: "error",
      message:
        "Envelope names cannot be a date or a plain number; they would be ambiguous with a date or an amount.",
    };
  }
  if (name === CLEAR_SENTINEL) {
    return {
      severity: "error",
      message: `Envelope names cannot be "${CLEAR_SENTINEL}".`,
    };
  }
  if (name === POOL_NAME) {
    return {
      severity: "error",
      message: `"${POOL_NAME}" names the unallocated pool and cannot be an envelope name.`,
    };
  }
  if (!KEBAB.test(name) && /^[\x20-\x7e]+$/.test(name)) {
    return {
      severity: "warning",
      message: "Canonical envelope names are lowercase kebab-case.",
    };
  }
  return null;
}

/**
 * Parses one physical line into a node.
 *
 * Node kinds: `blank`, `declaration`, `record`, `unsupported`, `invalid`.
 */
export function parseLine(raw, lineIndex = 0) {
  const line = typeof raw === "string" ? raw : "";
  const trimmed = line.trim();
  const base = { raw: line, line: lineIndex, issues: [] };

  if (trimmed === "") return { ...base, kind: "blank" };

  // `note` is the one verb whose body is not tokenized, so handle it before
  // the ordinary argument loop.
  const noteMatch = /^(\d{4}-\d{2}-\d{2})\s+note(?:\s|$)/.exec(trimmed);
  if (noteMatch) {
    return parseNoteLine(trimmed, noteMatch, base);
  }

  const lexed = tokenize(trimmed);
  if (lexed.error) {
    return {
      ...base,
      kind: "invalid",
      issues: [issue("error", "lex", lexed.error)],
    };
  }
  const { tokens } = lexed;
  if (tokens.length === 0) return { ...base, kind: "blank" };

  if (trimmed.startsWith("!")) {
    return parseDeclaration(tokens, base);
  }

  const first = tokens[0].value;
  if (!isDate(first)) {
    return {
      ...base,
      kind: "invalid",
      issues: [
        issue(
          "error",
          "date",
          `Expected a YYYY-MM-DD date or a !declaration, found "${first}".`,
        ),
      ],
    };
  }

  const verb = tokens[1]?.value ?? "";
  if (!verb) {
    return {
      ...base,
      kind: "invalid",
      issues: [issue("error", "verb", "A date needs a verb after it.")],
    };
  }
  const schema = VERBS[verb];
  if (!schema) {
    return {
      ...base,
      kind: "unsupported",
      date: first,
      verb,
      issues: [
        issue(
          "unsupported",
          "unknown-verb",
          `Unsupported verb "${verb}": this file may use a newer format or an extension. The record is kept unchanged and its effect is unknown.`,
        ),
      ],
    };
  }

  const node = {
    ...base,
    kind: "record",
    date: first,
    verb,
    positionals: [],
    keywords: [],
  };

  const rest = tokens.slice(2);
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    const keyword = keywordOf(token);
    if (keyword) {
      const shortOfPositionals = node.positionals.length < schema.args.length;
      if (schema.allowExtras === false && shortOfPositionals) {
        // `meta KEY a=b`: the token looks like a keyword, so the value is
        // missing. Say what to do rather than reporting a bare arity error.
        node.issues.push(
          issue(
            "error",
            "quote-value",
            `"${keyword.key}=${keyword.value}" looks like a keyword argument. ${schema.label} takes a value here; quote it (for example "${keyword.key}=${keyword.value}" with quotes) if that is the intended value.`,
          ),
        );
        node.valueQuotedHint = true;
        continue;
      }
      node.keywords.push({ type: "kw", ...keyword });
      continue;
    }
    if (node.keywords.length > 0) {
      node.issues.push(
        issue(
          "error",
          "argument-order",
          "Positional arguments must come before keyword arguments.",
        ),
      );
    }
    node.positionals.push({ type: "pos", ...token });
  }

  attachSchema(node, schema);
  return node;
}

function parseNoteLine(trimmed, match, base) {
  if (!isDate(match[1])) {
    return {
      ...base,
      kind: "invalid",
      issues: [
        issue("error", "date", `"${match[1]}" is not a valid calendar date.`),
      ],
    };
  }
  const text = trimmed.slice(match[0].length).trim();
  const node = {
    ...base,
    kind: "record",
    date: match[1],
    verb: "note",
    positionals: [{ type: "pos", name: "text", value: text, verbatim: true }],
    keywords: [],
  };
  if (!text) {
    node.issues.push(
      issue("error", "missing-argument", "A note needs some text after it."),
    );
  }
  return node;
}

function parseDeclaration(tokens, base) {
  const name = tokens[0].value;
  if (!DECLARATIONS.includes(name)) {
    return {
      ...base,
      kind: "invalid",
      issues: [
        issue(
          "error",
          "declaration",
          `Unknown declaration "${name}"; expected !options or !meta.`,
        ),
      ],
    };
  }
  const keywords = [];
  for (const token of tokens.slice(1)) {
    const keyword = keywordOf(token);
    if (!keyword) {
      return {
        ...base,
        kind: "invalid",
        issues: [
          issue(
            "error",
            "declaration-keyword",
            `${name} only accepts KEY=VALUE arguments.`,
          ),
        ],
      };
    }
    keywords.push({ type: "kw", ...keyword });
  }
  if (keywords.length === 0) {
    return {
      ...base,
      kind: "invalid",
      issues: [
        issue(
          "error",
          "declaration-empty",
          `${name} needs at least one KEY=VALUE.`,
        ),
      ],
    };
  }
  return { ...base, kind: "declaration", name, keywords };
}

/** Assigns schema argument names and validates arity/shape. */
function attachSchema(node, schema) {
  const { args } = schema;
  const positionals = node.positionals;

  if (positionals.length < args.length && !node.valueQuotedHint) {
    node.issues.push(
      issue(
        "error",
        "missing-argument",
        `${schema.label} needs ${args.length} argument${args.length === 1 ? "" : "s"}; found ${positionals.length}.`,
      ),
    );
  } else if (positionals.length > args.length) {
    node.issues.push(
      issue(
        "error",
        "extra-argument",
        `${schema.label} takes ${args.length} argument${args.length === 1 ? "" : "s"}; found ${positionals.length}.`,
      ),
    );
  }

  positionals.forEach((positional, index) => {
    const spec = args[index];
    if (!spec) return;
    positional.name = spec.name;
    if (spec.kind === "literal" && positional.value !== spec.literal) {
      node.issues.push(
        issue(
          "error",
          "literal",
          `${schema.label} expects "${spec.literal}" here, found "${positional.value}".`,
        ),
      );
    }
    if (spec.kind === "amount" || spec.kind === "signed-amount") {
      const parts = amountParts(positional.value, {
        allowNegative: spec.kind === "signed-amount",
      });
      if (!parts.ok) {
        node.issues.push(issue("error", "amount", parts.reason));
      }
    }
    if (spec.kind === "name") {
      const problem = nameIssue(positional.value);
      if (problem) {
        node.issues.push(issue(problem.severity, "name", problem.message));
      }
    }
    if (spec.kind === "balance-subject" && positional.value !== POOL_NAME) {
      const problem = nameIssue(positional.value);
      if (problem) {
        node.issues.push(issue(problem.severity, "name", problem.message));
      }
    }
    if (spec.kind === "meta-key" && !META_KEY.test(positional.value)) {
      node.issues.push(
        issue(
          "error",
          "meta-key",
          `"${positional.value}" is not a valid meta key.`,
        ),
      );
    }
  });

  if (schema.allowExtras === false && node.keywords.length > 0) {
    node.issues.push(
      issue(
        "error",
        "no-keywords",
        `${schema.label} does not accept keyword arguments; it takes exactly ${args.length} value${args.length === 1 ? "" : "s"}.`,
      ),
    );
  }

  for (const forbidden of schema.forbidden ?? []) {
    if (node.keywords.some((keyword) => keyword.key === forbidden)) {
      node.issues.push(
        issue(
          "error",
          "forbidden-keyword",
          `${schema.label} does not accept "${forbidden}": a file has exactly one currency, declared with !options currency=….`,
        ),
      );
    }
  }
}

/** Serializes a parsed node back to a line, preserving untouched tokens. */
export function serializeNode(node) {
  if (!node) return "";
  if (node.kind === "blank") return "";
  if (node.kind === "invalid" || node.kind === "unsupported") {
    return (node.raw ?? "").trim();
  }
  if (node.kind === "declaration") {
    const parts = node.keywords.map(
      (keyword) =>
        keyword.raw || `${keyword.key}=${formatValue(keyword.value)}`,
    );
    return [node.name, ...parts].join(" ");
  }
  const positionalTokens = node.positionals.map((positional) => {
    // Rest-of-line text is literal: it is neither quoted nor unescaped.
    if (positional.verbatim) return positional.value;
    return positional.raw || formatValue(positional.value);
  });
  const keywordTokens = node.keywords.map((keyword) => {
    if (keyword.raw) return keyword.raw;
    if (keyword.sentinel) return `${keyword.key}=${CLEAR_SENTINEL}`;
    const needsQuote =
      node.verb === "envelope" &&
      CLEARABLE_ENVELOPE_PROPERTIES.includes(keyword.key) &&
      keyword.value === CLEAR_SENTINEL;
    return `${keyword.key}=${formatValue(keyword.value, { forceQuote: needsQuote })}`;
  });
  return [node.date, node.verb, ...positionalTokens, ...keywordTokens].join(
    " ",
  );
}

export function parseDocument(text) {
  const source = typeof text === "string" ? text : "";
  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");
  // A trailing newline produces a final empty entry that is not a real line.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "")
    rawLines.pop();
  const nodes = rawLines.map((line, index) => parseLine(line, index));
  return { nodes, ...collectFileFacts(nodes) };
}

/**
 * File-level declarations: `!options`, `!meta`. Options apply to the whole file
 * regardless of position, so they are collected in a separate pass.
 */
export function collectFileFacts(nodes) {
  const options = {
    version: "",
    currency: "",
    strictKeys: false,
    allow: new Set(),
    unsupportedVersion: "",
  };
  const fileMeta = new Map();
  const issues = [];

  for (const node of nodes) {
    if (node.kind !== "declaration") continue;
    for (const keyword of node.keywords) {
      if (node.name === "!options") {
        switch (keyword.key) {
          case "version": {
            const value = keyword.value;
            if (!VERSION_PATTERN.test(value)) {
              issues.push({
                ...issue(
                  "error",
                  "options-version",
                  `Format versions look like MAJOR.MINOR (for example "${FORMAT_VERSION}"); found "${value}".`,
                ),
                line: node.line,
              });
              break;
            }
            if (options.version && options.version !== value) {
              issues.push({
                ...issue(
                  "error",
                  "options-version",
                  `Conflicting format versions "${options.version}" and "${value}".`,
                ),
                line: node.line,
              });
              break;
            }
            options.version = value;
            if (value !== FORMAT_VERSION) options.unsupportedVersion = value;
            break;
          }
          case "currency": {
            if (options.currency && options.currency !== keyword.value) {
              issues.push({
                ...issue(
                  "error",
                  "options-currency",
                  `Conflicting currencies "${options.currency}" and "${keyword.value}".`,
                ),
                line: node.line,
              });
              break;
            }
            options.currency = keyword.value;
            break;
          }
          case "strict-keys":
            options.strictKeys =
              keyword.value.toLowerCase() === "true" ||
              keyword.value.toLowerCase() === "yes";
            break;
          case "allow":
            options.allow.add(keyword.value);
            break;
          default:
            issues.push({
              ...issue(
                "error",
                "options-unknown",
                `Unknown option "${keyword.key}".`,
              ),
              line: node.line,
            });
        }
      } else if (node.name === "!meta") {
        const previous = fileMeta.get(keyword.key);
        if (previous !== undefined && previous.value !== keyword.value) {
          issues.push({
            ...issue(
              "error",
              "meta-conflict",
              `File metadata "${keyword.key}" is declared twice with different values; conflicting declarations are invalid.`,
            ),
            line: node.line,
          });
        }
        if (previous === undefined) {
          fileMeta.set(keyword.key, { value: keyword.value, line: node.line });
        }
      }
    }
  }

  if (options.unsupportedVersion) {
    issues.push({
      ...issue(
        "unsupported",
        "version-unsupported",
        `This file declares format version ${options.unsupportedVersion}; this tool implements ${FORMAT_VERSION}. Records are read using ${FORMAT_VERSION} rules and every derived figure is marked incomplete.`,
      ),
      line: null,
    });
  }

  return { options, fileMeta, issues };
}

// ---------------------------------------------------------------------------
// Record helpers (immutable: they return new nodes)
// ---------------------------------------------------------------------------

export function positionalEntry(node, name) {
  return (
    node.positionals.find((positional) => positional.name === name) ?? null
  );
}

export function positionalValue(node, name) {
  return positionalEntry(node, name)?.value ?? "";
}

export function keywordEntry(node, key) {
  return node.keywords.find((keyword) => keyword.key === key) ?? null;
}

export function keywordValue(node, key) {
  return keywordEntry(node, key)?.value ?? "";
}

/** True when a definition explicitly clears a property with unquoted `none`. */
export function keywordCleared(node, key) {
  const entry = keywordEntry(node, key);
  return Boolean(entry) && isCleared(entry);
}

export function setPositional(node, name, value) {
  const positionals = node.positionals.map((positional) =>
    positional.name === name
      ? { ...positional, value: String(value), raw: undefined, verbatim: false }
      : positional,
  );
  return { ...node, positionals };
}

export function setKeyword(node, key, value, options = {}) {
  const text = value == null ? "" : String(value);
  const entry = () => ({
    type: "kw",
    key,
    value: text,
    sentinel: Boolean(options.sentinel),
    raw: undefined,
  });
  const exists = node.keywords.some((keyword) => keyword.key === key);
  if (!exists) {
    if (!text) return node;
    return { ...node, keywords: [...node.keywords, entry()] };
  }
  const keywords = node.keywords.flatMap((keyword) => {
    if (keyword.key !== key) return [keyword];
    if (!text) return [];
    return [entry()];
  });
  return { ...node, keywords };
}

export function withDate(node, date) {
  return { ...node, date, raw: undefined };
}

/**
 * Builds a new record node from semantic values.
 *
 * `values` uses argument names (`envelope`, `amount`, `from`, `to`, `text`) and
 * keyword names (`account`, `merchant`, `note`, `budget`). `extras` holds
 * keyword arguments that must be preserved verbatim.
 */
export function createRecord({
  date,
  verb,
  values = {},
  extras = [],
  cleared = [],
}) {
  const schema = VERBS[verb];
  if (!schema) throw new Error(`Unknown verb "${verb}".`);
  const positionals =
    verb === "note"
      ? [
          {
            type: "pos",
            name: "text",
            value: String(values.text ?? "").trim(),
            verbatim: true,
          },
        ]
      : schema.args
          .map((argument) => {
            const value = values[argument.name];
            if (value === undefined || value === null || value === "")
              return null;
            return {
              type: "pos",
              name: argument.name,
              value: String(value),
              raw: undefined,
            };
          })
          .filter(Boolean);

  const clearedKeys = new Set(cleared);
  const keywords = [
    ...schema.keywords
      .filter((key) => !clearedKeys.has(key))
      .filter((key) => keywordValueLike(values, key))
      .map((key) => ({
        type: "kw",
        key,
        value: String(values[key]),
        raw: undefined,
      })),
    ...schema.keywords
      .filter((key) => clearedKeys.has(key))
      .map((key) => ({
        type: "kw",
        key,
        value: CLEAR_SENTINEL,
        sentinel: true,
        raw: undefined,
      })),
    ...extras,
  ];
  const node = {
    kind: "record",
    raw: "",
    line: 0,
    issues: [],
    date,
    verb,
    positionals,
    keywords,
  };
  attachSchema(node, schema);
  return node;
}

function keywordValueLike(values, key) {
  const value = values[key];
  return value !== undefined && value !== null && String(value) !== "";
}

/** Applies the keyword allowance rules for `strict-keys` files. */
export function keywordAllowed(node, options) {
  const schema = VERBS[node.verb];
  if (!schema) return true;
  return (keyword) => {
    if (schema.keywords.includes(keyword.key)) return true;
    if (schema.allowExtras === false) return false;
    if (!options.strictKeys) return true;
    return options.allow.has(`${node.verb}.${keyword.key}`);
  };
}

export function unknownKeywords(node, options) {
  const schema = VERBS[node.verb];
  if (schema?.allowExtras === false) return [];
  const allowed = keywordAllowed(node, options);
  return node.keywords.filter((keyword) => !allowed(keyword));
}

/** Parses this record's amount with the file's currency precision. */
export function recordAmount(node, precision, { signed = false } = {}) {
  const entry = positionalEntry(node, "amount");
  if (!entry) return { ok: false, reason: "Missing amount." };
  return parseAmountToken(entry.value, { precision, allowNegative: signed });
}

/** Parses one amount token at a known precision. */
export function parseAmountToken(text, { precision, allowNegative = false }) {
  const parts = amountParts(text, { allowNegative });
  if (!parts.ok) return parts;
  const minor = minorFromParts(parts, precision);
  if (!minor.ok) {
    return {
      ok: false,
      reason: `"${text}": ${minor.reason}`,
    };
  }
  return { ok: true, minor: minor.minor };
}

/**
 * Reads an envelope definition property, honouring the `none` sentinel.
 *
 * @returns {{present: boolean, cleared: boolean, value: string}}
 */
export function definitionProperty(node, key) {
  const entry = keywordEntry(node, key);
  if (!entry) return { present: false, cleared: false, value: "" };
  if (isCleared(entry)) return { present: true, cleared: true, value: "" };
  return { present: true, cleared: false, value: entry.value };
}

/** Parses a definition's `budget=` value, honouring `none` and quoting. */
export function recordBudget(node, precision) {
  const property = definitionProperty(node, "budget");
  if (!property.present) return null;
  if (property.cleared) return { present: true, cleared: true, minor: null };
  const parsed = parseAmountToken(property.value, { precision });
  if (!parsed.ok) {
    return { present: true, cleared: false, error: parsed.reason };
  }
  return { present: true, cleared: false, minor: parsed.minor };
}
