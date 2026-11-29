/**
 * Bulk allocation helpers for the "Add money" flow.
 *
 * The format has no notion of income, so distributing a paycheck is just a set
 * of ordinary `allocate` records on one date. These helpers do the arithmetic
 * and produce the canonical lines; nothing here touches state.
 */
import { createRecord, serializeNode } from "./budgetTxt.js";
import { formatAmount } from "./money.js";

/**
 * Builds the `allocate` lines for a distribution.
 *
 * Zero and negative entries are omitted (the format allows writing only what
 * happened). A note is attached to the record when there is one allocation, and
 * becomes a standalone dated `note` when there are several, instead of being
 * repeated on every line.
 *
 * @param {{date: string, entries: {envelope: string, minor: number}[],
 *          precision: number, note?: string}} input
 * @returns {string[]}
 */
export function buildAllocationLines({ date, entries, precision, note = "" }) {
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
  if (usable.length === 0) return [];

  const trimmedNote = String(note ?? "").trim();
  const attachNote = trimmedNote !== "" && usable.length === 1;

  const lines = usable.map(({ envelope, minor }) =>
    serializeNode(
      createRecord({
        date,
        verb: "allocate",
        values: {
          envelope,
          amount: formatAmount(minor, precision),
          ...(attachNote ? { note: trimmedNote } : {}),
        },
      }),
    ),
  );

  if (trimmedNote !== "" && !attachNote) {
    lines.push(
      serializeNode(
        createRecord({ date, verb: "note", values: { text: trimmedNote } }),
      ),
    );
  }
  return lines;
}

/**
 * Amounts that fund each envelope up to its budget, given the month's report
 * rows. Envelopes without a budget, or already funded, contribute zero.
 *
 * A spending budget is the amount the envelope should have *available for the
 * window*: the gap is measured against the money made available to it this
 * window (what it carried in plus what was allocated), so spending during the
 * window does not cause a top-up and money left over from last window reduces
 * what is needed now.
 *
 * A fund's budget is a balance to reach, so its gap is measured against the
 * balance it holds. Spending from a fund therefore asks for more, which is the
 * point of a fund.
 *
 * @param {{name: string, budget: number|null, allocated?: number,
 *          carriedIn?: number, available?: number, accumulates?: boolean}[]} rows
 */
export function fillToTargets(rows) {
  return (rows ?? []).map((row) => {
    if (row.budget === null || row.budget === undefined) {
      return { envelope: row.name, minor: 0 };
    }
    const funded = row.accumulates
      ? (row.available ?? 0)
      : (row.carriedIn ?? 0) + (row.allocated ?? 0);
    return { envelope: row.name, minor: Math.max(0, row.budget - funded) };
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
