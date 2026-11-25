/**
 * Parsing and serialization for the budget.txt plain-text format.
 *
 * Design rules this module follows:
 *  - Parsing never throws; problems become `issues` on the parsed line.
 *  - Every token keeps its original text (`raw`) so a line that was not edited
 *    can be rewritten byte-for-byte, including unknown keyword arguments and
 *    quoting style. Tools must preserve what they do not understand.
 *  - Semantic checks (does this envelope exist, is it closed, ...) live in
 *    model.js; this layer handles syntax and verb schemas.
 */
import { isDate } from "./dates.js";
import { parseAmount } from "./money.js";

/** Verb schemas: positional arguments in order, plus core keywords. */
export const VERBS = {
  allocate: {
    label: "Allocate",
    help: "Add money to an envelope from outside the budget.",
    args: [
      { name: "amount", kind: "amount" },
      { name: "envelope", kind: "name" },
    ],
    keywords: ["note", "currency"],
  },
  spend: {
    label: "Spend",
    help: "Record spending out of an envelope.",
    args: [
      { name: "amount", kind: "amount" },
      { name: "envelope", kind: "name" },
    ],
    keywords: ["account", "merchant", "note", "currency"],
  },
  move: {
    label: "Move",
    help: "Move available money between two envelopes.",
    args: [
      { name: "amount", kind: "amount" },
      { name: "from", kind: "name" },
      { name: "to", kind: "name" },
    ],
    keywords: ["note", "currency"],
  },
  deallocate: {
    label: "Deallocate",
    help: "Take money out of the budget entirely.",
    args: [
      { name: "amount", kind: "amount" },
      { name: "envelope", kind: "name" },
    ],
    keywords: ["note", "currency"],
  },
  envelope: {
    label: "Envelope",
    help: "Define an envelope and its budget target.",
    args: [{ name: "envelope", kind: "name" }],
    keywords: ["budget", "note", "currency"],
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
    help: "Assert an envelope's available balance at the end of a date.",
    args: [
      { name: "envelope", kind: "name" },
      { name: "amount", kind: "signed-amount" },
    ],
    keywords: ["note"],
  },
  note: {
    label: "Note",
    help: "Record a standalone dated note.",
    args: [{ name: "text", kind: "text" }],
    keywords: [],
    restArgs: true,
  },
  meta: {
    label: "Meta",
    help: "Store dated metadata for tools and extensions.",
    args: [
      { name: "key", kind: "meta-key" },
      { name: "value", kind: "text" },
    ],
    keywords: ["note"],
  },
};

export const CORE_VERB_NAMES = Object.keys(VERBS);
export const DECLARATIONS = ["!options", "!meta"];

const KEY = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const META_KEY = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AMOUNT_SHAPE = /^-?\d*(?:\.\d*)?$/;

function issue(severity, code, message) {
  return { severity, code, message };
}

/**
 * Splits a line into tokens, honoring double quotes and `\"` / `\\` escapes.
 * Returns `{tokens}` or `{tokens, error}` when a quote is unterminated.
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
    tokens.push({ raw: line.slice(start, index), value, quoted });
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

/** Quotes a value only when the grammar requires it. */
export function formatValue(value) {
  if (typeof value !== "string") return "";
  if (value === "") return '""';
  if (
    !/[\s"=\\]/.test(value) &&
    !value.startsWith("!") &&
    !value.startsWith("#")
  ) {
    return value;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Canonical multi-word text for free-form values (quoted). */
export function formatText(text) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed === "" ? '""' : formatValue(trimmed);
}

/**
 * Envelope-name problems. Canonical names are kebab-case; anything that cannot
 * round-trip unquoted is an error, mild deviations are warnings.
 */
export function nameIssue(name) {
  if (!name)
    return { severity: "error", message: "An envelope name is required." };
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
  if (isDate(name) || /^-?\d+(?:\.\d+)?$/.test(name)) {
    return {
      severity: "error",
      message: "Envelope names cannot look like a date or an amount.",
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
          "error",
          "unknown-verb",
          `Unknown verb "${verb}". This line is kept unchanged.`,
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
    // `note` takes the rest of the line as free text, so nothing after it can
    // be a keyword argument.
    const keyword = schema.restArgs ? null : keywordOf(token);
    if (keyword) {
      if (
        node.positionals.length < schema.args.length &&
        schema.args[node.positionals.length].kind === "text" &&
        !schema.restArgs
      ) {
        // A free-form positional such as `meta`'s VALUE may contain "=" but
        // must then be quoted; treat it as a positional anyway.
        node.positionals.push({ type: "pos", ...token });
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
  const fixedArgs = schema.restArgs ? args.slice(0, -1) : args;
  const restArg = schema.restArgs ? args[args.length - 1] : null;

  if (restArg) {
    // Collapse the remaining tokens into one free-form positional so the node
    // keeps a single, canonically quoted value.
    if (node.positionals.length === 0) {
      node.issues.push(
        issue(
          "error",
          "missing-argument",
          `${schema.label} needs ${restArg.name}.`,
        ),
      );
      return;
    }
    const merged = {
      type: "pos",
      name: restArg.name,
      value: node.positionals.map((item) => item.value).join(" "),
      spread: true,
    };
    node.positionals = [merged];
    return;
  }
  const positionals = node.positionals;

  if (positionals.length < fixedArgs.length) {
    node.issues.push(
      issue(
        "error",
        "missing-argument",
        `${schema.label} needs ${fixedArgs.length} argument${fixedArgs.length === 1 ? "" : "s"}; found ${positionals.length}.`,
      ),
    );
  } else if (!restArg && positionals.length > args.length) {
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
      const shape =
        AMOUNT_SHAPE.test(positional.value) && /\d/.test(positional.value);
      if (!shape) {
        node.issues.push(
          issue(
            "error",
            "amount",
            `"${positional.value}" is not a plain decimal amount.`,
          ),
        );
        return;
      }
      const parsed = parseAmount(positional.value, {
        precision: Math.max(0, positional.value.split(".")[1]?.length ?? 0),
        allowNegative: spec.kind === "signed-amount",
      });
      if (!parsed.ok) {
        node.issues.push(issue("error", "amount", parsed.reason));
      }
    }
    if (spec.kind === "name") {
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
  const positionalTokens = [];
  for (const positional of node.positionals) {
    if (positional.spread) continue;
    positionalTokens.push(positional.raw || formatValue(positional.value));
  }
  const lastArg = node.positionals[node.positionals.length - 1];
  if (lastArg?.spread) {
    // Rest-of-line text keeps its original wording but is re-quoted canonically.
    positionalTokens.push(formatValue(lastArg.value));
  }
  const keywordTokens = node.keywords.map(
    (keyword) => keyword.raw || `${keyword.key}=${formatValue(keyword.value)}`,
  );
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
    precision: null,
    strictKeys: false,
    allow: new Set(),
  };
  const fileMeta = new Map();
  const issues = [];

  for (const node of nodes) {
    if (node.kind !== "declaration") continue;
    for (const keyword of node.keywords) {
      if (node.name === "!options") {
        switch (keyword.key) {
          case "version":
            if (options.version && options.version !== keyword.value) {
              issues.push(
                issue(
                  "error",
                  "options-version",
                  `Conflicting format versions "${options.version}" and "${keyword.value}".`,
                ),
              );
            }
            options.version = keyword.value;
            break;
          case "currency":
            if (options.currency && options.currency !== keyword.value) {
              issues.push(
                issue(
                  "error",
                  "options-currency",
                  `Conflicting currencies "${options.currency}" and "${keyword.value}".`,
                ),
              );
            }
            options.currency = keyword.value;
            break;
          case "strict-keys":
            options.strictKeys =
              keyword.value.toLowerCase() === "true" ||
              keyword.value.toLowerCase() === "yes";
            break;
          case "allow":
            options.allow.add(keyword.value);
            break;
          default:
            issues.push(
              issue(
                "error",
                "options-unknown",
                `Unknown option "${keyword.key}".`,
              ),
            );
        }
      } else if (node.name === "!meta") {
        const previous = fileMeta.get(keyword.key);
        if (previous !== undefined && previous.value !== keyword.value) {
          issues.push(
            issue(
              "warning",
              "meta-conflict",
              `File metadata "${keyword.key}" is declared twice with different values.`,
            ),
          );
        }
        fileMeta.set(keyword.key, {
          value: keyword.value,
          line: node.line,
        });
      }
    }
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

export function setPositional(node, name, value) {
  const positionals = node.positionals.map((positional) =>
    positional.name === name
      ? { ...positional, value: String(value), raw: undefined }
      : positional,
  );
  return { ...node, positionals };
}

export function setKeyword(node, key, value) {
  const text = value == null ? "" : String(value);
  const exists = node.keywords.some((keyword) => keyword.key === key);
  if (!exists) {
    if (!text) return node;
    return {
      ...node,
      keywords: [
        ...node.keywords,
        { type: "kw", key, value: text, raw: undefined },
      ],
    };
  }
  const keywords = node.keywords.flatMap((keyword) => {
    if (keyword.key !== key) return [keyword];
    if (!text) return [];
    return [{ ...keyword, value: text, raw: undefined }];
  });
  return { ...node, keywords };
}

export function withDate(node, date) {
  return { ...node, date, raw: undefined };
}

/**
 * Builds a new record node from semantic values.
 *
 * `values` uses argument names (`amount`, `envelope`, `from`, `to`) and keyword
 * names (`account`, `merchant`, `note`, `budget`). `extras` holds keyword
 * arguments that must be preserved verbatim (unknown to this app).
 */
export function createRecord({ date, verb, values = {}, extras = [] }) {
  const schema = VERBS[verb];
  if (!schema) throw new Error(`Unknown verb "${verb}".`);
  const positionals = schema.args
    .map((argument) => {
      const value = values[argument.name];
      if (value === undefined || value === null || value === "") return null;
      return {
        type: "pos",
        name: argument.name,
        value: String(value),
        raw: undefined,
      };
    })
    .filter(Boolean);
  const keywords = [
    ...schema.keywords
      .filter((key) => keywordValueLike(values, key))
      .map((key) => ({
        type: "kw",
        key,
        value: String(values[key]),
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
    if (!options.strictKeys) return true;
    return options.allow.has(`${node.verb}.${keyword.key}`);
  };
}

export function unknownKeywords(node, options) {
  const allowed = keywordAllowed(node, options);
  return node.keywords.filter((keyword) => !allowed(keyword));
}

/** Parses this record's amount into integer minor units. */
export function recordAmount(node, precision, { signed = false } = {}) {
  const entry = positionalEntry(node, "amount");
  if (!entry) return { ok: false, reason: "Missing amount." };
  return parseAmount(entry.value, { precision, allowNegative: signed });
}

export function recordBudget(node, precision) {
  const entry = keywordEntry(node, "budget");
  if (!entry) return null;
  return parseAmount(entry.value, { precision, allowNegative: false });
}
