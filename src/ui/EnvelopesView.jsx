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
          tone={overspent.length > 0 ? "alert" : ""}
          value={
            <Money
              minor={model.totals.available}
              precision={model.precision}
              currency={model.fileCurrency}
            />
          }
          detail={
            overspent.length > 0
              ? `${model.totals.activeCount} envelopes · ${overspent.length} overspent`
              : `${model.totals.activeCount} envelope${model.totals.activeCount === 1 ? "" : "s"}`
          }
        />
        <Stat
          label={
            isCurrentMonth
              ? `Spent in ${monthLabel(selectedMonth)}`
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
            report && report.totals.spendingTargets > 0
              ? `of ${formatMoney(report.totals.spendingTargets, model.precision, model.fileCurrency)} budgeted`
              : "nothing budgeted yet"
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
        {report && report.totals.fundCount > 0 ? (
          <Stat
            label="Funds"
            value={
              <Money
                minor={report.totals.fundBalance}
                precision={model.precision}
                currency={model.fileCurrency}
              />
            }
            detail={`of ${formatMoney(report.totals.fundTarget, model.precision, model.fileCurrency)} across ${report.totals.fundCount} fund${report.totals.fundCount === 1 ? "" : "s"}`}
          />
        ) : (
          <Stat
            label="Coverage"
            value={`${model.totals.budgetedCount}/${model.totals.activeCount}`}
            detail="envelopes with a budget"
          />
        )}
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
            onClick={() => (dialog.value = { type: "distribute" })}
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

      {model.totals.budgetedCount > 0 ? (
        <p class="view-caption">
          Spending budgets are compared against{" "}
          <strong>{monthLabel(selectedMonth)}</strong>. A budget has no period
          in the file unless it is marked <code>accumulates=true</code>, which
          makes it a fund and compares the balance instead.
          {report && report.totals.fundCount > 0
            ? ` ${report.totals.fundCount} envelope${report.totals.fundCount === 1 ? " is a fund" : "s are funds"}.`
            : ""}
        </p>
      ) : null}

      <div class="envelope-grid">
        {active.map((envelope) => {
          const row = rowsByName.get(envelope.name);
          const spent = row?.spent ?? 0;
          const budget = envelope.budget;
          const remaining = budget === null ? null : budget - spent;
          const negative = envelope.available < 0;
          const isFund = envelope.accumulates;
          return (
            <button
              key={envelope.name}
              type="button"
              class={`envelope-card tone-${toneFor(envelope.name)}${negative ? " is-negative" : ""}`}
              title={
                budget === null
                  ? `${displayName(envelope.name)}: available balance, no budget set`
                  : envelope.accumulates
                    ? `Cumulative fund: the available balance against a ${formatMoney(budget, model.precision, model.fileCurrency)} budget, declared with accumulates=true.`
                    : `Spending in ${monthLabel(selectedMonth)} against a ${formatMoney(budget, model.precision, model.fileCurrency)} budget. The file records no period for a budget.`
              }
              onClick={() =>
                (dialog.value = {
                  type: "envelope-detail",
                  name: envelope.name,
                })
              }
            >
              <span class="envelope-card-top">
                <span class="envelope-name">{displayName(envelope.name)}</span>
                {envelope.possiblyAffected ? (
                  <span
                    class="badge badge-warn"
                    title="An unsupported record mentions this envelope, so its balance may be wrong."
                  >
                    check
                  </span>
                ) : envelope.incomplete ? (
                  <span
                    class="badge badge-warn"
                    title="A record this app does not understand could affect this balance."
                  >
                    incomplete
                  </span>
                ) : null}
                {negative ? <span class="badge badge-alert">Over</span> : null}
                {envelope.periodApplied ? null : (
                  <span
                    class="badge badge-warn"
                    title={`This file declares period=${envelope.period}, reserved for the period extension. It is kept as written; the comparison shown is monthly.`}
                  >
                    period?
                  </span>
                )}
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
                    value={isFund ? envelope.available : spent}
                    max={budget}
                    tone={toneFor(envelope.name)}
                    variant={isFund ? "funding" : "spending"}
                    label={
                      isFund
                        ? `${displayName(envelope.name)} funded against its goal`
                        : `${displayName(envelope.name)} budget used`
                    }
                  />
                  <span class="envelope-card-meta">
                    <span>
                      <Money
                        minor={isFund ? envelope.available : spent}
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
                    {isFund ? (
                      <span class="muted">
                        {envelope.available >= budget
                          ? "fully funded"
                          : `${formatMoney(budget - envelope.available, model.precision, model.fileCurrency)} to go`}
                      </span>
                    ) : (
                      <span
                        class={
                          remaining !== null && remaining < 0
                            ? "text-alert"
                            : ""
                        }
                      >
                        {remaining !== null && remaining < 0
                          ? `${formatMoney(-remaining, model.precision, model.fileCurrency)} over`
                          : `${formatMoney(remaining ?? 0, model.precision, model.fileCurrency)} left`}
                      </span>
                    )}
                  </span>
                </>
              ) : (
                <span class="envelope-card-meta">
                  <span>
                    {row?.allocated
                      ? `${formatMoney(row.allocated, model.precision, model.fileCurrency)} in`
                      : "No budget set"}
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
            ? `${displayName(unbudgeted[0].name)} has no budget yet.`
            : `${unbudgeted.length} envelopes have no budget yet.`}{" "}
          A budget is the plan. It has no period in the file unless it says{" "}
          <code>accumulates=true</code>, which makes it a fund, and available
          money is separate from it.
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
