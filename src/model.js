/**
 * Evaluates a parsed budget.txt document into envelopes, balances, validation
 * issues and report data.
 *
 * The file is the source of truth: nothing here mutates it. Every derived value
 * (available balance, budget target, month totals) is computed from the dated
 * record stream plus the definitions applicable at that date.
 *
 * Two rules matter for honesty:
 *  - Unsupported records are never evaluated, and every figure they could
 *    affect is marked incomplete rather than presented as authoritative.
 *  - Amounts are exact decimal minor units resolved against the file's single
 *    currency. If the currency cannot be resolved, figures are still shown
 *    (using the file's own scale) but flagged as unverified.
 */
import {
  ENVELOPE_ACCUMULATES,
  ENVELOPE_PERIOD,
  POOL_NAME,
  definitionProperty,
  nameIssue,
  isCleared,
  keywordValue,
  parseAmountToken,
  positionalValue,
  recordBudget,
  tokenize,
  unknownKeywords,
} from "./budgetTxt.js";
import {
  amountParts,
  currencyPrecision,
  formatAmount,
  normalizeCurrency,
} from "./money.js";
import {
  addDays,
  compareDates,
  daysInMonth,
  isDate,
  monthEnd,
  monthStart,
  todayISO,
} from "./dates.js";
import { suggestEnvelopes } from "./envelopeNames.js";

const MONEY_VERBS = new Set([
  "allocate",
  "assign",
  "spend",
  "move",
  "unassign",
  "deallocate",
]);

/**
 * Verbs that may only draw on an envelope's available balance. Spending is
 * deliberately absent: a spend may overdraw an envelope.
 */
const ENVELOPE_SUFFICIENT_VERBS = new Set(["move", "unassign"]);

/**
 * @param {ReturnType<import("./budgetTxt.js").parseDocument>} doc
 * @param {{today?: string}} [options]
 */
export function evaluate(doc, options = {}) {
  const today = options.today || todayISO();
  const fileOptions = doc.options ?? {
    version: "",
    currency: "",
    strictKeys: false,
    allow: new Set(),
    unsupportedVersion: "",
  };
  const fileCurrency = normalizeCurrency(fileOptions.currency);
  const declaredPrecision = currencyPrecision(fileCurrency);
  const nodes = doc.nodes ?? [];
  const currencyStatus =
    declaredPrecision === null
      ? fileCurrency === ""
        ? "missing"
        : "unsupported"
      : "ok";

  const issues = (doc.issues ?? []).map((entry) => ({
    ...entry,
    node: null,
  }));
  const envelopes = new Map(); // current name -> envelope
  const envelopesInOrder = [];
  const nameIndex = new Map(); // name -> [{envelope, era}]
  const renames = []; // {from, to, date, line}
  const transactions = [];
  const assertions = [];

  function pushIssue(node, severity, code, message, extra = {}) {
    issues.push({
      severity,
      code,
      message,
      line: node?.line ?? null,
      raw: node?.raw ?? "",
      ...extra,
    });
  }

  for (const node of nodes) {
    for (const nodeIssue of node.issues ?? []) {
      pushIssue(node, nodeIssue.severity, nodeIssue.code, nodeIssue.message);
    }
  }

  // Without a resolvable currency, precision has to come from the file's own
  // scale. That keeps balances exact without pretending to know the currency.
  const precision = declaredPrecision ?? observedPrecision(nodes) ?? 0;

  if (currencyStatus !== "ok") {
    pushIssue(
      null,
      "unsupported",
      currencyStatus === "missing"
        ? "currency-missing"
        : "currency-unsupported",
      currencyStatus === "missing"
        ? "This file does not declare a currency, so amounts cannot be validated. Add !options currency=… (for example USD). Figures below use the file's own decimal scale."
        : `"${fileCurrency}" is not a currency this tool knows, so amounts cannot be validated. Figures below use the file's own decimal scale.`,
    );
  }

  // Records this tool cannot interpret. Their effect is unknowable, so every
  // figure from the earliest of them onward is marked incomplete.
  //
  // A malformed line that still looks like a dated record counts too: a typo in
  // a date or a verb must not let the remaining balances pass as authoritative.
  const unsupportedRecords = [];
  for (const node of nodes) {
    if (node.kind === "unsupported") {
      unsupportedRecords.push({
        line: node.line,
        raw: node.raw ?? "",
        verb: node.verb ?? "",
        date: node.date ?? "",
        reason: "unsupported-verb",
      });
      continue;
    }
    if (node.kind !== "invalid") continue;
    const prefix = /^(\d{4}-\d{2}-\d{2})/.exec((node.raw ?? "").trim());
    if (!prefix) continue;
    unsupportedRecords.push({
      line: node.line,
      raw: node.raw ?? "",
      verb: prefix[1],
      date: isDate(prefix[1]) ? prefix[1] : "",
      reason: "unparsed-record",
    });
  }

  /**
   * An envelope is keyed by its *current* name; `nameIndex` maps every name it
   * has ever had to the dates that name was in use, so lookups are date-aware
   * and a rename keeps one identity (balance, properties, history).
   */
  function indexName(envelope, era) {
    const pairs = nameIndex.get(era.name) ?? [];
    pairs.push({ envelope, era });
    nameIndex.set(era.name, pairs);
  }

  function createEnvelope(name, date, line) {
    const era = { name, from: date, to: null };
    const envelope = {
      name,
      lifetimes: [],
      firstLine: line,
      names: [era],
    };
    envelopes.set(name, envelope);
    envelopesInOrder.push(envelope);
    indexName(envelope, era);
    return envelope;
  }

  /** The envelope a name refers to on a date, following renames. */
  function envelopeAt(name, date) {
    const pairs = nameIndex.get(name);
    if (!pairs) return null;
    const pair = pairs.find(
      (entry) =>
        compareDates(entry.era.from, date) <= 0 &&
        (entry.era.to === null || compareDates(date, entry.era.to) <= 0),
    );
    return pair?.envelope ?? null;
  }

  /** Renames an envelope's active lifetime, re-keying it under the new name. */
  function renameEnvelope(node, newName, oldName) {
    const problem = nameIssue(oldName);
    if (problem?.severity === "error") {
      pushIssue(node, "error", "formerly-name", problem.message);
      return null;
    }
    if (oldName === newName) {
      pushIssue(
        node,
        "error",
        "formerly-self",
        `"${newName}" cannot be renamed to itself.`,
      );
      return null;
    }
    const target = envelopeAt(oldName, node.date);
    if (!target) {
      const pairs = nameIndex.get(oldName);
      const hint = pairs
        ? ` It was renamed to "${pairs[pairs.length - 1].envelope.name}" on ${renames.find((entry) => entry.from === oldName)?.date ?? "an earlier date"}.`
        : describeNameSuggestions(oldName);
      pushIssue(
        node,
        "error",
        "formerly-unknown",
        `Cannot rename "${oldName}" on ${node.date}: no active envelope with that name.${hint}`,
      );
      return null;
    }
    const existing = envelopes.get(newName);
    if (existing) {
      const closedOn = existing.lifetimes.at(-1)?.endDate ?? null;
      pushIssue(
        node,
        "error",
        closedOn ? "formerly-reused" : "formerly-taken",
        closedOn
          ? `Cannot rename "${oldName}" to "${newName}": that name was already used until ${closedOn}. Pick a name that has never been used, so one name never means two envelopes.`
          : `Cannot rename "${oldName}" to "${newName}": "${newName}" is already an active envelope.`,
      );
      return null;
    }
    const prior = nameIndex.get(newName);
    if (prior?.length) {
      const last = prior[prior.length - 1];
      pushIssue(
        node,
        "error",
        "formerly-reused",
        `Cannot rename "${oldName}" to "${newName}": that name was already used${
          last.era.to ? ` until ${last.era.to}` : ""
        }. Pick a name that has never been used, so one name never means two envelopes.`,
      );
      return null;
    }

    // Re-key: same envelope, new name. The old name stays valid through the
    // rename date itself, so same-day records are unambiguous either way.
    const era = target.names[target.names.length - 1];
    era.to = node.date;
    const nextEra = { name: newName, from: node.date, to: null };
    target.names.push(nextEra);
    envelopes.delete(oldName);
    target.name = newName;
    envelopes.set(newName, target);
    indexName(target, nextEra);
    renames.push({
      from: oldName,
      to: newName,
      date: node.date,
      line: node.line,
    });
    return target;
  }

  /** Why a name does not resolve to a lifetime on a date: code + message. */
  function explainName(name, date) {
    const pairs = nameIndex.get(name);
    if (!pairs?.length) {
      return {
        code: "unknown-envelope",
        message: `Envelope "${name}" is not defined.${describeNameSuggestions(name)}`,
      };
    }
    const rename = renames.find(
      (entry) => entry.from === name && compareDates(entry.date, date) < 0,
    );
    if (rename) {
      return {
        code: "renamed-name",
        message: `Envelope "${name}" was renamed to "${rename.to}" on ${rename.date}; use the new name from then on.`,
      };
    }
    const envelope = pairs[pairs.length - 1].envelope;
    const first = envelope.lifetimes[0];
    if (first && compareDates(date, first.startDate) < 0) {
      return {
        code: "inactive-envelope",
        message: `Envelope "${name}" is first defined on ${first.startDate}.`,
      };
    }
    const closed = envelope.lifetimes[envelope.lifetimes.length - 1];
    if (closed.endDate && compareDates(date, closed.endDate) > 0) {
      return {
        code: "inactive-envelope",
        message: `Envelope "${name}" was closed on ${closed.endDate}.`,
      };
    }
    return {
      code: "inactive-envelope",
      message: `Envelope "${name}" has no active lifetime on ${date}.`,
    };
  }

  function describeNameSuggestions(name) {
    const near = suggestEnvelopes(name, [...envelopes.keys()], 3);
    return near.length ? ` Did you mean ${near.join(", ")}?` : "";
  }

  function openLifetime(envelope, date, line) {
    const lifetime = {
      id: `${envelope.name}#${envelope.lifetimes.length + 1}`,
      name: envelope.name,
      envelope,
      index: envelope.lifetimes.length + 1,
      startDate: date,
      endDate: null,
      definitions: [],
      events: [],
      closeLine: null,
      firstLine: line,
    };
    envelope.lifetimes.push(lifetime);
    lifetimeById.set(lifetime.id, lifetime);
    if (envelope.firstLine === null) envelope.firstLine = line;
    return lifetime;
  }

  const lifetimeById = new Map();
  const poolLedger = []; // {date, delta}; only records up to the current date

  /** The unallocated pool as of the end of `date`. */
  function poolAt(date) {
    let total = 0;
    for (const entry of poolLedger) {
      if (compareDates(entry.date, date) <= 0) total += entry.delta;
    }
    return total;
  }

  /**
   * The budget identity: pool + envelope balances = allocate - deallocate -
   * spend. It holds for any date, and is the arithmetic check for a file.
   */
  function budgetIdentity(date) {
    let envelopeTotal = 0;
    for (const envelope of envelopes.values()) {
      for (const lifetime of envelope.lifetimes) {
        envelopeTotal += balanceAt(lifetime, date);
      }
    }
    let allocated = 0;
    let deallocated = 0;
    let spent = 0;
    for (const transaction of transactions) {
      if (compareDates(transaction.date, date) > 0) continue;
      if (transaction.verb === "allocate") allocated += transaction.amount;
      else if (transaction.verb === "deallocate")
        deallocated += transaction.amount;
      else if (transaction.verb === "spend") spent += transaction.amount;
    }
    const expected = allocated - deallocated - spent;
    const pool = poolAt(date);
    return {
      pool,
      envelopes: envelopeTotal,
      allocated,
      deallocated,
      spent,
      expected,
      holds: pool + envelopeTotal === expected,
    };
  }

  function lifetimeAt(name, date) {
    const envelope = envelopeAt(name, date);
    if (!envelope) return null;
    return (
      envelope.lifetimes.find(
        (lifetime) =>
          compareDates(lifetime.startDate, date) <= 0 &&
          (lifetime.endDate === null ||
            compareDates(date, lifetime.endDate) <= 0),
      ) ?? null
    );
  }

  // Sorted view of dated records. Same-date records keep file order, which the
  // model must never use to infer an ordering between them.
  const dated = [];
  for (const node of nodes) {
    if (
      node.kind === "record" &&
      node.issues.every((entry) => entry.severity !== "error")
    ) {
      dated.push(node);
    }
  }
  const byDate = [...dated].sort(
    (a, b) => compareDates(a.date, b.date) || a.line - b.line,
  );

  // Pass 1: lifetimes, definitions and closes.
  const definitionNodes = byDate.filter(
    (node) => node.verb === "envelope" || node.verb === "close",
  );
  for (const node of definitionNodes) {
    const name = positionalValue(node, "envelope");
    if (!name) continue;

    if (node.verb === "close") {
      const lifetime = lifetimeAt(name, node.date);
      if (!lifetime) {
        pushIssue(
          node,
          "error",
          "close-unknown",
          `Cannot close "${name}" on ${node.date}: ${explainName(name, node.date).message}`,
        );
        continue;
      }
      if (lifetime.endDate !== null) {
        if (lifetime.endDate === node.date) continue; // duplicate close
        pushIssue(
          node,
          "error",
          "close-closed",
          `"${name}" is already closed (${lifetime.endDate}).`,
        );
        continue;
      }
      lifetime.endDate = node.date;
      lifetime.closeLine = node.line;
      // The name stops being usable after the close date, so a later definition
      // of the same name is unambiguously a new envelope.
      const era = lifetime.envelope?.names.at(-1);
      if (era && era.to === null) era.to = node.date;
      continue;
    }

    {
      // `formerly=OLD` renames that envelope's active lifetime instead of
      // starting a new one; everything else is an ordinary definition.
      const formerly = definitionProperty(node, "formerly");
      let envelope;
      if (formerly.present && !formerly.cleared) {
        envelope = renameEnvelope(node, name, formerly.value);
        if (!envelope) continue;
      } else {
        if (formerly.cleared) {
          pushIssue(
            node,
            "error",
            "formerly-value",
            "formerly takes the previous name of the envelope; there is nothing to clear.",
          );
        }
        envelope =
          envelopes.get(name) ?? createEnvelope(name, node.date, node.line);
      }

      const open = envelope.lifetimes[envelope.lifetimes.length - 1];
      let lifetime;
      if (!open) {
        lifetime = openLifetime(envelope, node.date, node.line);
      } else if (open.endDate === null) {
        lifetime = open;
      } else if (compareDates(open.endDate, node.date) === 0) {
        pushIssue(
          node,
          "error",
          "lifetime-boundary",
          `"${name}" is closed and redefined on ${node.date}; a close is effective at the end of its date, so a new lifetime must start on a later date.`,
        );
        lifetime = open;
      } else {
        lifetime = openLifetime(envelope, node.date, node.line);
      }

      const properties = {};
      const budget = recordBudget(node, precision);
      if (budget) {
        if (budget.error) {
          pushIssue(node, "error", "budget", budget.error);
        } else if (budget.cleared) {
          properties.budget = null;
        } else {
          properties.budget = budget.minor;
        }
      }
      const note = definitionProperty(node, "note");
      if (note.present) properties.note = note.cleared ? null : note.value;

      const accumulates = definitionProperty(node, ENVELOPE_ACCUMULATES);
      if (accumulates.present) {
        if (accumulates.cleared) {
          pushIssue(
            node,
            "error",
            "accumulates-value",
            `${ENVELOPE_ACCUMULATES} takes true or false; write ${ENVELOPE_ACCUMULATES}=false to turn it off.`,
          );
        } else {
          const value = parseBoolean(accumulates.value);
          if (value === null) {
            pushIssue(
              node,
              "error",
              "accumulates-value",
              `${ENVELOPE_ACCUMULATES} takes true or false; found "${accumulates.value}".`,
            );
          } else {
            properties.accumulates = value;
          }
        }
      }

      // `period` belongs to the period extension. It is recognised, preserved,
      // and reported, but not applied — and it never makes figures incomplete,
      // because money is read exactly either way. Only the comparison shown
      // would be the wrong one.
      const period = definitionProperty(node, ENVELOPE_PERIOD);
      if (period.present && !period.cleared) {
        properties.period = period.value;
        pushIssue(
          node,
          "warning",
          "period-not-applied",
          `period="${period.value}" is reserved for the period extension and is kept as written; this app compares spending against the monthly window instead.`,
        );
      }

      const sameDate = lifetime.definitions.filter(
        (entry) => entry.date === node.date,
      );
      for (const [key, value] of Object.entries(properties)) {
        const conflicting = sameDate.find(
          (entry) =>
            entry.props[key] !== undefined && entry.props[key] !== value,
        );
        if (conflicting) {
          pushIssue(
            node,
            "error",
            "redefinition-conflict",
            `"${name}" has conflicting ${key} values on ${node.date}.`,
          );
        }
      }
      lifetime.definitions.push({
        date: node.date,
        line: node.line,
        props: properties,
        node,
      });
      continue;
    }
  }

  // Pass 2: money events grouped by date so same-day order never matters.
  const moneyNodes = byDate.filter((node) => MONEY_VERBS.has(node.verb));
  const assertionNodes = byDate.filter((node) => node.verb === "balance");
  const dates = [...new Set(byDate.map((node) => node.date))].sort(
    compareDates,
  );

  function transactionFor(node) {
    const currencyKeyword = normalizeCurrency(keywordValue(node, "currency"));
    const verb = node.verb;
    const base = {
      id: `line-${node.line}`,
      line: node.line,
      node,
      date: node.date,
      month: node.date.slice(0, 7),
      verb,
      currency: fileCurrency,
      precision,
      amount: null,
      amountText: "",
      envelope: "",
      from: "",
      to: "",
      account: keywordValue(node, "account"),
      merchant: keywordValue(node, "merchant"),
      note: keywordValue(node, "note"),
      // Signed effect on each envelope, and on the unallocated pool. The pool
      // is positive for money entering it (allocate, unassign) and negative for
      // money leaving it (assign, deallocate).
      deltas: [],
      poolDelta: 0,
    };

    function reject(severity, code, message) {
      pushIssue(node, severity, code, message);
      return { transaction: base, ok: false };
    }

    if (currencyKeyword && currencyKeyword !== fileCurrency) {
      return reject(
        "error",
        "event-currency",
        andCurrencyMismatch(fileCurrency, currencyKeyword),
      );
    }

    if (verb === "move") {
      base.from = positionalValue(node, "from");
      base.to = positionalValue(node, "to");
    } else if (verb === "assign" || verb === "spend" || verb === "unassign") {
      base.envelope = positionalValue(node, "envelope");
    }

    const parsed = parseAmountToken(positionalValue(node, "amount"), {
      precision,
    });
    if (!parsed.ok) return reject("error", "amount", parsed.reason);
    base.amount = parsed.minor;
    base.amountText = String(positionalValue(node, "amount"));

    if (verb === "move" && base.from === base.to) {
      return reject(
        "error",
        "move-same",
        "Cannot move money to the same envelope.",
      );
    }

    // Resolve the envelopes this record touches; `allocate` and `deallocate`
    // touch none, because they act on the budget boundary.
    const references = [];
    if (verb === "move") {
      references.push(
        { name: base.from, field: "from" },
        { name: base.to, field: "to" },
      );
    } else if (base.envelope) {
      references.push({ name: base.envelope, field: "envelope" });
    }
    for (const reference of references) {
      const lifetime = lifetimeAt(reference.name, node.date);
      if (!lifetime) {
        const explanation = explainName(reference.name, node.date);
        return reject("error", explanation.code, explanation.message);
      }
      reference.lifetime = lifetime;
    }

    const amount = base.amount;
    if (verb === "allocate") {
      base.poolDelta = amount;
    } else if (verb === "deallocate") {
      base.poolDelta = -amount;
    } else if (verb === "assign") {
      base.poolDelta = -amount;
      base.deltas.push({
        lifetimeId: references[0].lifetime.id,
        minor: amount,
      });
    } else if (verb === "unassign") {
      base.poolDelta = amount;
      base.deltas.push({
        lifetimeId: references[0].lifetime.id,
        minor: -amount,
      });
    } else if (verb === "spend") {
      base.deltas.push({
        lifetimeId: references[0].lifetime.id,
        minor: -amount,
      });
    } else if (verb === "move") {
      base.deltas.push(
        { lifetimeId: references[0].lifetime.id, minor: -amount },
        { lifetimeId: references[1].lifetime.id, minor: amount },
      );
    }
    return { transaction: base, ok: true };
  }

  /**
   * The name of the balance a rejected record was drawn on, for diagnostics.
   */
  function lifetimeName(lifetimeId) {
    for (const envelope of envelopes.values()) {
      const lifetime = envelope.lifetimes.find(
        (entry) => entry.id === lifetimeId,
      );
      if (lifetime) return envelope.name;
    }
    return lifetimeId;
  }

  /**
   * Enforces the sufficiency rules for a date, with that date's inflows applied
   * before its outflows are checked, so line order never changes validity.
   * Records that fail are reported and not applied.
   */
  function applyDate(date, dayNodes) {
    const built = dayNodes.map((node) => ({ node, ...transactionFor(node) }));
    const candidates = built.filter((entry) => entry.ok);

    // Inflows the day puts into each envelope (assignments, incoming moves).
    const envelopeInflow = new Map();
    for (const entry of candidates) {
      for (const delta of entry.transaction.deltas) {
        if (delta.minor > 0) {
          envelopeInflow.set(
            delta.lifetimeId,
            (envelopeInflow.get(delta.lifetimeId) ?? 0) + delta.minor,
          );
        }
      }
    }
    // Available per envelope: what it held before the day plus the day's inflows.
    const envelopeAvailable = new Map();
    for (const [lifetimeId, inflow] of envelopeInflow) {
      envelopeAvailable.set(
        lifetimeId,
        balanceAt(lifetimeById.get(lifetimeId), date) + inflow,
      );
    }
    // Available pool: what it held before the day plus the day's inflows.
    let poolAvailable =
      poolAt(date) +
      candidates.reduce(
        (sum, entry) => sum + Math.max(0, entry.transaction.poolDelta),
        0,
      );

    const surviving = [];
    for (const entry of candidates) {
      const transaction = entry.transaction;
      if (transaction.poolDelta < 0) {
        const needed = -transaction.poolDelta;
        if (poolAvailable < needed) {
          pushIssue(
            entry.node,
            "error",
            "pool-insufficient",
            `${transaction.verb === "assign" ? "Assigning" : "Deallocating"} ${formatAmount(transaction.amount, precision)} on ${date}: only ${formatAmount(poolAvailable, precision)} is ${POOL_NAME}.`,
          );
          continue; // rejected: not applied to any balance
        }
        poolAvailable -= needed;
      }

      let blocked = null;
      if (ENVELOPE_SUFFICIENT_VERBS.has(transaction.verb)) {
        for (const delta of transaction.deltas) {
          if (delta.minor >= 0) continue;
          const needed = -delta.minor;
          // A lifetime with no inflow that day still holds what it held before.
          const available =
            envelopeAvailable.get(delta.lifetimeId) ??
            balanceAt(lifetimeById.get(delta.lifetimeId), date);
          if (available < needed) {
            blocked = { lifetimeId: delta.lifetimeId, available };
            break;
          }
          envelopeAvailable.set(delta.lifetimeId, available - needed);
        }
      }
      if (blocked) {
        pushIssue(
          entry.node,
          "error",
          "envelope-insufficient",
          `${transaction.verb === "move" ? "Moving" : "Unassigning"} ${formatAmount(transaction.amount, precision)} on ${date}: only ${formatAmount(blocked.available, precision)} is available in "${lifetimeName(blocked.lifetimeId)}".`,
        );
        continue; // rejected: not applied to any balance
      }
      surviving.push(entry);
    }

    for (const entry of surviving) {
      const transaction = entry.transaction;
      if (transaction.poolDelta !== 0) {
        poolLedger.push({ date, delta: transaction.poolDelta });
      }
      const touched = new Set();
      for (const delta of transaction.deltas) {
        if (touched.has(delta.lifetimeId)) continue;
        touched.add(delta.lifetimeId);
        lifetimeById.get(delta.lifetimeId).events.push(transaction);
      }
      transactions.push(transaction);
    }
  }

  for (const date of dates) {
    applyDate(
      date,
      moneyNodes.filter((node) => node.date === date),
    );

    for (const node of assertionNodes.filter((item) => item.date === date)) {
      const subject = positionalValue(node, "envelope");
      const isPool = subject === POOL_NAME;
      const label = isPool ? `the ${POOL_NAME} pool` : `"${subject}"`;
      const expected = parseAmountToken(positionalValue(node, "amount"), {
        precision,
        allowNegative: true,
      });
      const lifetime = isPool ? null : lifetimeAt(subject, date);
      if (!isPool && !lifetime) {
        const explanation = explainName(subject, date);
        pushIssue(
          node,
          "error",
          explanation.code,
          `Cannot assert the balance of "${subject}" on ${date}: ${explanation.message}`,
        );
        continue;
      }
      if (!expected.ok) {
        pushIssue(node, "error", "amount", expected.reason);
        continue;
      }
      const actual = isPool ? poolAt(date) : balanceAt(lifetime, date);
      const assertion = {
        line: node.line,
        node,
        date,
        envelope: subject,
        pool: isPool,
        expected: expected.minor,
        actual,
        precision,
        // A figure that depends on records this tool cannot interpret is not
        // reported as passing or failing.
        verifiable: !isIncompleteAt(date),
      };
      assertion.ok = assertion.verifiable && actual === expected.minor;
      assertions.push(assertion);
      if (!assertion.verifiable) {
        pushIssue(
          node,
          "warning",
          "assertion-unverifiable",
          `The assertion for ${label} on ${date} cannot be checked because of unsupported records.`,
        );
      } else if (!assertion.ok) {
        pushIssue(
          node,
          "warning",
          "assertion",
          `Assertion failed for ${label} on ${date}: expected ${formatAmount(expected.minor, precision)}, derived ${formatAmount(actual, precision)}.`,
        );
      }
    }
  }

  // Unknown keywords are preserved; strict-keys files report undeclared ones.
  for (const node of byDate) {
    if (fileOptions.strictKeys) {
      for (const keyword of unknownKeywords(node, fileOptions)) {
        pushIssue(
          node,
          "error",
          "strict-key",
          `Keyword "${keyword.key}" is not allowed on ${node.verb} (strict-keys=true).`,
        );
      }
    }
  }

  // Closed lifetimes must end at zero, which is only knowable when the records
  // that could have touched them are all understood.
  for (const envelope of envelopes.values()) {
    for (const lifetime of envelope.lifetimes) {
      if (!lifetime.endDate) continue;
      if (isIncompleteAt(lifetime.endDate)) {
        pushIssue(
          { line: lifetime.closeLine, raw: "" },
          "warning",
          "close-unverifiable",
          `Cannot verify that "${envelope.name}" ends at zero on ${lifetime.endDate} because of unsupported records.`,
          { envelope: envelope.name },
        );
        continue;
      }
      const remaining = balanceAt(lifetime, lifetime.endDate);
      if (remaining !== 0) {
        pushIssue(
          { line: lifetime.closeLine, raw: "" },
          "error",
          "close-balance",
          `"${envelope.name}" has ${formatAmount(remaining, precision)} left on ${lifetime.endDate}; move or deallocate it before closing.`,
          { envelope: envelope.name },
        );
      }
    }
  }

  // Standalone prose records, for the activity stream. They never move money.
  const notes = byDate
    .filter((node) => node.verb === "note")
    .map((node) => ({
      kind: "note",
      line: node.line,
      date: node.date,
      month: node.date.slice(0, 7),
      text: positionalValue(node, "text"),
    }));

  const eventsByLifetime = new Map();
  for (const transaction of transactions) {
    for (const delta of transaction.deltas) {
      if (!eventsByLifetime.has(delta.lifetimeId)) {
        eventsByLifetime.set(delta.lifetimeId, []);
      }
      eventsByLifetime.get(delta.lifetimeId).push(transaction);
    }
  }

  // Envelopes named inside unsupported records: a hint for the reader, never a
  // claim that other envelopes were unaffected.
  const possiblyAffected = candidateEnvelopeNames(
    unsupportedRecords,
    new Set(envelopes.keys()),
  );

  const views = envelopesInOrder.map((envelope) => {
    const name = envelope.name;
    const lifetime = envelope.lifetimes[envelope.lifetimes.length - 1];
    const active = lifetime.endDate === null;
    const asOf = active
      ? compareDates(today, lifetime.startDate) < 0
        ? lifetime.startDate
        : today
      : lifetime.endDate;
    const props = propsAt(lifetime, asOf);
    const available = balanceAt(lifetime, asOf);
    const lifetimeEvents = (eventsByLifetime.get(lifetime.id) ?? []).filter(
      (event) => compareDates(event.date, asOf) <= 0,
    );
    const lastEvent = lifetimeEvents[lifetimeEvents.length - 1];
    return {
      name,
      active,
      lifetime,
      // Name history: the current name plus every name it was known by before.
      formerNames: envelope.names.slice(0, -1).map((era) => era.name),
      renamedFrom:
        envelope.names.length > 1 ? envelope.names.at(-2).name : null,
      names: envelope.names.map((era) => ({
        name: era.name,
        from: era.from,
        to: era.to,
      })),
      lifetimeCount: envelope.lifetimes.length,
      startDate: lifetime.startDate,
      endDate: lifetime.endDate,
      asOf,
      budget: props.budget ?? null,
      note: props.note ?? "",
      accumulates: props.accumulates === true,
      period: props.period ?? null,
      periodApplied: props.period === undefined,
      available,
      lastActivityDate: lastEvent?.date ?? null,
      incomplete: isIncompleteAt(asOf),
      possiblyAffected: possiblyAffected.has(name),
      eventCount: lifetimeEvents.length,
    };
  });

  const activeViews = views.filter((view) => view.active);
  const totals = {
    available: sumBy(activeViews, (view) => view.available),
    budget: sumBy(
      activeViews.filter((view) => view.budget !== null),
      (view) => view.budget,
    ),
    budgetedCount: activeViews.filter((view) => view.budget !== null).length,
    activeCount: activeViews.length,
    closedCount: views.length - activeViews.length,
    negativeCount: activeViews.filter((view) => view.available < 0).length,
    incomplete: activeViews.some((view) => view.incomplete),
  };

  const model = {
    today,
    options: fileOptions,
    fileCurrency,
    currencyStatus,
    // `precision` is what the amounts were parsed at; it is only *verified*
    // against a currency table when the currency resolved.
    precision,
    verifiedPrecision: declaredPrecision !== null,
    fileMeta: doc.fileMeta ?? new Map(),
    nodes,
    issues,
    envelopes: views,
    envelopeByName: new Map(views.map((view) => [view.name, view])),
    envelopeModels: envelopes,
    transactions,
    notes,
    assertions,
    totals,
    errors: issues.filter((entry) => entry.severity === "error"),
    warnings: issues.filter((entry) => entry.severity === "warning"),
    unsupported: issues.filter((entry) => entry.severity === "unsupported"),
    incompleteFrom: incompleteFromDate(),
    unsupportedRecords,
    pool: poolAt(today),
    poolAt: (date) => poolAt(date),
    identity: budgetIdentity(today),
    renames: [...renames],
    usedNames: new Set(nameIndex.keys()),
    possiblyAffectedEnvelopes: possiblyAffected,
  };

  model.currencyReady = currencyStatus === "ok";
  model.month = monthReport(model, today.slice(0, 7));
  return model;

  // ---------------------------------------------------------------------
  // Helpers that close over the file being evaluated
  // ---------------------------------------------------------------------

  /**
   * Earliest date from which results may be wrong:
   *   null  — nothing is unsupported, every figure is complete
   *   ""    — the whole file is suspect (unknown version, no currency, an
   *           unsupported record with no usable date)
   *   date  — figures observed on or after that date are incomplete
   */
  function incompleteFromDate() {
    if (fileOptions.unsupportedVersion || currencyStatus !== "ok") return "";
    let earliest = null;
    for (const record of unsupportedRecords) {
      if (!record.date) return "";
      if (earliest === null || compareDates(record.date, earliest) < 0) {
        earliest = record.date;
      }
    }
    return earliest;
  }

  /**
   * True when a figure observed at the end of `date` could be wrong. Balances
   * are cumulative, so anything dated on or after the first unsupported record
   * is incomplete; anything strictly before it is unaffected.
   */
  function isIncompleteAt(date) {
    const from = incompleteFromDate();
    if (from === null) return false;
    if (from === "") return true;
    return compareDates(date, from) >= 0;
  }
}

/** Reads a boolean keyword value: true/false (and yes/no). */
function parseBoolean(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (text === "true" || text === "yes") return true;
  if (text === "false" || text === "no") return false;
  return null;
}

/**
 * Envelope names appearing as whole tokens in unsupported records. Used only to
 * point at the envelopes a reader should double-check.
 */
function candidateEnvelopeNames(unsupportedRecords, envelopeNames) {
  const names = new Set();
  for (const record of unsupportedRecords) {
    const { tokens } = tokenize(record.raw);
    for (const token of tokens) {
      if (envelopeNames.has(token.value)) names.add(token.value);
    }
  }
  return names;
}

/** Largest number of decimal places used by amount tokens in the file. */
function observedPrecision(nodes) {
  let max = 0;
  const consider = (text) => {
    const parts = amountParts(text, { allowNegative: true });
    if (parts.ok) max = Math.max(max, parts.decimals);
  };
  for (const node of nodes) {
    if (node.kind !== "record") continue;
    for (const positional of node.positionals) {
      if (positional.name === "amount") consider(positional.value);
    }
    for (const keyword of node.keywords) {
      if (keyword.key === "budget" && !isCleared(keyword))
        consider(keyword.value);
    }
  }
  return max;
}

function andCurrencyMismatch(fileCurrency, eventCurrency) {
  return fileCurrency
    ? `This file uses ${fileCurrency} (!options currency=), so an amount cannot be recorded in ${eventCurrency}. The core format has one currency per file and does not convert.`
    : `This file declares the amount in ${eventCurrency}, but no file currency is declared. Add !options currency=… so amounts can be validated.`;
}

/** Effective envelope properties at a date, within one lifetime. */
export function propsAt(lifetime, date) {
  const props = {};
  const definitions = [...lifetime.definitions].sort(
    (a, b) => compareDates(a.date, b.date) || a.line - b.line,
  );
  for (const definition of definitions) {
    if (compareDates(definition.date, date) > 0) break;
    for (const [key, value] of Object.entries(definition.props)) {
      // A property explicitly cleared with `none` stops being inherited.
      if (value === null) delete props[key];
      else props[key] = value;
    }
  }
  return props;
}

/** Derived available balance of a lifetime at the end of `date`. */
export function balanceAt(lifetime, date) {
  let total = 0;
  for (const event of lifetime.events ?? []) {
    if (compareDates(event.date, date) > 0) continue;
    for (const delta of event.deltas) {
      if (delta.lifetimeId === lifetime.id) total += delta.minor;
    }
  }
  return total;
}

function sumBy(items, pick) {
  return items.reduce((total, item) => total + pick(item), 0);
}

/**
 * Per-envelope totals for a calendar month plus month-level totals.
 *
 * Balances are "available at the end of the month" (or at today, when the month
 * is still in progress), while the flow figures only count that month's events.
 * Closed lifetimes that were active during the month are included: the report is
 * historical, so a closed envelope still shows the money that moved through it.
 */
export function monthReport(model, month) {
  if (!month) return null;
  const start = monthStart(month);
  const end = monthEnd(month);
  const cutoff = compareDates(end, model.today) > 0 ? model.today : end;
  const [year, monthIndex] = month.split("-").map(Number);
  const incomplete = isReportIncomplete(model, cutoff);

  const rows = [];
  for (const envelope of model.envelopeModels.values()) {
    const intersecting = envelope.lifetimes.filter((lifetime) => {
      const beginsBeforeEnd = compareDates(lifetime.startDate, end) <= 0;
      const endsAfterStart =
        !lifetime.endDate || compareDates(lifetime.endDate, start) >= 0;
      return beginsBeforeEnd && endsAfterStart;
    });
    if (intersecting.length === 0) continue;

    const view = model.envelopeByName.get(envelope.name);
    const row = {
      name: envelope.name,
      active: Boolean(view?.active),
      lifetime: intersecting[intersecting.length - 1],
      budget: null,
      available: 0,
      carriedIn: 0,
      // Flow through the window: money assigned in, unassigned out, spent, and
      // moved between envelopes.
      assigned: 0,
      unassigned: 0,
      spent: 0,
      movedIn: 0,
      movedOut: 0,
      count: 0,
      lastSpendDate: null,
      newLifetime: intersecting.length > 1,
      incomplete,
      accumulates: view?.accumulates ?? false,
      period: view?.period ?? null,
      periodApplied: view?.periodApplied ?? true,
    };

    const budgetLifetime =
      intersecting.find(
        (lifetime) =>
          compareDates(lifetime.startDate, cutoff) <= 0 &&
          (!lifetime.endDate || compareDates(cutoff, lifetime.endDate) <= 0),
      ) ?? intersecting[intersecting.length - 1];
    row.budget = propsAt(budgetLifetime, cutoff).budget ?? null;

    // What the envelope carried into this window. Together with the window's
    // allocations this is "the money made available to the envelope this window",
    // which is what a spending budget is funded against.
    const beforeStart = addDays(start, -1);
    row.carriedIn = sumBy(
      intersecting.filter(
        (lifetime) => compareDates(lifetime.startDate, start) < 0,
      ),
      (lifetime) => balanceAt(lifetime, beforeStart),
    );

    for (const lifetime of intersecting) {
      const asOf =
        lifetime.endDate && compareDates(lifetime.endDate, cutoff) < 0
          ? lifetime.endDate
          : compareDates(lifetime.startDate, cutoff) > 0
            ? lifetime.startDate
            : cutoff;
      row.available += balanceAt(lifetime, asOf);

      for (const event of lifetime.events) {
        if (event.month !== month) continue;
        if (compareDates(event.date, cutoff) > 0) continue;
        const delta = event.deltas.find(
          (entry) => entry.lifetimeId === lifetime.id,
        );
        if (!delta) continue;
        row.count += 1;
        if (event.verb === "assign") row.assigned += event.amount;
        else if (event.verb === "unassign") row.unassigned += event.amount;
        else if (event.verb === "spend") {
          row.spent += event.amount;
          if (!row.lastSpendDate || event.date > row.lastSpendDate) {
            row.lastSpendDate = event.date;
          }
        } else if (event.verb === "move") {
          if (delta.minor < 0) row.movedOut += -delta.minor;
          else row.movedIn += delta.minor;
        }
      }
    }
    rows.push(row);
  }

  const transactions = model.transactions.filter(
    (event) => event.month === month && compareDates(event.date, cutoff) <= 0,
  );
  // The pool is not an envelope, so its flow is reported separately.
  const pool = { allocated: 0, assigned: 0, unassigned: 0, deallocated: 0 };
  for (const event of model.transactions) {
    if (event.month !== month || compareDates(event.date, cutoff) > 0) continue;
    if (event.verb === "allocate") pool.allocated += event.amount;
    else if (event.verb === "assign") pool.assigned += event.amount;
    else if (event.verb === "unassign") pool.unassigned += event.amount;
    else if (event.verb === "deallocate") pool.deallocated += event.amount;
  }
  pool.balance = model.poolAt(cutoff);
  const byAccount = new Map();
  for (const event of transactions) {
    if (event.verb !== "spend") continue;
    const key = event.account || "No account";
    const entry = byAccount.get(key) ?? { account: key, spent: 0, count: 0 };
    entry.spent += event.amount;
    entry.count += 1;
    byAccount.set(key, entry);
  }

  return {
    month,
    start,
    end,
    cutoff,
    totalDays: daysInMonth(year, monthIndex),
    dayOfMonth: Number(cutoff.slice(8, 10)),
    incomplete,
    rows,
    pool,
    byAccount: [...byAccount.values()].sort((a, b) => b.spent - a.spent),
    totals: {
      assigned: sumBy(rows, (row) => row.assigned),
      unassigned: sumBy(rows, (row) => row.unassigned),
      spent: sumBy(rows, (row) => row.spent),
      available: sumBy(
        rows.filter((row) => row.active),
        (row) => row.available,
      ),
      budget: sumBy(
        rows.filter((row) => row.active && row.budget !== null),
        (row) => row.budget,
      ),
      // Targets are not all the same kind: a fund's cumulative target is not a
      // spending allowance for the window, so the two are never summed together.
      spendingTargets: sumBy(
        rows.filter(
          (row) => row.active && row.budget !== null && !row.accumulates,
        ),
        (row) => row.budget,
      ),
      fundTarget: sumBy(
        rows.filter(
          (row) => row.active && row.budget !== null && row.accumulates,
        ),
        (row) => row.budget,
      ),
      fundBalance: sumBy(
        rows.filter((row) => row.active && row.accumulates),
        (row) => row.available,
      ),
      fundCount: rows.filter((row) => row.active && row.accumulates).length,
      unappliedPeriods: rows.filter((row) => row.active && !row.periodApplied)
        .length,
      count: sumBy(rows, (row) => row.count),
      totalSpent: sumBy(
        transactions.filter((event) => event.verb === "spend"),
        (event) => event.amount,
      ),
      incomplete,
    },
  };
}

/** True when a report whose latest observed date is `cutoff` may be wrong. */
export function isReportIncomplete(model, cutoff) {
  const from = model.incompleteFrom;
  if (from === null || from === undefined) return false;
  if (from === "") return true;
  return compareDates(cutoff, from) >= 0;
}

/**
 * Available balance per day of a month for one envelope, for trend display.
 * Days before the envelope existed are `null`.
 */
export function dailyBalances(model, envelopeName, month) {
  const envelope = model.envelopeModels.get(envelopeName);
  if (!envelope) return [];
  const [year, monthIndex] = month.split("-").map(Number);
  const totalDays = daysInMonth(year, monthIndex);
  const series = [];

  for (let day = 1; day <= totalDays; day += 1) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    let total = 0;
    let defined = false;
    for (const lifetime of envelope.lifetimes) {
      if (compareDates(date, lifetime.startDate) < 0) continue;
      defined = true;
      total += balanceAt(lifetime, date);
    }
    series.push({ date, minor: defined ? total : null });
  }
  return series;
}

/** Spend totals per envelope for a month, largest first. */
export function monthSpendRanking(model, month) {
  return monthReport(model, month)
    .rows.filter((row) => row.spent > 0)
    .sort((a, b) => b.spent - a.spent);
}

/** Distinct accounts mentioned in spend events, most recent first. */
export function accountOptions(model) {
  const seen = new Map();
  for (const event of [...model.transactions].reverse()) {
    if (event.verb !== "spend" || !event.account) continue;
    if (!seen.has(event.account)) {
      seen.set(event.account, { value: event.account, count: 0 });
    }
    seen.get(event.account).count += 1;
  }
  return [...seen.values()];
}

export function merchantOptions(model) {
  const seen = new Map();
  for (const event of [...model.transactions].reverse()) {
    if (event.verb !== "spend" || !event.merchant) continue;
    if (!seen.has(event.merchant)) {
      seen.set(event.merchant, { value: event.merchant, count: 0 });
    }
    seen.get(event.merchant).count += 1;
  }
  return [...seen.values()];
}

/** Envelopes that accept new money events right now. */
export function activeEnvelopeNames(model) {
  return model.envelopes.filter((view) => view.active).map((view) => view.name);
}

/** Average spending per day so far this month for an envelope row. */
export function burnRate(row, model) {
  if (!row?.spent || !model?.month) return 0;
  const days = Math.max(1, model.month.dayOfMonth);
  return Math.round(row.spent / days);
}
