import { useMemo, useState } from "preact/hooks";
import { friendlyDate, monthLabel } from "../dates.js";
import { formatMoney } from "../money.js";
import { announce, currentModel, dialog, removeRecord } from "../store.js";
import { EmptyState, EnvelopeChip, Money, displayName } from "./bits.jsx";

/** The rename that happened after a record was written, if any. */
function renameAfter(model, name, date) {
  if (!name) return null;
  return (
    (model.renames ?? []).find(
      (entry) => entry.from === name && entry.date > date,
    ) ?? null
  );
}

const VERB_LABELS = {
  spend: "Spent",
  allocate: "Allocated",
  move: "Moved",
  deallocate: "Removed",
};

export function ActivityView() {
  const model = currentModel.value;
  const [period, setPeriod] = useState(model.month.month);
  const [envelopeFilter, setEnvelopeFilter] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [search, setSearch] = useState("");

  const months = useMemo(() => {
    const seen = new Set(model.transactions.map((event) => event.month));
    seen.add(model.month.month);
    return [...seen].sort().reverse();
  }, [model.transactions, model.month.month]);

  const accounts = useMemo(() => {
    const seen = new Set(
      model.transactions.map((event) => event.account).filter(Boolean),
    );
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [model.transactions]);

  const moneyEvents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return [...model.transactions]
      .filter((event) => {
        if (period !== "all" && event.month !== period) return false;
        if (envelopeFilter) {
          const touches =
            event.envelope === envelopeFilter ||
            event.from === envelopeFilter ||
            event.to === envelopeFilter;
          if (!touches) return false;
        }
        if (accountFilter && event.account !== accountFilter) return false;
        if (needle) {
          const haystack = [
            event.envelope,
            event.from,
            event.to,
            event.merchant,
            event.note,
            event.account,
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) =>
        a.date < b.date ? 1 : a.date > b.date ? -1 : b.line - a.line,
      );
  }, [model.transactions, period, envelopeFilter, accountFilter, search]);

  const notes = useMemo(() => {
    // A note has no envelope or account, so those filters exclude it by design.
    if (envelopeFilter || accountFilter) return [];
    const needle = search.trim().toLowerCase();
    return (model.notes ?? []).filter((note) => {
      if (period !== "all" && note.month !== period) return false;
      if (needle && !note.text.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [model.notes, period, envelopeFilter, accountFilter, search]);

  const entries = useMemo(
    () =>
      [...moneyEvents, ...notes].sort((a, b) =>
        a.date < b.date ? 1 : a.date > b.date ? -1 : b.line - a.line,
      ),
    [moneyEvents, notes],
  );

  const grouped = useMemo(() => {
    const groups = [];
    for (const entry of entries) {
      const last = groups[groups.length - 1];
      if (last && last.date === entry.date) last.entries.push(entry);
      else groups.push({ date: entry.date, entries: [entry] });
    }
    return groups;
  }, [entries]);

  const totals = useMemo(() => {
    const result = { spend: 0, allocate: 0, deallocate: 0, net: 0 };
    for (const event of moneyEvents) {
      if (event.verb === "spend") result.spend += event.amount;
      else if (event.verb === "allocate") result.allocate += event.amount;
      else if (event.verb === "deallocate") result.deallocate += event.amount;
      const delta = event.deltas.reduce((sum, entry) => sum + entry.minor, 0);
      result.net += delta;
    }
    return result;
  }, [moneyEvents]);

  function removeEvent(event) {
    removeRecord(
      event.line,
      `Removed ${VERB_LABELS[event.verb]?.toLowerCase() ?? "event"}`,
    );
    announce(
      `Removed ${formatMoney(event.amount, event.precision, event.currency)} ${
        event.envelope || `${event.from} → ${event.to}`
      }.`,
      { kind: "info", timeout: 6000, action: { label: "Undo", type: "undo" } },
    );
  }

  /** Net change to envelopes in a day, ignoring internal moves and notes. */
  function dayNet(entriesInDay) {
    return entriesInDay.reduce(
      (sum, entry) =>
        entry.kind === "note" || entry.verb === "move"
          ? sum
          : sum + entry.deltas.reduce((total, delta) => total + delta.minor, 0),
      0,
    );
  }

  return (
    <section class="activity-view" aria-label="Activity">
      <div class="filter-bar">
        <label class="filter">
          <span class="visually-hidden">Period</span>
          <select
            value={period}
            onChange={(event) => setPeriod(event.currentTarget.value)}
          >
            {months.map((monthOption) => (
              <option key={monthOption} value={monthOption}>
                {monthLabel(monthOption)}
              </option>
            ))}
            <option value="all">All time</option>
          </select>
        </label>

        <label class="filter">
          <span class="visually-hidden">Envelope</span>
          <select
            value={envelopeFilter}
            onChange={(event) => setEnvelopeFilter(event.currentTarget.value)}
          >
            <option value="">All envelopes</option>
            {model.envelopes.map((envelope) => (
              <option key={envelope.name} value={envelope.name}>
                {displayName(envelope.name)}
                {envelope.active ? "" : " (closed)"}
              </option>
            ))}
          </select>
        </label>

        <label class="filter">
          <span class="visually-hidden">Account</span>
          <select
            value={accountFilter}
            onChange={(event) => setAccountFilter(event.currentTarget.value)}
          >
            <option value="">All accounts</option>
            {accounts.map((account) => (
              <option key={account} value={account}>
                {account}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          class="button button-secondary small filter-add-note"
          onClick={() => (dialog.value = { type: "note" })}
        >
          Add note
        </button>

        <label class="filter filter-search">
          <span class="visually-hidden">Search transactions</span>
          <input
            type="search"
            placeholder="Search merchant, note, account"
            value={search}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
      </div>

      {model.transactions.length === 0 && (model.notes ?? []).length === 0 ? (
        <EmptyState title="Nothing recorded yet">
          <p>
            Record spending with the quick entry bar above, for example{" "}
            <code>42.18 groceries @visa</code>.
          </p>
        </EmptyState>
      ) : grouped.length === 0 ? (
        <EmptyState title="No matching transactions">
          <p>Adjust the filters or record something new.</p>
        </EmptyState>
      ) : (
        <div class="activity-list">
          {grouped.map((group) => (
            <div class="activity-day" key={group.date}>
              <div class="activity-date">
                <span>{friendlyDate(group.date, model.today)}</span>
                {group.entries.some((entry) => entry.kind !== "note") ? (
                  <span class="activity-date-total">
                    <Money
                      minor={dayNet(group.entries)}
                      precision={model.precision}
                      currency={model.fileCurrency}
                      signed="positive"
                    />
                  </span>
                ) : null}
              </div>
              {group.entries.map((entry) =>
                entry.kind === "note" ? (
                  <article
                    class="activity-row activity-row-note"
                    key={`note-${entry.line}`}
                  >
                    <div class="activity-row-main">
                      <span class="verb-tag verb-note">Note</span>
                      <span class="activity-note-text">{entry.text}</span>
                    </div>
                    <div class="activity-row-side">
                      <button
                        type="button"
                        class="icon-button"
                        title="Edit note"
                        onClick={() =>
                          (dialog.value = {
                            type: "note",
                            lineIndex: entry.line,
                          })
                        }
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        class="icon-button danger"
                        title="Delete note"
                        onClick={() => {
                          removeRecord(entry.line, "Deleted a note");
                          announce("Note deleted.", {
                            kind: "info",
                            timeout: 6000,
                            action: { type: "undo", label: "Undo" },
                          });
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </article>
                ) : (
                  <article
                    class="activity-row"
                    key={`${entry.line}-${entry.verb}`}
                  >
                    <div class="activity-row-main">
                      <span class={`verb-tag verb-${entry.verb}`}>
                        {VERB_LABELS[entry.verb] ?? entry.verb}
                      </span>
                      {entry.verb === "move" ? (
                        <span class="activity-target">
                          <EnvelopeChip name={entry.from} />{" "}
                          <span class="muted">→</span>{" "}
                          <EnvelopeChip name={entry.to} />
                        </span>
                      ) : (
                        <EnvelopeChip name={entry.envelope} />
                      )}
                      {entry.merchant || entry.note ? (
                        <span class="activity-detail">
                          {entry.merchant || entry.note}
                        </span>
                      ) : null}
                      {entry.merchant && entry.note ? (
                        <span class="activity-note">{entry.note}</span>
                      ) : null}
                      {entry.account ? (
                        <span class="account-tag">@{entry.account}</span>
                      ) : null}
                      {renameAfter(model, entry.envelope, entry.date) ? (
                        <span
                          class="rename-tag"
                          title={`This envelope was renamed on ${
                            renameAfter(model, entry.envelope, entry.date).date
                          }; the record keeps the name it was written with.`}
                        >
                          →{" "}
                          {displayName(
                            renameAfter(model, entry.envelope, entry.date).to,
                          )}
                        </span>
                      ) : null}
                    </div>
                    <div class="activity-row-side">
                      <span
                        class={`activity-amount ${
                          entry.verb === "move"
                            ? "is-move"
                            : entry.verb === "spend" ||
                                entry.verb === "deallocate"
                              ? "is-out"
                              : "is-in"
                        }`}
                      >
                        {entry.verb === "move"
                          ? ""
                          : entry.verb === "spend" ||
                              entry.verb === "deallocate"
                            ? "−"
                            : "+"}
                        <Money
                          minor={entry.amount}
                          precision={entry.precision}
                          currency={entry.currency}
                        />
                      </span>
                      <button
                        type="button"
                        class="icon-button"
                        title="Edit transaction"
                        onClick={() =>
                          (dialog.value = {
                            type: "transaction",
                            lineIndex: entry.line,
                          })
                        }
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        class="icon-button danger"
                        title="Delete transaction"
                        onClick={() => removeEvent(entry)}
                      >
                        ×
                      </button>
                    </div>
                  </article>
                ),
              )}
            </div>
          ))}

          <div class="activity-totals">
            <span>
              Out{" "}
              <Money
                minor={totals.spend + totals.deallocate}
                precision={model.precision}
                currency={model.fileCurrency}
              />
            </span>
            <span>
              In{" "}
              <Money
                minor={totals.allocate}
                precision={model.precision}
                currency={model.fileCurrency}
              />
            </span>
            <span>
              Net{" "}
              <Money
                minor={totals.net}
                precision={model.precision}
                currency={model.fileCurrency}
                signed="positive"
              />
            </span>
            <span class="muted">
              {entries.length} record{entries.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
