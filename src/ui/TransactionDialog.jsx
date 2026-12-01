import { useMemo, useState } from "preact/hooks";
import { VERBS, createRecord, parseLine, serializeNode } from "../budgetTxt.js";
import { formatAmount, parseLooseAmount } from "../money.js";
import { accountOptions, merchantOptions } from "../model.js";
import {
  addRecord,
  announce,
  currentModel,
  dialog,
  documentOperationLabel,
  removeRecord,
  settings,
  updateRecord,
} from "../store.js";
import { Field, Modal, displayName } from "./bits.jsx";

const EDITABLE_VERBS = [
  "spend",
  "assign",
  "unassign",
  "move",
  "allocate",
  "deallocate",
];

/** Verbs that act on the budget boundary: no envelope field. */
const BOUNDARY_VERBS = new Set(["allocate", "deallocate"]);

export function TransactionDialog({ payload }) {
  const model = currentModel.value;
  const existing =
    payload.lineIndex !== undefined ? model.nodes[payload.lineIndex] : null;
  const existingIsRecord = existing?.kind === "record";

  const draft = payload.draft ?? null;
  const initialVerb = existingIsRecord
    ? existing.verb
    : (draft?.verb ?? payload.verb ?? "spend");

  const [verb, setVerb] = useState(
    EDITABLE_VERBS.includes(initialVerb) ? initialVerb : "spend",
  );
  const [date, setDate] = useState(
    existingIsRecord ? existing.date : (draft?.date ?? model.today),
  );
  const [amount, setAmount] = useState(() => {
    if (existingIsRecord) {
      const node = existing;
      const value = node.positionals.find(
        (entry) => entry.name === "amount",
      )?.value;
      return value ?? "";
    }
    return draft?.values?.amount ?? "";
  });
  const [envelope, setEnvelope] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.positionals.find((entry) => entry.name === "envelope")
          ?.value ?? ""
      );
    }
    return draft?.values?.envelope ?? "";
  });
  const [from, setFrom] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.positionals.find((entry) => entry.name === "from")?.value ?? ""
      );
    }
    return draft?.values?.from ?? "";
  });
  const [to, setTo] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.positionals.find((entry) => entry.name === "to")?.value ?? ""
      );
    }
    return draft?.values?.to ?? "";
  });
  const [account, setAccount] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.keywords.find((entry) => entry.key === "account")?.value ?? ""
      );
    }
    return draft?.values?.account ?? settings.value.defaultAccount ?? "";
  });
  const [merchant, setMerchant] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.keywords.find((entry) => entry.key === "merchant")?.value ?? ""
      );
    }
    return draft?.values?.merchant ?? "";
  });
  const [note, setNote] = useState(() => {
    if (existingIsRecord) {
      return (
        existing.keywords.find((entry) => entry.key === "note")?.value ?? ""
      );
    }
    return draft?.values?.note ?? "";
  });
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [raw, setRaw] = useState(() =>
    existingIsRecord ? serializeNode(existing) : "",
  );

  const envelopeOptions = useMemo(() => {
    const names = model.envelopes
      .filter((entry) => entry.active)
      .map((entry) => entry.name);
    for (const name of [envelope, from, to]) {
      if (name && !names.includes(name)) names.push(name);
    }
    return names;
  }, [model.envelopes, envelope, from, to]);

  const accounts = useMemo(() => accountOptions(model), [model]);
  const merchants = useMemo(() => merchantOptions(model), [model]);

  const [extras, setExtras] = useState(() => {
    if (!existingIsRecord) return [];
    return existing.keywords
      .filter(
        (keyword) =>
          !(VERBS[existing.verb]?.keywords ?? []).includes(keyword.key),
      )
      .map((keyword) => ({ ...keyword }));
  });

  const currency = model.fileCurrency;

  function buildNode() {
    if (!model.currencyReady) {
      return {
        error:
          "This file has no usable currency, so amounts cannot be validated. Set one in Files & settings → Budget options.",
      };
    }
    const parsed = parseLooseAmount(amount, {
      precision: model.precision,
      allowNegative: false,
    });
    if (!parsed.ok) {
      return { error: parsed.reason || "Enter an amount." };
    }
    if (parsed.minor < 0) return { error: "Enter a positive amount." };
    if (verb === "move") {
      if (!from || !to) return { error: "Choose both envelopes." };
      if (from === to) return { error: "Choose two different envelopes." };
    } else if (!BOUNDARY_VERBS.has(verb) && !envelope) {
      return { error: "Choose an envelope." };
    }

    const values = { amount: formatAmount(parsed.minor, model.precision) };
    if (verb === "move") {
      values.from = from;
      values.to = to;
    } else if (!BOUNDARY_VERBS.has(verb)) {
      values.envelope = envelope;
    }
    if (verb === "spend" && account.trim()) values.account = account.trim();
    if (verb === "spend" && merchant.trim()) values.merchant = merchant.trim();
    if (note.trim()) values.note = note.trim();
    if (existingIsRecord) {
      const existingCurrency = existing.keywords.find(
        (keyword) => keyword.key === "currency",
      );
      if (existingCurrency) values.currency = existingCurrency.value;
    }

    const child = createRecord({
      date,
      verb,
      values,
      extras: extras.map((keyword) => ({ ...keyword })),
    });
    return { node: child };
  }

  function save(event) {
    event?.preventDefault();
    let node;
    if (rawMode) {
      const parsedLine = parseLine(raw.trim(), 0);
      if (parsedLine.kind !== "record") {
        setError("The raw line is not a valid budget.txt record.");
        return;
      }
      if (parsedLine.issues.some((issue) => issue.severity === "error")) {
        setError(
          parsedLine.issues.find((issue) => issue.severity === "error").message,
        );
        return;
      }
      node = parsedLine;
    } else {
      const result = buildNode();
      if (result.error) {
        setError(result.error);
        return;
      }
      node = result.node;
    }

    if (payload.lineIndex !== undefined) {
      const label = documentOperationLabel(node.verb, {
        amount: node.positionals.find((entry) => entry.name === "amount")
          ?.value,
        envelope: node.positionals.find((entry) => entry.name === "envelope")
          ?.value,
        from: node.positionals.find((entry) => entry.name === "from")?.value,
        to: node.positionals.find((entry) => entry.name === "to")?.value,
      });
      updateRecord(payload.lineIndex, node, `Edited: ${label}`);
      announce("Transaction updated.", { kind: "success", timeout: 4000 });
    } else {
      addRecord(
        node,
        documentOperationLabel(node.verb, { ...nodeValues(node) }),
      );
      announce("Transaction recorded.", {
        kind: "success",
        timeout: 5000,
        action: { label: "Undo", type: "undo" },
      });
    }
    dialog.value = null;
  }

  function remove() {
    if (payload.lineIndex === undefined) return;
    removeRecord(payload.lineIndex, "Deleted a transaction");
    announce("Transaction deleted.", {
      kind: "info",
      timeout: 6000,
      action: { label: "Undo", type: "undo" },
    });
    dialog.value = null;
  }

  const preview = (() => {
    if (rawMode) return raw;
    const result = buildNode();
    return result.node ? serializeNode(result.node) : "";
  })();

  return (
    <Modal
      title={
        payload.lineIndex !== undefined ? "Edit transaction" : "New transaction"
      }
      subtitle="Saved as one budget.txt line"
      onClose={() => (dialog.value = null)}
      footer={
        <>
          {payload.lineIndex !== undefined ? (
            confirmDelete ? (
              <span class="footer-confirm">
                Delete this record?
                <button
                  type="button"
                  class="button button-danger"
                  onClick={remove}
                >
                  Delete
                </button>
                <button
                  type="button"
                  class="button button-quiet"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                class="button button-quiet danger"
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            )
          ) : null}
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
            form="transaction-form"
            class="button button-primary"
          >
            {payload.lineIndex !== undefined ? "Save" : "Record"}
          </button>
        </>
      }
    >
      <form id="transaction-form" class="form-grid" onSubmit={save}>
        <Field label="Kind">
          <select
            value={verb}
            onChange={(event) => {
              setVerb(event.currentTarget.value);
              setError("");
            }}
          >
            {EDITABLE_VERBS.map((name) => (
              <option key={name} value={name}>
                {VERBS[name].label}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Date">
          <input
            type="date"
            value={date}
            required
            onInput={(event) => setDate(event.currentTarget.value)}
          />
        </Field>

        {BOUNDARY_VERBS.has(verb) ? null : verb === "move" ? (
          <>
            <Field label="From envelope">
              <select
                value={from}
                required
                onChange={(event) => setFrom(event.currentTarget.value)}
              >
                <option value="">Choose…</option>
                {envelopeOptions.map((name) => (
                  <option key={name} value={name}>
                    {displayName(name)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="To envelope">
              <select
                value={to}
                required
                onChange={(event) => setTo(event.currentTarget.value)}
              >
                <option value="">Choose…</option>
                {envelopeOptions.map((name) => (
                  <option key={name} value={name}>
                    {displayName(name)}
                  </option>
                ))}
              </select>
            </Field>
          </>
        ) : (
          <Field label="Envelope">
            <select
              value={envelope}
              required
              onChange={(event) => setEnvelope(event.currentTarget.value)}
            >
              <option value="">Choose…</option>
              {envelopeOptions.map((name) => (
                <option key={name} value={name}>
                  {displayName(name)}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label={`Amount (${currency || "no currency"})`}>
          <input
            type="text"
            inputmode="decimal"
            value={amount}
            placeholder="0.00"
            required
            onInput={(event) => {
              setAmount(event.currentTarget.value);
              setError("");
            }}
          />
        </Field>

        {verb === "spend" ? (
          <>
            <Field label="Account" hint="Optional; used for spending reports">
              <input
                type="text"
                value={account}
                list="account-options"
                placeholder="visa, checking, cash…"
                onInput={(event) => setAccount(event.currentTarget.value)}
              />
              <datalist id="account-options">
                {accounts.map((entry) => (
                  <option key={entry.value} value={entry.value} />
                ))}
              </datalist>
            </Field>

            <Field label="Merchant" hint="Optional">
              <input
                type="text"
                value={merchant}
                list="merchant-options"
                placeholder="Whole Foods Market"
                onInput={(event) => setMerchant(event.currentTarget.value)}
              />
              <datalist id="merchant-options">
                {merchants.map((entry) => (
                  <option key={entry.value} value={entry.value} />
                ))}
              </datalist>
            </Field>
          </>
        ) : null}

        <Field label="Note" hint="Optional" id="transaction-note">
          <input
            type="text"
            value={note}
            placeholder="What was this for?"
            onInput={(event) => setNote(event.currentTarget.value)}
          />
        </Field>

        {extras.length > 0 ? (
          <div class="preserved-keywords">
            <span class="field-label">Preserved fields</span>
            <div class="keyword-list">
              {extras.map((keyword) => (
                <span class="keyword-chip" key={keyword.key}>
                  {keyword.key}={keyword.value}
                  <button
                    type="button"
                    class="chip-remove"
                    title="Remove this field"
                    onClick={() =>
                      setExtras((current) =>
                        current.filter((entry) => entry.key !== keyword.key),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <span class="field-hint">
              These were not written by this app and are kept unchanged.
            </span>
          </div>
        ) : null}

        <div class="form-extra">
          <label class="toggle">
            <input
              type="checkbox"
              checked={rawMode}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setRawMode(checked);
                if (checked) {
                  setRaw(preview || serializeNode(templateNode(date, verb)));
                }
                setError("");
              }}
            />
            <span>Edit the raw line</span>
          </label>
          {rawMode ? (
            <textarea
              class="raw-line"
              value={raw}
              rows={3}
              spellcheck={false}
              onInput={(event) => {
                setRaw(event.currentTarget.value);
                setError("");
              }}
            />
          ) : (
            <code class="line-preview">{preview || "…"}</code>
          )}
        </div>

        {error ? (
          <p class="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function nodeValues(node) {
  return {
    amount: node.positionals.find((entry) => entry.name === "amount")?.value,
    envelope: node.positionals.find((entry) => entry.name === "envelope")
      ?.value,
    from: node.positionals.find((entry) => entry.name === "from")?.value,
    to: node.positionals.find((entry) => entry.name === "to")?.value,
  };
}

function templateNode(date, verb) {
  const values = {};
  if (verb === "move") {
    values.from = "from-envelope";
    values.to = "to-envelope";
  } else {
    values.envelope = "envelope";
  }
  values.amount = "0";
  return createRecord({ date, verb, values });
}
