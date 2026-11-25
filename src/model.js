/**
 * Evaluates a parsed budget.txt document into envelopes, balances, validation
 * issues and report data.
 *
 * The file is the source of truth: nothing here mutates it. Every derived value
 * (available balance, budget target, month totals) is computed from the dated
 * record stream plus the definitions applicable at that date.
 */
import {
  keywordValue,
  positionalValue,
  recordAmount,
  recordBudget,
  unknownKeywords,
} from "./budgetTxt.js";
import {
  compareDates,
  daysInMonth,
  monthEnd,
  monthStart,
  todayISO,
} from "./dates.js";
import {
  currencyPrecision,
  DEFAULT_PRECISION,
  formatAmount,
  normalizeCurrency,
} from "./money.js";

const MONEY_VERBS = new Set(["allocate", "spend", "move", "deallocate"]);

function emptyBuckets() {
  return Object.create(null);
}

function addBucket(buckets, currency, minor) {
  buckets[currency] = (buckets[currency] ?? 0) + minor;
}

/**
 * @param {ReturnType<import("./budgetTxt.js").parseDocument>} doc
 * @param {{today?: string, defaultPrecision?: number}} [options]
 */
export function evaluate(doc, options = {}) {
  const today = options.today || todayISO();
  const fileOptions = doc.options ?? {
    version: "",
    currency: "",
    strictKeys: false,
    allow: new Set(),
  };
  const fileCurrency = normalizeCurrency(fileOptions.currency);
  const precision = currencyPrecision(
    fileCurrency,
    options.defaultPrecision ?? DEFAULT_PRECISION,
  );
  const issues = (doc.issues ?? []).map((entry) => ({
    ...entry,
    line: entry.line ?? null,
    node: null,
  }));

  const nodes = doc.nodes ?? [];
  const envelopes = new Map();
  const envelopeOrder = [];
  const transactions = [];
  const assertions = [];
  const timeline = [];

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
    for (const issue of node.issues ?? []) {
      pushIssue(node, issue.severity, issue.code, issue.message);
    }
  }

  function getEnvelope(name) {
    let envelope = envelopes.get(name);
    if (!envelope) {
      envelope = { name, lifetimes: [], firstLine: null };
      envelopes.set(name, envelope);
      envelopeOrder.push(name);
    }
    return envelope;
  }

  function openLifetime(envelope, date, line) {
    const lifetime = {
      id: `${envelope.name}#${envelope.lifetimes.length + 1}`,
      name: envelope.name,
      index: envelope.lifetimes.length + 1,
      startDate: date,
      endDate: null,
      definitions: [],
      events: [],
      closeLine: null,
      firstLine: line,
      balances: emptyBuckets(),
    };
    envelope.lifetimes.push(lifetime);
    if (envelope.firstLine === null) envelope.firstLine = line;
    return lifetime;
  }

  function lifetimeAt(name, date) {
    const envelope = envelopes.get(name);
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
      node.issues.every((i) => i.severity !== "error")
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
    const envelope = getEnvelope(name);

    if (node.verb === "envelope") {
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
          `"${name}" is closed and redefined on ${node.date}; same-day order is not defined. Use different dates.`,
        );
        lifetime = open;
      } else {
        lifetime = openLifetime(envelope, node.date, node.line);
      }

      const properties = {};
      const budget = recordBudget(node, precision);
      if (keywordValue(node, "budget") !== "") {
        if (!budget) {
          pushIssue(
            node,
            "error",
            "budget",
            "budget must be a non-negative amount.",
          );
        } else if (!budget.ok) {
          pushIssue(node, "error", "budget", budget.reason);
        } else {
          properties.budget = budget.minor;
        }
      }
      if (keywordValue(node, "note") !== "") {
        properties.note = keywordValue(node, "note");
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
      const definition = {
        date: node.date,
        line: node.line,
        props: properties,
        node,
      };
      lifetime.definitions.push(definition);
      timeline.push({ kind: "definition", node, lifetime });
      continue;
    }

    // close envelope NAME
    const lifetime = lifetimeAt(name, node.date);
    if (!lifetime) {
      pushIssue(
        node,
        "error",
        "close-unknown",
        `Cannot close "${name}" on ${node.date}: no active lifetime.`,
      );
      continue;
    }
    if (lifetime.endDate !== null) {
      if (lifetime.endDate === node.date) continue; // duplicate close, harmless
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
    timeline.push({ kind: "close", node, lifetime });
  }

  // Pass 2: money events grouped by date so that same-day order never matters.
  const moneyNodes = byDate.filter((node) => MONEY_VERBS.has(node.verb));
  const assertionNodes = byDate.filter((node) => node.verb === "balance");
  const otherNodes = byDate.filter(
    (node) =>
      !MONEY_VERBS.has(node.verb) &&
      node.verb !== "balance" &&
      node.verb !== "envelope" &&
      node.verb !== "close",
  );

  const dates = [...new Set(byDate.map((node) => node.date))].sort(
    compareDates,
  );

  function transactionFor(node) {
    const currencyKeyword = normalizeCurrency(keywordValue(node, "currency"));
    const currency = currencyKeyword || fileCurrency;
    const eventPrecision = currencyPrecision(currency, precision);
    const verb = node.verb;
    const base = {
      id: `line-${node.line}`,
      line: node.line,
      node,
      date: node.date,
      month: node.date.slice(0, 7),
      verb,
      currency,
      precision: eventPrecision,
      amount: null,
      amountText: "",
      envelope: "",
      from: "",
      to: "",
      account: keywordValue(node, "account"),
      merchant: keywordValue(node, "merchant"),
      note: keywordValue(node, "note"),
      deltas: [],
    };

    if (verb === "move") {
      base.from = positionalValue(node, "from");
      base.to = positionalValue(node, "to");
    } else {
      base.envelope = positionalValue(node, "envelope");
    }

    const parsed = recordAmount(node, eventPrecision);
    if (!parsed.ok) {
      pushIssue(node, "error", "amount", parsed.reason);
      return { transaction: base, ok: false };
    }
    base.amount = parsed.minor;
    base.amountText = formatAmount(parsed.minor, eventPrecision);

    if (currency !== fileCurrency) {
      pushIssue(
        node,
        "warning",
        "cross-currency",
        `Amount is in ${currency}; it is tracked separately and not included in the ${fileCurrency || "file"} balance.`,
      );
    }

    if (verb === "move") {
      if (base.from === base.to) {
        pushIssue(
          node,
          "error",
          "move-same",
          "Cannot move money to the same envelope.",
        );
        return { transaction: base, ok: false };
      }
      if (currency !== fileCurrency) {
        pushIssue(
          node,
          "error",
          "move-currency",
          "Moving money between currencies is not supported.",
        );
        return { transaction: base, ok: false };
      }
    }

    const references =
      verb === "move"
        ? [
            { name: base.from, field: "from" },
            { name: base.to, field: "to" },
          ]
        : [{ name: base.envelope, field: "envelope" }];

    for (const reference of references) {
      const envelope = envelopes.get(reference.name);
      if (!envelope) {
        pushIssue(
          node,
          "error",
          "unknown-envelope",
          `Envelope "${reference.name}" is not defined.`,
          { envelope: reference.name },
        );
        return { transaction: base, ok: false };
      }
      const lifetime = lifetimeAt(reference.name, node.date);
      if (!lifetime) {
        const earliest = envelope.lifetimes[0];
        const closed = envelope.lifetimes[envelope.lifetimes.length - 1];
        const reason =
          earliest && compareDates(node.date, earliest.startDate) < 0
            ? `"${reference.name}" is first defined on ${earliest.startDate}.`
            : closed.endDate && compareDates(node.date, closed.endDate) > 0
              ? `"${reference.name}" was closed on ${closed.endDate}.`
              : `"${reference.name}" has no active lifetime on ${node.date}.`;
        pushIssue(node, "error", "inactive-envelope", reason, {
          envelope: reference.name,
        });
        return { transaction: base, ok: false };
      }
      reference.lifetime = lifetime;
    }

    const amount = base.amount;
    if (verb === "allocate") {
      const lifetime = references[0].lifetime;
      addBucket(lifetime.balances, currency, amount);
      base.deltas.push({ lifetimeId: lifetime.id, currency, minor: amount });
    } else if (verb === "spend") {
      const lifetime = references[0].lifetime;
      addBucket(lifetime.balances, currency, -amount);
      base.deltas.push({ lifetimeId: lifetime.id, currency, minor: -amount });
    } else if (verb === "deallocate") {
      const lifetime = references[0].lifetime;
      addBucket(lifetime.balances, currency, -amount);
      base.deltas.push({ lifetimeId: lifetime.id, currency, minor: -amount });
    } else {
      const [fromRef, toRef] = references;
      addBucket(fromRef.lifetime.balances, currency, -amount);
      addBucket(toRef.lifetime.balances, currency, amount);
      base.deltas.push(
        { lifetimeId: fromRef.lifetime.id, currency, minor: -amount },
        { lifetimeId: toRef.lifetime.id, currency, minor: amount },
      );
    }

    for (const reference of references) {
      reference.lifetime.events.push(base);
    }
    return { transaction: base, ok: true };
  }

  for (const date of dates) {
    const events = moneyNodes.filter((node) => node.date === date);
    for (const node of events) {
      const { transaction, ok } = transactionFor(node);
      timeline.push({ kind: "event", node, transaction });
      if (ok) transactions.push(transaction);
    }

    for (const node of assertionNodes.filter((item) => item.date === date)) {
      const name = positionalValue(node, "envelope");
      const expected = recordAmount(node, precision, { signed: true });
      const lifetime = lifetimeAt(name, date);
      if (!lifetime) {
        pushIssue(
          node,
          "error",
          "balance-unknown",
          `Cannot assert the balance of "${name}" on ${date}: no active lifetime.`,
        );
        continue;
      }
      if (!expected.ok) {
        pushIssue(node, "error", "amount", expected.reason);
        continue;
      }
      const actual = balanceAt(lifetime, date, fileCurrency);
      const assertion = {
        line: node.line,
        node,
        date,
        envelope: name,
        expected: expected.minor,
        actual,
        currency: fileCurrency,
        precision,
        ok: actual === expected.minor,
      };
      assertions.push(assertion);
      timeline.push({ kind: "assertion", node, assertion });
      if (!assertion.ok) {
        pushIssue(
          node,
          "warning",
          "assertion",
          `Assertion failed for "${name}" on ${date}: expected ${formatAmount(expected.minor, precision)}, derived ${formatAmount(actual, precision)}.`,
        );
      }
    }
  }

  for (const node of otherNodes) {
    if (node.verb === "note" || node.verb === "meta") {
      timeline.push({ kind: node.verb, node });
    }
  }

  // Unknown keywords are only a problem in strict-keys files, but the model
  // still reports them so the UI can explain preserved extension data.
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

  // Pass 3: closed lifetimes must end at zero, and every lifetime gets its
  // final balance for reporting.
  for (const envelope of envelopes.values()) {
    for (const lifetime of envelope.lifetimes) {
      if (lifetime.endDate) {
        const remaining = balanceAt(lifetime, lifetime.endDate, fileCurrency);
        if (remaining !== 0) {
          pushIssue(
            { line: lifetime.closeLine, raw: "" },
            "error",
            "close-balance",
            `"${envelope.name}" has ${formatAmount(remaining, precision)} ${fileCurrency} left on ${lifetime.endDate}; move or deallocate it before closing.`,
            { envelope: envelope.name },
          );
        }
      }
    }
  }

  timeline.sort(
    (a, b) =>
      compareDates(b.node.date, a.node.date) || b.node.line - a.node.line,
  );

  const eventsByLifetime = new Map();
  for (const transaction of transactions) {
    for (const delta of transaction.deltas) {
      if (!eventsByLifetime.has(delta.lifetimeId)) {
        eventsByLifetime.set(delta.lifetimeId, []);
      }
      eventsByLifetime.get(delta.lifetimeId).push(transaction);
    }
  }

  const views = envelopeOrder.map((name) => {
    const envelope = envelopes.get(name);
    const lifetime = envelope.lifetimes[envelope.lifetimes.length - 1];
    const active = lifetime.endDate === null;
    const asOf = active
      ? compareDates(today, lifetime.startDate) < 0
        ? lifetime.startDate
        : today
      : lifetime.endDate;
    const props = propsAt(lifetime, asOf);
    const available = balanceAt(lifetime, asOf, fileCurrency);
    const otherCurrencies = Object.entries(lifetime.balances)
      .filter(([currency, minor]) => currency !== fileCurrency && minor !== 0)
      .map(([currency, minor]) => ({
        currency,
        minor,
        precision: currencyPrecision(currency, precision),
      }));
    const lifetimeEvents = (eventsByLifetime.get(lifetime.id) ?? []).filter(
      (event) => compareDates(event.date, asOf) <= 0,
    );
    const lastEvent = lifetimeEvents[lifetimeEvents.length - 1];
    return {
      name,
      active,
      lifetime,
      lifetimeCount: envelope.lifetimes.length,
      startDate: lifetime.startDate,
      endDate: lifetime.endDate,
      asOf,
      budget: props.budget ?? null,
      note: props.note ?? "",
      extraProps: props.extra ?? {},
      available,
      otherCurrencies,
      allocated: props.allocated ?? 0,
      spent: props.spent ?? 0,
      lastActivityDate: lastEvent?.date ?? null,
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
  };

  const model = {
    today,
    options: fileOptions,
    fileCurrency,
    precision,
    fileMeta: doc.fileMeta ?? new Map(),
    nodes,
    issues,
    envelopes: views,
    envelopeByName: new Map(views.map((view) => [view.name, view])),
    envelopeModels: envelopes,
    transactions,
    assertions,
    timeline,
    totals,
    errors: issues.filter((issue) => issue.severity === "error"),
    warnings: issues.filter((issue) => issue.severity === "warning"),
  };

  model.month = monthReport(model, today.slice(0, 7));
  return model;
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
      props[key] = value;
    }
  }
  return props;
}

/** Derived available balance of a lifetime at the end of `date`. */
export function balanceAt(lifetime, date, currency) {
  let total = 0;
  for (const event of lifetime.events ?? []) {
    if (compareDates(event.date, date) > 0) continue;
    for (const delta of event.deltas) {
      if (delta.lifetimeId === lifetime.id && delta.currency === currency) {
        total += delta.minor;
      }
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
      allocated: 0,
      spent: 0,
      deallocated: 0,
      movedIn: 0,
      movedOut: 0,
      count: 0,
      lastSpendDate: null,
      newLifetime: intersecting.length > 1,
    };

    const budgetLifetime =
      intersecting.find(
        (lifetime) =>
          compareDates(lifetime.startDate, cutoff) <= 0 &&
          (!lifetime.endDate || compareDates(cutoff, lifetime.endDate) <= 0),
      ) ?? intersecting[intersecting.length - 1];
    row.budget = propsAt(budgetLifetime, cutoff).budget ?? null;

    for (const lifetime of intersecting) {
      const asOf =
        lifetime.endDate && compareDates(lifetime.endDate, cutoff) < 0
          ? lifetime.endDate
          : compareDates(lifetime.startDate, cutoff) > 0
            ? lifetime.startDate
            : cutoff;
      row.available += balanceAt(lifetime, asOf, model.fileCurrency);

      for (const event of lifetime.events) {
        if (event.month !== month) continue;
        if (compareDates(event.date, cutoff) > 0) continue;
        if (event.currency !== model.fileCurrency) continue;
        const delta = event.deltas.find(
          (entry) => entry.lifetimeId === lifetime.id,
        );
        if (!delta) continue;
        row.count += 1;
        if (event.verb === "allocate") row.allocated += event.amount;
        else if (event.verb === "spend") {
          row.spent += event.amount;
          if (!row.lastSpendDate || event.date > row.lastSpendDate) {
            row.lastSpendDate = event.date;
          }
        } else if (event.verb === "deallocate") row.deallocated += event.amount;
        else if (event.verb === "move") {
          if (delta.minor < 0) row.movedOut += -delta.minor;
          else row.movedIn += delta.minor;
        }
      }
    }
    rows.push(row);
  }

  const transactions = model.transactions.filter(
    (event) =>
      event.month === month &&
      compareDates(event.date, cutoff) <= 0 &&
      event.currency === model.fileCurrency,
  );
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
    rows,
    byAccount: [...byAccount.values()].sort((a, b) => b.spent - a.spent),
    totals: {
      allocated: sumBy(rows, (row) => row.allocated),
      spent: sumBy(rows, (row) => row.spent),
      deallocated: sumBy(rows, (row) => row.deallocated),
      available: sumBy(
        rows.filter((row) => row.active),
        (row) => row.available,
      ),
      budget: sumBy(
        rows.filter((row) => row.active && row.budget !== null),
        (row) => row.budget,
      ),
      count: sumBy(rows, (row) => row.count),
      totalSpent: sumBy(
        transactions.filter((event) => event.verb === "spend"),
        (event) => event.amount,
      ),
    },
  };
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
      total += balanceAt(lifetime, date, model.fileCurrency);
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
