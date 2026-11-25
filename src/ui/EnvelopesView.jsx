import { useMemo } from "preact/hooks";
import { formatMoney } from "../money.js";
import { monthLabel } from "../dates.js";
import {
  announce,
  currentModel,
  currentMonthReport,
  dialog,
  loadExampleBudget,
  month,
} from "../store.js";
import { sampleBudget } from "../sampleBudget.js";
import {
  EmptyState,
  EnvelopeChip,
  MonthSwitcher,
  Money,
  Progress,
  Stat,
  displayName,
  toneFor,
} from "./bits.jsx";

export function EnvelopesView() {
  const model = currentModel.value;
  const report = currentMonthReport.value;
  const selectedMonth = month.value;
  const rowsByName = useMemo(
    () => new Map((report?.rows ?? []).map((row) => [row.name, row])),
    [report],
  );

  const active = model.envelopes.filter((envelope) => envelope.active);
  const closed = model.envelopes.filter((envelope) => !envelope.active);
  const isCurrentMonth = selectedMonth === model.today.slice(0, 7);
  const overspent = active.filter((envelope) => envelope.available < 0);
  const unbudgeted = active.filter((envelope) => envelope.budget === null);

  if (model.envelopes.length === 0) {
    return (
      <EmptyState
        title="No envelopes yet"
        actions={
          <>
            <button
              type="button"
              class="button button-primary"
              onClick={() => (dialog.value = { type: "envelope" })}
            >
              New envelope
            </button>
            <button
              type="button"
              class="button button-quiet"
              onClick={() => {
                loadExampleBudget(sampleBudget(model.today));
                announce("Example budget loaded.", {
                  kind: "info",
                  timeout: 8000,
                  action: { label: "Undo", type: "undo" },
                });
              }}
            >
              Load the example budget
            </button>
          </>
        }
      >
        <p>
          An envelope is a category you put money in: rent, groceries, savings.
          Define a few, then record allocations and spending as they happen.
        </p>
      </EmptyState>
    );
  }

  return (
    <section class="envelopes-view" aria-label="Envelopes">
      <div class="summary-band">
        <Stat
          label="Available"
          value={
            <Money
              minor={model.totals.available}
              precision={model.precision}
              currency={model.fileCurrency}
            />
          }
          detail={`${model.totals.activeCount} envelope${model.totals.activeCount === 1 ? "" : "s"}`}
        />
        <Stat
          label={
            isCurrentMonth
              ? "Spent this month"
              : `Spent in ${monthLabel(selectedMonth).split(" ")[0]}`
          }
          value={
            <Money
              minor={report?.totals.totalSpent ?? 0}
              precision={model.precision}
              currency={model.fileCurrency}
            />
          }
          detail={
            report && report.totals.budget > 0
              ? `of ${formatMoney(report.totals.budget, model.precision, model.fileCurrency)} budgeted`
              : "no budget targets yet"
          }
        />
        <Stat
          label="Allocated"
          value={
            <Money
              minor={report?.totals.allocated ?? 0}
              precision={model.precision}
              currency={model.fileCurrency}
            />
          }
          detail={monthLabel(selectedMonth)}
        />
        <Stat
          label={overspent.length > 0 ? "Overspent" : "Coverage"}
          tone={overspent.length > 0 ? "alert" : ""}
          value={
            overspent.length > 0
              ? `${overspent.length} envelope${overspent.length === 1 ? "" : "s"}`
              : `${model.totals.budgetedCount}/${model.totals.activeCount}`
          }
          detail={
            overspent.length > 0
              ? overspent
                  .map((envelope) => displayName(envelope.name))
                  .join(", ")
              : "envelopes with a budget"
          }
        />
      </div>

      <div class="view-toolbar">
        <MonthSwitcher
          month={selectedMonth}
          onChange={(next) => (month.value = next)}
        />
        <div class="toolbar-actions">
          <button
            type="button"
            class="button button-secondary"
            onClick={() =>
              (dialog.value = { type: "transaction", verb: "allocate" })
            }
          >
            Add money
          </button>
          <button
            type="button"
            class="button button-primary"
            onClick={() => (dialog.value = { type: "envelope" })}
          >
            New envelope
          </button>
        </div>
      </div>

      <div class="envelope-grid">
        {active.map((envelope) => {
          const row = rowsByName.get(envelope.name);
          const spent = row?.spent ?? 0;
          const budget = envelope.budget;
          const remaining = budget === null ? null : budget - spent;
          const negative = envelope.available < 0;
          return (
            <button
              key={envelope.name}
              type="button"
              class={`envelope-card tone-${toneFor(envelope.name)}${negative ? " is-negative" : ""}`}
              onClick={() =>
                (dialog.value = {
                  type: "envelope-detail",
                  name: envelope.name,
                })
              }
            >
              <span class="envelope-card-top">
                <span class="envelope-name">{displayName(envelope.name)}</span>
                {envelope.otherCurrencies.length > 0 ? (
                  <span
                    class="badge"
                    title="Amounts in another currency are tracked separately"
                  >
                    {envelope.otherCurrencies
                      .map((entry) => entry.currency)
                      .join(" ")}
                  </span>
                ) : null}
                {negative ? <span class="badge badge-alert">Over</span> : null}
              </span>

              <span class="envelope-available">
                <Money
                  minor={envelope.available}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </span>

              {budget !== null ? (
                <>
                  <Progress
                    value={spent}
                    max={budget}
                    tone={toneFor(envelope.name)}
                    label={`${displayName(envelope.name)} budget used`}
                  />
                  <span class="envelope-card-meta">
                    <span>
                      <Money
                        minor={spent}
                        precision={model.precision}
                        currency={model.fileCurrency}
                      />{" "}
                      of{" "}
                      <Money
                        minor={budget}
                        precision={model.precision}
                        currency={model.fileCurrency}
                      />
                    </span>
                    <span
                      class={
                        remaining !== null && remaining < 0 ? "text-alert" : ""
                      }
                    >
                      {remaining !== null && remaining < 0
                        ? `${formatMoney(-remaining, model.precision, model.fileCurrency)} over`
                        : `${formatMoney(remaining ?? 0, model.precision, model.fileCurrency)} left`}
                    </span>
                  </span>
                </>
              ) : (
                <span class="envelope-card-meta">
                  <span>
                    {row?.allocated
                      ? `${formatMoney(row.allocated, model.precision, model.fileCurrency)} in`
                      : "No budget target"}
                  </span>
                  <span>
                    {spent
                      ? `${formatMoney(spent, model.precision, model.fileCurrency)} out`
                      : "Untouched"}
                  </span>
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          class="envelope-card envelope-card-add"
          onClick={() => (dialog.value = { type: "envelope" })}
        >
          <span class="envelope-add-plus">+</span>
          <span>New envelope</span>
        </button>
      </div>

      {unbudgeted.length > 0 ? (
        <p class="view-note">
          {unbudgeted.length === 1
            ? `${displayName(unbudgeted[0].name)} has no budget target yet.`
            : `${unbudgeted.length} envelopes have no budget target yet.`}{" "}
          Targets are what you plan to spend in a month; available money is
          separate and carries over.
        </p>
      ) : null}

      {closed.length > 0 ? (
        <details class="closed-envelopes">
          <summary>
            Closed envelopes <span class="count">{closed.length}</span>
          </summary>
          <div class="closed-list">
            {closed.map((envelope) => (
              <button
                key={envelope.name}
                type="button"
                class="closed-row"
                onClick={() =>
                  (dialog.value = {
                    type: "envelope-detail",
                    name: envelope.name,
                  })
                }
              >
                <EnvelopeChip name={envelope.name} />
                <span class="muted">
                  closed {envelope.endDate} ·{" "}
                  {formatMoney(
                    envelope.available,
                    model.precision,
                    model.fileCurrency,
                  )}{" "}
                  at close
                </span>
              </button>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
