/**
 * Bulk funding helpers for the "Add money" flow.
 *
 * The pool model has two steps: `allocate` brings money into the budget, and
 * `assign` gives it a purpose. A distribution is therefore one `allocate` record
 * for the amount being brought in, followed by one `assign` record per envelope.
 * Nothing here touches state; it only produces canonical lines.
 */
import { createRecord, serializeNode } from "./budgetTxt.js";
import { formatAmount } from "./money.js";

/**
 * Builds the records for a distribution.
 *
 * Zero and negative entries are omitted (the format writes only what happened),
 * and the note goes on the `allocate` record, which is what the note explains.
 *
 * @param {{date: string, allocateMinor: number,
 *          entries: {envelope: string, minor: number}[],
 *          precision: number, note?: string}} input
 * @returns {string[]}
 */
export function buildDistribution({
  date,
  allocateMinor = 0,
  entries,
  precision,
  note = "",
}) {
  const lines = [];
  const trimmedNote = String(note ?? "").trim();
  const allocate = Math.round(Number(allocateMinor) || 0);

  if (allocate > 0) {
    lines.push(
      serializeNode(
        createRecord({
          date,
          verb: "allocate",
          values: {
            amount: formatAmount(allocate, precision),
            ...(trimmedNote ? { note: trimmedNote } : {}),
          },
        }),
      ),
    );
  }

  const usable = (entries ?? [])
    .filter(
      (entry) =>
        entry &&
        typeof entry.envelope === "string" &&
        entry.envelope !== "" &&
        Number.isFinite(entry.minor) &&
        Math.round(entry.minor) > 0,
    )
    .map((entry) => ({
      envelope: entry.envelope,
      minor: Math.round(entry.minor),
    }));

  for (const { envelope, minor } of usable) {
    lines.push(
      serializeNode(
        createRecord({
          date,
          verb: "assign",
          values: { envelope, amount: formatAmount(minor, precision) },
        }),
      ),
    );
  }

  return lines;
}

/**
 * What each envelope needs to reach its budget, given the window's report rows.
 *
 * One rule for both kinds of budget: a spending budget should hold its budget
 * for the window, and a fund should hold its target, so the gap is the same
 * either way — what the envelope holds now, against what it is for. Envelopes
 * without a budget, or already at it, contribute zero.
 *
 * @param {{name: string, budget: number|null, available?: number}[]} rows
 */
export function fillToBudgets(rows) {
  return (rows ?? []).map((row) => {
    if (row.budget === null || row.budget === undefined) {
      return { envelope: row.name, minor: 0 };
    }
    return {
      envelope: row.name,
      minor: Math.max(0, row.budget - (row.available ?? 0)),
    };
  });
}

/**
 * Splits a total evenly, giving the leftover minor units to the first envelopes
 * so the parts always add up exactly to the total.
 *
 * @param {number} totalMinor
 * @param {string[]} envelopes
 */
export function splitEvenly(totalMinor, envelopes) {
  const names = (envelopes ?? []).filter(Boolean);
  const total = Math.round(Number(totalMinor) || 0);
  if (names.length === 0 || total <= 0) return [];
  const base = Math.floor(total / names.length);
  const remainder = total - base * names.length;
  return names.map((envelope, index) => ({
    envelope,
    minor: base + (index < remainder ? 1 : 0),
  }));
}

/** Sum of the entries, rounded to whole minor units. */
export function totalOf(entries) {
  return (entries ?? []).reduce(
    (sum, entry) =>
      sum +
      (Number.isFinite(entry?.minor)
        ? Math.max(0, Math.round(entry.minor))
        : 0),
    0,
  );
}
