/**
 * A small, realistic example budget generated relative to today, used by the
 * "Load example" action so the empty state is not a dead end.
 *
 * It is written in the canonical subject-first style the app itself writes.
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

  // Spending budgets are compared against a window; the two funds below
  // accumulate (`accumulates=true`), so they are compared against their balance.
  const envelopes = [
    { name: "rent", budget: "1650.00", allocate: "1650.00" },
    { name: "groceries", budget: "700.00", allocate: "700.00" },
    { name: "dining", budget: "180.00", allocate: "180.00" },
    { name: "transport", budget: "120.00", allocate: "120.00" },
    { name: "utilities", budget: "160.00", allocate: "160.00" },
    { name: "fun", budget: "100.00", allocate: "100.00" },
    {
      name: "savings",
      budget: "2000.00",
      allocate: "400.00",
      accumulates: "true",
    },
    {
      name: "car-repairs",
      budget: "900.00",
      allocate: "150.00",
      accumulates: "true",
    },
  ];

  const lines = [
    "!options version=0.1",
    "!options currency=USD",
    '!meta accounts.visa.icon="credit-card"',
    '!meta accounts.checking.icon="bank"',
    "",
  ];

  for (const envelope of envelopes) {
    lines.push(
      `${monthStart(previous)} envelope ${envelope.name} budget=${envelope.budget}${
        envelope.accumulates ? ` accumulates=${envelope.accumulates}` : ""
      }`,
    );
  }
  lines.push("");

  for (const envelope of envelopes) {
    lines.push(
      `${monthStart(previous)} assign ${envelope.name} ${envelope.allocate}`,
    );
  }
  lines.push("");

  lines.push(
    `${monthStart(previous)} allocate 3600.00 note="Monthly funding"`,
    "",
    `${dayOf(previous, 1)} spend rent 1650.00 account=checking`,
    `${dayOf(previous, 9)} spend groceries 212.40 account=visa merchant="Whole Foods Market"`,
    `${dayOf(previous, 14)} spend dining 96.20 account=visa merchant="Corner Cafe"`,
    `${dayOf(previous, 20)} spend transport 84.00 account=visa merchant="Metro card"`,
    `${dayOf(previous, 24)} spend utilities 148.10 account=checking merchant="City Power"`,
    `${dayOf(previous, 26)} note End of month: rolled $182.00 of dining money into groceries`,
    "",
  );

  // The current month: a redefined budget, fresh allocations, some spending.
  lines.push(
    `${monthStart(month)} envelope groceries budget=750.00 note="Costs crept up in the autumn"`,
    `${monthStart(month)} allocate 3700.00 note="Monthly funding"`,
    `${monthStart(month)} assign rent 1650.00`,
    `${monthStart(month)} assign groceries 750.00`,
    `${monthStart(month)} assign dining 180.00`,
    `${monthStart(month)} assign transport 120.00`,
    `${monthStart(month)} assign utilities 160.00`,
    `${monthStart(month)} assign savings 400.00`,
    `${monthStart(month)} assign fun 100.00`,
    `${monthStart(month)} assign car-repairs 150.00`,
    `${dayOf(month, recent(20))} spend rent 1650.00 account=checking`,
    "",
  );

  if (todayDay > 3) {
    lines.push(
      `${dayOf(month, recent(2))} spend groceries 63.42 account=visa merchant="Whole Foods Market"`,
      `${dayOf(month, recent(4))} spend dining 27.18 account=visa merchant="Noodle Bar"`,
      `${dayOf(month, recent(6))} move groceries dining 50.00 note="Dinner out with friends"`,
      `${dayOf(month, recent(8))} spend car-repairs 95.00 account=visa merchant="Auto shop" note="Funded from the car fund"`,
    );
  }

  lines.push(
    "",
    `${today} note Example budget. Undo it or replace it with your own.`,
    "",
  );
  return lines.join("\n");
}
