/**
 * A small, realistic example budget generated relative to today, used by the
 * "Load example" action so the empty state is not a dead end.
 */
import { daysInMonth, monthStart, todayISO } from "./dates.js";

function dayOf(month, day) {
  return `${month}-${String(day).padStart(2, "0")}`;
}

function shiftMonth(month, delta) {
  const [year, index] = month.split("-").map(Number);
  const total = year * 12 + (index - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function sampleBudget(today = todayISO()) {
  const month = today.slice(0, 7);
  const previous = shiftMonth(month, -1);
  const todayDay = Number(today.slice(8, 10));
  const daysInThisMonth = daysInMonth(
    Number(month.slice(0, 4)),
    Number(month.slice(5, 7)),
  );
  // Keep sample spending in the past so the current month reads sensibly even
  // when the example is loaded on the first days of a month.
  const recent = (offset, margin = 1) =>
    Math.max(1, Math.min(todayDay - offset, daysInThisMonth - margin));

  const envelopes = [
    ["rent", 1650],
    ["groceries", 700],
    ["dining", 180],
    ["transport", 120],
    ["utilities", 160],
    ["savings", 400],
    ["fun", 100],
  ];

  const lines = [
    "!options version=1.0",
    "!options currency=USD",
    '!meta accounts.visa.icon="credit-card"',
    '!meta accounts.checking.icon="bank"',
    "",
  ];

  for (const [name, budget] of envelopes) {
    lines.push(`${monthStart(previous)} envelope ${name} budget=${budget}`);
  }
  lines.push("");

  for (const [name, budget] of envelopes) {
    lines.push(`${monthStart(previous)} allocate ${budget} ${name}`);
  }
  lines.push("");

  lines.push(
    `${dayOf(previous, 1)} spend 1650 rent account=checking`,
    `${dayOf(previous, 9)} spend 212.40 groceries account=visa merchant="Whole Foods Market"`,
    `${dayOf(previous, 14)} spend 96.20 dining account=visa merchant="Corner Cafe"`,
    `${dayOf(previous, 20)} spend 84.00 transport account=visa merchant="Metro card"`,
    `${dayOf(previous, 24)} spend 148.10 utilities account=checking merchant="City Power"`,
    "",
  );

  // The current month: a redefined budget, fresh allocations, some spending.
  lines.push(
    `${monthStart(month)} envelope groceries budget=750 note="Costs crept up in the autumn"`,
    `${monthStart(month)} allocate 1650 rent`,
    `${monthStart(month)} allocate 750 groceries`,
    `${monthStart(month)} allocate 180 dining`,
    `${monthStart(month)} allocate 120 transport`,
    `${monthStart(month)} allocate 160 utilities`,
    `${monthStart(month)} allocate 400 savings`,
    `${monthStart(month)} allocate 100 fun`,
    `${dayOf(month, recent(20))} spend 1650 rent account=checking`,
    "",
  );

  if (todayDay > 3) {
    lines.push(
      `${dayOf(month, recent(2))} spend 63.42 groceries account=visa merchant="Whole Foods Market"`,
      `${dayOf(month, recent(4))} spend 27.18 dining account=visa merchant="Noodle Bar"`,
      `${dayOf(month, recent(6))} move 50 groceries dining note="Dinner out with friends"`,
    );
  }

  lines.push(
    "",
    `${today} note "Example budget. Undo it or replace it with your own."`,
    "",
  );
  return lines.join("\n");
}
