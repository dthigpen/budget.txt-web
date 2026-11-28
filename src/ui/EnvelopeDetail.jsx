import { useMemo } from "preact/hooks";
import { dailyBalances, monthReport } from "../model.js";
import { monthLabel } from "../dates.js";
import { formatMoney } from "../money.js";
import { currentModel, dialog, month, view } from "../store.js";
import {
  EnvelopeChip,
  Modal,
  Money,
  Progress,
  Sparkline,
  displayName,
  toneFor,
} from "./bits.jsx";

const VERB_LABELS = {
  spend: "Spent",
  allocate: "Allocated",
  move: "Moved",
  deallocate: "Removed",
};

export function EnvelopeDetail({ payload }) {
  const model = currentModel.value;
  const envelope = model.envelopeByName.get(payload.name);
  const selectedMonth = month.value;

  const report = useMemo(
    () => (envelope ? monthReport(model, selectedMonth) : null),
    [model, selectedMonth, envelope],
  );
  const row = report?.rows.find((entry) => entry.name === payload.name);

  const series = useMemo(
    () => (envelope ? dailyBalances(model, envelope.name, selectedMonth) : []),
    [model, envelope, selectedMonth],
  );

  const events = useMemo(() => {
    if (!envelope) return [];
    return model.transactions
      .filter(
        (event) =>
          event.envelope === envelope.name ||
          event.from === envelope.name ||
          event.to === envelope.name,
      )
      .sort((a, b) =>
        a.date < b.date ? 1 : a.date > b.date ? -1 : b.line - a.line,
      )
      .slice(0, 14);
  }, [model.transactions, envelope]);

  if (!envelope) return null;

  const budget = envelope.budget;
  const spent = row?.spent ?? 0;
  const remaining = budget === null ? null : budget - spent;

  return (
    <Modal
      title={displayName(envelope.name)}
      subtitle={
        envelope.active
          ? `Defined ${envelope.startDate}${envelope.lifetimeCount > 1 ? ` · lifetime ${envelope.lifetimeCount}` : ""}`
          : `Closed ${envelope.endDate}`
      }
      wide
      onClose={() => (dialog.value = null)}
      footer={
        <>
          <button
            type="button"
            class="button button-quiet"
            onClick={() => {
              view.value = "activity";
              dialog.value = null;
            }}
          >
            All activity
          </button>
          <span class="footer-spacer" />
          <button
            type="button"
            class="button button-secondary"
            onClick={() =>
              (dialog.value = {
                type: "transaction",
                verb: "allocate",
                envelope: envelope.name,
              })
            }
          >
            Add money
          </button>
          <button
            type="button"
            class="button button-secondary"
            onClick={() =>
              (dialog.value = {
                type: "transaction",
                verb: "spend",
                envelope: envelope.name,
              })
            }
          >
            Record spending
          </button>
          <button
            type="button"
            class="button button-secondary"
            onClick={() =>
              (dialog.value = {
                type: "transaction",
                verb: "move",
                draft: {
                  date: model.today,
                  verb: "move",
                  values: { from: envelope.name, to: "" },
                  extras: [],
                },
              })
            }
          >
            Move money
          </button>
          <button
            type="button"
            class="button button-primary"
            onClick={() =>
              (dialog.value = { type: "envelope", name: envelope.name })
            }
          >
            Edit envelope
          </button>
        </>
      }
    >
      <div class="detail-grid">
        <div class="detail-panel">
          <span class="eyebrow">Available</span>
          <p
            class={`detail-amount${envelope.available < 0 ? " text-alert" : ""}`}
          >
            <Money
              minor={envelope.available}
              precision={model.precision}
              currency={model.fileCurrency}
            />
          </p>
          <p class="muted">
            {envelope.incomplete
              ? "Carries over until it is moved or spent; may be affected by a record this app does not understand"
              : "Carries over until it is moved or spent"}
          </p>
        </div>

        <div class="detail-panel">
          <span class="eyebrow">
            {envelope.accumulates ? "Fund" : monthLabel(selectedMonth)}
          </span>
          {budget !== null ? (
            <>
              <p class="detail-amount">
                <Money
                  minor={envelope.accumulates ? envelope.available : spent}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </p>
              <Progress
                value={envelope.accumulates ? envelope.available : spent}
                max={budget}
                tone={toneFor(envelope.name)}
                variant={envelope.accumulates ? "funding" : "spending"}
                label={
                  envelope.accumulates
                    ? `${displayName(envelope.name)} funded against its budget`
                    : `${displayName(envelope.name)} budget used`
                }
              />
              <p class="muted">
                {envelope.accumulates ? (
                  <>
                    Budget{" "}
                    <Money
                      minor={budget}
                      precision={model.precision}
                      currency={model.fileCurrency}
                    />{" "}
                    ·{" "}
                    {envelope.available >= budget ? (
                      "fully funded"
                    ) : (
                      <>
                        <Money
                          minor={budget - envelope.available}
                          precision={model.precision}
                          currency={model.fileCurrency}
                        />{" "}
                        to go
                      </>
                    )}
                  </>
                ) : (
                  <>
                    Budget{" "}
                    <Money
                      minor={budget}
                      precision={model.precision}
                      currency={model.fileCurrency}
                    />{" "}
                    ·{" "}
                    {remaining !== null && remaining < 0 ? (
                      <>
                        <Money
                          minor={-remaining}
                          precision={model.precision}
                          currency={model.fileCurrency}
                        />{" "}
                        over
                      </>
                    ) : (
                      <>
                        <Money
                          minor={remaining ?? 0}
                          precision={model.precision}
                          currency={model.fileCurrency}
                        />{" "}
                        unspent in {monthLabel(selectedMonth)}
                      </>
                    )}
                  </>
                )}
              </p>
            </>
          ) : (
            <p class="muted">
              No budget set. Spending in {monthLabel(selectedMonth)}:{" "}
              <Money
                minor={spent}
                precision={model.precision}
                currency={model.fileCurrency}
              />
              .
            </p>
          )}
        </div>

        <div class="detail-panel detail-panel-wide">
          <span class="eyebrow">
            Balance through {monthLabel(selectedMonth)}
          </span>
          <Sparkline
            series={series}
            precision={model.precision}
            currency={model.fileCurrency}
          />
        </div>

        <div class="detail-panel">
          <span class="eyebrow">This month</span>
          <dl class="mini-ledger">
            <div>
              <dt>Allocated</dt>
              <dd>
                <Money
                  minor={row?.allocated ?? 0}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </dd>
            </div>
            <div>
              <dt>Moved in</dt>
              <dd>
                <Money
                  minor={row?.movedIn ?? 0}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </dd>
            </div>
            <div>
              <dt>Moved out</dt>
              <dd>
                <Money
                  minor={row?.movedOut ?? 0}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </dd>
            </div>
            <div>
              <dt>Deallocated</dt>
              <dd>
                <Money
                  minor={row?.deallocated ?? 0}
                  precision={model.precision}
                  currency={model.fileCurrency}
                />
              </dd>
            </div>
          </dl>
        </div>

        <div class="detail-panel">
          <span class="eyebrow">
            {envelope.names.length > 1
              ? "Names and definitions"
              : "Definitions"}
          </span>
          {envelope.names.length > 1 ? (
            <ul class="definition-list name-history">
              {envelope.names.map((era) => (
                <li key={`${era.name}-${era.from}`}>
                  <span class="mono">{era.from}</span>
                  <span>
                    named <strong>{displayName(era.name)}</strong>
                    {era.to ? ` until ${era.to}` : " from here on"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <ul class="definition-list">
            {envelope.lifetime.definitions.map((definition) => (
              <li key={`${definition.date}-${definition.line}`}>
                <span class="mono">{definition.date}</span>
                <span>
                  {definition.props.budget !== undefined ? (
                    <>
                      budget{" "}
                      {formatMoney(
                        definition.props.budget,
                        model.precision,
                        model.fileCurrency,
                      )}
                    </>
                  ) : (
                    "properties updated"
                  )}
                  {definition.props.note ? ` · ${definition.props.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <h3 class="section-heading">Recent records</h3>
      {events.length === 0 ? (
        <p class="muted">Nothing recorded for this envelope yet.</p>
      ) : (
        <ul class="mini-events">
          {events.map((event) => (
            <li key={`${event.line}-${event.verb}`}>
              <button
                type="button"
                class="mini-event"
                onClick={() =>
                  (dialog.value = {
                    type: "transaction",
                    lineIndex: event.line,
                  })
                }
              >
                <span class="mono">{event.date}</span>
                <span class={`verb-tag verb-${event.verb}`}>
                  {VERB_LABELS[event.verb] ?? event.verb}
                </span>
                {event.verb === "move" ? (
                  <span class="activity-target">
                    <EnvelopeChip name={event.from} />{" "}
                    <span class="muted">→</span>{" "}
                    <EnvelopeChip name={event.to} />
                  </span>
                ) : (
                  <span class="mini-event-detail">
                    {event.merchant || event.note || ""}
                  </span>
                )}
                <span
                  class={`activity-amount ${event.verb === "spend" || event.verb === "deallocate" ? "is-out" : "is-in"}`}
                >
                  {event.verb === "spend" || event.verb === "deallocate"
                    ? "−"
                    : "+"}
                  <Money
                    minor={event.amount}
                    precision={event.precision}
                    currency={event.currency}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
