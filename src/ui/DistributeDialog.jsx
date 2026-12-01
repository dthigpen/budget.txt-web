import { useMemo, useState } from "preact/hooks";
import { formatAmount, formatMoney, parseLooseAmount } from "../money.js";
import { fillToBudgets, splitEvenly, totalOf } from "../allocation.js";
import {
  distribute,
  announce,
  currentModel,
  currentMonthReport,
  dialog,
} from "../store.js";
import {
  Field,
  Modal,
  Money,
  Progress,
  displayName,
  toneFor,
} from "./bits.jsx";

/**
 * "Add money": distribute an amount across the month's envelopes. Each row is
 * one ordinary `allocate` record, so this is a convenience over the format, not
 * a new concept in it.
 */
export function DistributeDialog({ payload = {} }) {
  const model = currentModel.value;
  const report = currentMonthReport.value;
  const rows = useMemo(
    () => (report?.rows ?? []).filter((row) => row.active),
    [report],
  );
  const precision = model.precision;
  const currency = model.fileCurrency;

  const [date, setDate] = useState(payload.date ?? model.today);
  const [note, setNote] = useState("");
  const [values, setValues] = useState(() =>
    Object.fromEntries(rows.map((row) => [row.name, ""])),
  );
  const [total, setTotal] = useState("");
  const [error, setError] = useState("");

  /** Parses one row's typed amount. */
  function amountOf(name) {
    const text = (values[name] ?? "").trim();
    if (!text) return { ok: true, minor: 0, empty: true };
    return parseLooseAmount(text, { precision, allowNegative: false });
  }

  const parsedRows = rows.map((row) => ({ row, amount: amountOf(row.name) }));
  const invalid = parsedRows.filter(
    (entry) => !entry.amount.ok || (entry.amount.ok && entry.amount.minor < 0),
  );
  const entries = parsedRows
    .filter((entry) => entry.amount.ok && entry.amount.minor > 0)
    .map((entry) => ({ envelope: entry.row.name, minor: entry.amount.minor }));
  const sum = totalOf(entries);
  const targetTotal = totalOf(fillToBudgets(rows));
  const entered = total.trim()
    ? parseLooseAmount(total, { precision, allowNegative: false })
    : null;
  // Assignments may draw on what this session brings in and on whatever is
  // already unassigned.
  const available = (entered?.ok ? entered.minor : 0) + model.pool;
  const remaining = available - sum;

  function setAmount(name, text) {
    setValues((current) => ({ ...current, [name]: text }));
    setError("");
  }

  function applyEntries(nextEntries) {
    setValues((current) => {
      const next = { ...current };
      for (const row of rows) next[row.name] = "";
      for (const entry of nextEntries) {
        if (entry.minor > 0) {
          next[entry.envelope] = formatAmount(entry.minor, precision);
        }
      }
      return next;
    });
    setError("");
  }

  function fillToTarget() {
    applyEntries(fillToBudgets(rows));
  }

  function splitTotal() {
    if (!entered?.ok || entered.minor <= 0) {
      setError("Enter the total you want to distribute first.");
      return;
    }
    applyEntries(
      splitEvenly(
        entered.minor,
        rows.map((row) => row.name),
      ),
    );
  }

  function save(event) {
    event?.preventDefault();
    if (!model.currencyReady) {
      setError(
        "This file has no usable currency, so amounts cannot be validated.",
      );
      return;
    }
    if (invalid.length > 0) {
      setError(
        `Check the amount for ${invalid
          .map((entry) => displayName(entry.row.name))
          .join(", ")}.`,
      );
      return;
    }
    if (entries.length === 0) {
      setError("Enter an amount for at least one envelope.");
      return;
    }
    if (sum > available) {
      setError(
        `That assigns ${formatMoney(sum, precision, currency)}, but only ${formatMoney(available, precision, currency)} is available to assign.`,
      );
      return;
    }
    distribute(date, {
      allocateMinor: entered?.ok ? entered.minor : 0,
      entries,
      note,
    });
    announce(
      `Assigned ${formatMoney(sum, precision, currency)} across ${entries.length} envelope${entries.length === 1 ? "" : "s"}.`,
      {
        kind: "success",
        timeout: 6000,
        action: { type: "undo", label: "Undo" },
      },
    );
    dialog.value = null;
  }

  return (
    <Modal
      title="Add money"
      subtitle={`Brings money into the budget, then assigns it: one allocate record plus one assign per envelope, all dated the same day`}
      wide
      onClose={() => (dialog.value = null)}
      footer={
        <>
          <span class="distribute-summary">
            {remaining !== null && remaining !== 0 ? (
              <span class={remaining < 0 ? "text-alert" : "muted"}>
                {remaining < 0
                  ? `${formatMoney(-remaining, precision, currency)} more than the total`
                  : `${formatMoney(remaining, precision, currency)} still to assign`}
              </span>
            ) : (
              <span class="muted">
                {entries.length === 0
                  ? "Nothing entered yet"
                  : `${formatMoney(sum, precision, currency)} across ${entries.length} envelope${entries.length === 1 ? "" : "s"}`}
              </span>
            )}
          </span>
          <span class="footer-spacer" />
          <button
            type="button"
            class="button button-quiet"
            onClick={() => (dialog.value = null)}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="distribute-form"
            class="button button-primary"
            disabled={entries.length === 0}
          >
            Allocate
          </button>
        </>
      }
    >
      <form id="distribute-form" class="distribute-form" onSubmit={save}>
        <div class="form-grid">
          <Field label="Date">
            <input
              type="date"
              value={date}
              required
              onInput={(event) => setDate(event.currentTarget.value)}
            />
          </Field>
          <Field label="Note" hint="Optional; becomes a dated note when split">
            <input
              type="text"
              value={note}
              placeholder="November funding"
              onInput={(event) => {
                setNote(event.currentTarget.value);
                setError("");
              }}
            />
          </Field>
        </div>

        <div class="distribute-tools">
          <label class="distribute-total">
            <span class="field-label">Bring into the budget</span>
            <input
              type="text"
              inputmode="decimal"
              value={total}
              placeholder={
                targetTotal > 0
                  ? formatMoney(targetTotal, precision, currency)
                  : "amount to distribute"
              }
              onInput={(event) => {
                setTotal(event.currentTarget.value);
                setError("");
              }}
            />
          </label>
          <button
            type="button"
            class="button button-secondary small"
            onClick={fillToTarget}
            title="Fill every envelope up to its budget"
          >
            Fill all
          </button>
          <button
            type="button"
            class="button button-secondary small"
            onClick={splitTotal}
            disabled={!entered?.ok || entered.minor <= 0}
          >
            Split evenly
          </button>
          <button
            type="button"
            class="button button-quiet small"
            onClick={() => applyEntries([])}
          >
            Clear
          </button>
        </div>

        {rows.length === 0 ? (
          <p class="muted">
            This file has no active envelopes yet. Create one first.
          </p>
        ) : (
          <ul class="distribute-list">
            {parsedRows.map(({ row, amount }) => {
              const budget = row.budget;
              const spent = row.spent;
              return (
                <li
                  key={row.name}
                  class={`distribute-row${amount.ok ? "" : " is-invalid"}`}
                >
                  <span class="distribute-name">
                    <span
                      class={`tone-dot tone-${toneFor(row.name)}`}
                      aria-hidden="true"
                    />
                    {displayName(row.name)}
                  </span>
                  <span class="distribute-facts">
                    {budget !== null ? (
                      <>
                        <Money
                          minor={row.available}
                          precision={precision}
                          currency={currency}
                        />{" "}
                        holds of its{" "}
                        <Money
                          minor={budget}
                          precision={precision}
                          currency={currency}
                        />{" "}
                        budget
                      </>
                    ) : (
                      <>
                        <Money
                          minor={row.available}
                          precision={precision}
                          currency={currency}
                        />{" "}
                        held, no budget
                      </>
                    )}
                    <span class="muted">
                      {" "}
                      · available{" "}
                      <Money
                        minor={row.available}
                        precision={precision}
                        currency={currency}
                      />
                    </span>
                  </span>
                  {budget !== null ? (
                    <Progress
                      value={row.available}
                      max={budget}
                      tone={toneFor(row.name)}
                      variant="funding"
                      label={`${displayName(row.name)} funded${spent ? `, ${displayName(row.name)} spent` : ""}`}
                    />
                  ) : (
                    <span class="distribute-progress-spacer" />
                  )}
                  <input
                    class="distribute-amount"
                    type="text"
                    inputmode="decimal"
                    value={values[row.name] ?? ""}
                    placeholder="0.00"
                    aria-label={`Amount to allocate to ${displayName(row.name)}`}
                    onInput={(event) =>
                      setAmount(row.name, event.currentTarget.value)
                    }
                  />
                  <button
                    type="button"
                    class="button button-quiet small"
                    title="Fill this envelope up to its budget"
                    onClick={() => {
                      const gap = fillToBudgets([row])[0]?.minor ?? 0;
                      setAmount(
                        row.name,
                        gap > 0 ? formatAmount(gap, precision) : "",
                      );
                    }}
                  >
                    fill
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {error ? (
          <p class="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
