/** Calendar-date helpers. Dates are `YYYY-MM-DD` strings in local terms. */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDate(value) {
  const match = DATE.exec(value ?? "");
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function pad(value, size = 2) {
  return String(value).padStart(size, "0");
}

/** Today in the user's local timezone, as `YYYY-MM-DD`. */
export function todayISO(now = new Date()) {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function monthKey(date) {
  return typeof date === "string" ? date.slice(0, 7) : "";
}

export function monthOf(date) {
  return date ? date.slice(0, 7) : "";
}

export function monthStart(month) {
  return `${month}-01`;
}

export function monthEnd(month) {
  const [year, index] = month.split("-").map(Number);
  return `${month}-${pad(daysInMonth(year, index))}`;
}

export function addMonths(month, delta) {
  const [year, index] = month.split("-").map(Number);
  const total = year * 12 + (index - 1) + delta;
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1)}`;
}

export function addDays(date, delta) {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + delta));
  return `${pad(value.getUTCFullYear(), 4)}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}

/** Days in the month that occur on/before `date` (1-based day-of-month). */
export function dayOfMonth(date) {
  return Number(date.slice(8, 10));
}

export function compareDates(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function monthLabel(month) {
  const [year, index] = month.split("-").map(Number);
  if (!year || !index || index < 1 || index > 12) return month;
  return `${MONTH_NAMES[index - 1]} ${year}`;
}

export function shortMonthLabel(month) {
  return monthLabel(month)
    .replace(/ (\d{4})$/, " '$2")
    .slice(0, 8)
    .trim();
}

export function weekdayLabel(date) {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][value.getUTCDay()];
}

/** "Tue 25 Nov 2026" — used where the actual date matters. */
export function dateLabel(date) {
  const [, month, day] = date.split("-").map(Number);
  return `${weekdayLabel(date)} ${day} ${MONTH_NAMES[month - 1].slice(0, 3)} ${date.slice(0, 4)}`;
}

/** "Today", "Yesterday", "Mon 3 Mar" — friendly date label for activity lists. */
export function friendlyDate(date, today = todayISO()) {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  const [, month, day] = date.split("-").map(Number);
  const label = `${weekdayLabel(date)} ${day} ${MONTH_NAMES[month - 1].slice(0, 3)}`;
  return date.slice(0, 4) === today.slice(0, 4)
    ? label
    : `${label} ${date.slice(0, 4)}`;
}
