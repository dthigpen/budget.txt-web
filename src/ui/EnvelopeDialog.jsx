import { useState } from "preact/hooks";
import { nameIssue } from "../budgetTxt.js";
import { formatAmount, parseLooseAmount } from "../money.js";
import {
  announce,
  closeEnvelope,
  currentModel,
  defineEnvelope,
  dialog,
  editCurrent,
  envelopeNames,
} from "../store.js";
import { serializeNode, createRecord } from "../budgetTxt.js";
import { appendLine } from "../docText.js";
import { Field, Modal, Money, displayName } from "./bits.jsx";

export function EnvelopeDialog({ payload }) {
  const model = currentModel.value;
  const editing = payload.name ? model.envelopeByName.get(payload.name) : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [budget, setBudget] = useState(() =>
    editing?.budget != null
      ? formatAmount(editing.budget, model.precision)
      : "",
  );
  const [note, setNote] = useState(editing?.note ?? "");
  const [clearBudget, setClearBudget] = useState(false);
  const [clearNote, setClearNote] = useState(false);
  const [accumulates, setAccumulates] = useState(Boolean(editing?.accumulates));
  const [alsoAllocate, setAlsoAllocate] = useState(!editing);
  const [allocateAmount, setAllocateAmount] = useState(
    editing?.budget != null
      ? formatAmount(editing.budget, model.precision)
      : "",
  );
  const [error, setError] = useState("");
  const [closeStep, setCloseStep] = useState(false);
  const [deallocateRemaining, setDeallocateRemaining] = useState(true);

  const isNew = !editing;

  function save(event) {
    event?.preventDefault();
    // The name field is prefilled when editing, so a change here is a rename.
    const targetName = name.trim();
    if (!targetName) {
      setError("Give the envelope a name.");
      return;
    }
    const problem = nameIssue(targetName);
    if (problem?.severity === "error") {
      setError(problem.message);
      return;
    }
    if (isNew && envelopeNames.value.includes(targetName)) {
      setError(`An active envelope called "${targetName}" already exists.`);
      return;
    }
    if (editing && targetName !== editing.name) {
      if (!editing.active) {
        setError(
          "A closed envelope cannot be renamed; define a new envelope instead.",
        );
        return;
      }
      if (envelopeNames.value.includes(targetName)) {
        setError(`An active envelope called "${targetName}" already exists.`);
        return;
      }
      if (model.usedNames.has(targetName)) {
        setError(
          `"${targetName}" was used before; a rename cannot reuse a name, so one name never means two envelopes.`,
        );
        return;
      }
    }

    const parsedBudget =
      clearBudget || budget.trim() === ""
        ? { ok: true, minor: null }
        : parseLooseAmount(budget, {
            precision: model.precision,
            allowNegative: false,
          });
    if (!parsedBudget.ok) {
      setError(`Budget: ${parsedBudget.reason}`);
      return;
    }

    if (editing) {
      const changes = {};
      if (clearBudget && editing.budget !== null) {
        changes.clearBudget = true;
      } else if (
        !clearBudget &&
        parsedBudget.minor !== null &&
        parsedBudget.minor !== editing.budget
      ) {
        changes.budgetMinor = parsedBudget.minor;
      }
      if (clearNote && editing.note) changes.clearNote = true;
      else if (!clearNote && note !== editing.note) changes.note = note;
      if (accumulates !== Boolean(editing.accumulates)) {
        changes.accumulates = accumulates;
      }
      if (targetName !== editing.name) changes.formerly = editing.name;
      if (Object.keys(changes).length === 0) {
        dialog.value = null;
        return;
      }
      defineEnvelope(targetName, changes);
      announce(
        changes.formerly
          ? `${displayName(editing.name)} renamed to ${displayName(targetName)} from ${model.today}.`
          : `${displayName(editing.name)} updated from ${model.today}.`,
        {
          kind: "success",
          timeout: 4000,
          action: { label: "Undo", type: "undo" },
        },
      );
      dialog.value = null;
      return;
    }

    // New envelope: definition line, plus an optional first allocation.
    const lines = [
      serializeNode(
        createRecord({
          date: model.today,
          verb: "envelope",
          values: {
            envelope: targetName,
            ...(parsedBudget.minor !== null
              ? { budget: formatAmount(parsedBudget.minor, model.precision) }
              : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
            ...(accumulates ? { accumulates: "true" } : {}),
          },
        }),
      ),
    ];

    if (alsoAllocate && allocateAmount.trim() !== "") {
      const parsedAllocation = parseLooseAmount(allocateAmount, {
        precision: model.precision,
        allowNegative: false,
      });
      if (!parsedAllocation.ok) {
        setError(`Allocation: ${parsedAllocation.reason}`);
        return;
      }
      if (parsedAllocation.minor > 0) {
        lines.push(
          serializeNode(
            createRecord({
              date: model.today,
              verb: "allocate",
              values: {
                amount: formatAmount(parsedAllocation.minor, model.precision),
                envelope: targetName,
              },
            }),
          ),
        );
      }
    }

    editCurrent(
      (content) =>
        lines.reduce((current, line) => appendLine(current, line), content),
      `Created envelope ${targetName}`,
    );
    announce(`${displayName(targetName)} created.`, {
      kind: "success",
      timeout: 5000,
      action: { label: "Undo", type: "undo" },
    });
    dialog.value = null;
  }

  if (closeStep && editing) {
    const remaining = editing.available;
    return (
      <Modal
        title={`Close ${displayName(editing.name)}?`}
        subtitle="Closing ends this lifetime; history stays in the file"
        onClose={() => (dialog.value = null)}
        footer={
          <>
            <span class="footer-spacer" />
            <button
              type="button"
              class="button button-quiet"
              onClick={() => setCloseStep(false)}
            >
              Back
            </button>
            <button
              type="button"
              class="button button-danger"
              onClick={() => {
                closeEnvelope(editing.name, {
                  deallocateRemaining: deallocateRemaining && remaining > 0,
                });
                announce(`${displayName(editing.name)} closed.`, {
                  kind: "info",
                  timeout: 5000,
                  action: { label: "Undo", type: "undo" },
                });
                dialog.value = null;
              }}
            >
              Close envelope
            </button>
          </>
        }
      >
        <p>
          The format requires an envelope to hold a zero balance when it closes,
          so money left in it has to leave the budget first.
        </p>
        {remaining > 0 ? (
          <label class="toggle">
            <input
              type="checkbox"
              checked={deallocateRemaining}
              onChange={(event) =>
                setDeallocateRemaining(event.currentTarget.checked)
              }
            />
            <span>
              Return the remaining{" "}
              <Money
                minor={remaining}
                precision={model.precision}
                currency={model.fileCurrency}
              />{" "}
              to outside the budget (deallocate it)
            </span>
          </label>
        ) : remaining < 0 ? (
          <p class="form-error">
            This envelope is negative by{" "}
            <Money
              minor={-remaining}
              precision={model.precision}
              currency={model.fileCurrency}
            />
            . Cover the overspending with a move or allocation before closing.
          </p>
        ) : (
          <p class="muted">The balance is already zero.</p>
        )}
        <p class="muted">
          A later <code>envelope {editing.name}</code> line starts a fresh
          lifetime with no inherited properties.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title={editing ? `Edit ${displayName(editing.name)}` : "New envelope"}
      subtitle={
        editing
          ? "Changes apply from today; earlier months keep their values"
          : "Envelopes are defined by name and hold a budget and a balance"
      }
      onClose={() => (dialog.value = null)}
      footer={
        <>
          {editing ? (
            <button
              type="button"
              class="button button-quiet"
              onClick={() => setCloseStep(true)}
            >
              Close envelope…
            </button>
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
            form="envelope-form"
            class="button button-primary"
          >
            {editing ? "Save changes" : "Create envelope"}
          </button>
        </>
      }
    >
      <form id="envelope-form" class="form-grid" onSubmit={save}>
        <Field
          label="Name"
          hint={
            editing?.active
              ? "Renaming writes one definition line; the balance, properties and history stay with the envelope."
              : "Lowercase words joined by hyphens, for example car-repairs"
          }
        >
          <input
            type="text"
            value={name}
            disabled={Boolean(editing) && !editing?.active}
            placeholder="groceries"
            spellcheck={false}
            onInput={(event) => {
              setName(event.currentTarget.value);
              setError("");
            }}
          />
        </Field>

        <Field
          label={`Budget (${model.fileCurrency || "no currency"})`}
          hint="The file gives a budget no period, so this app compares it against the window you pick (a calendar month for now). A budget never moves money by itself."
        >
          <input
            type="text"
            inputmode="decimal"
            value={budget}
            placeholder="optional"
            onInput={(event) => {
              setBudget(event.currentTarget.value);
              if (isNew) setAllocateAmount(event.currentTarget.value);
              setError("");
            }}
          />
        </Field>

        <Field
          label="Budget type"
          hint="A spending budget is compared against the window shown; a fund accumulates, so its balance is compared against the budget instead."
        >
          <select
            value={accumulates ? "true" : "false"}
            onChange={(event) =>
              setAccumulates(event.currentTarget.value === "true")
            }
          >
            <option value="false">
              Spending budget (compared in the window)
            </option>
            <option value="true">
              Cumulative fund (compared against the balance)
            </option>
          </select>
        </Field>

        {editing?.period ? (
          <p class="form-error">
            This file also declares <code>period={editing.period}</code>, which
            is reserved for the period extension. It is kept as written and not
            applied; the comparison shown is monthly.
          </p>
        ) : null}

        <Field label="Note" hint="Optional; stored in the definition">
          <input
            type="text"
            value={note}
            placeholder="What this envelope is for"
            onInput={(event) => setNote(event.currentTarget.value)}
          />
        </Field>

        {editing ? (
          <>
            <label class="toggle">
              <input
                type="checkbox"
                checked={clearBudget}
                onChange={(event) =>
                  setClearBudget(event.currentTarget.checked)
                }
              />
              <span>
                Remove the budget (writes <code>budget=none</code>)
              </span>
            </label>
            <label class="toggle">
              <input
                type="checkbox"
                checked={clearNote}
                onChange={(event) => setClearNote(event.currentTarget.checked)}
              />
              <span>
                Clear the note (writes <code>note=none</code>)
              </span>
            </label>
          </>
        ) : null}

        {isNew ? (
          <>
            <label class="toggle">
              <input
                type="checkbox"
                checked={alsoAllocate}
                onChange={(event) =>
                  setAlsoAllocate(event.currentTarget.checked)
                }
              />
              <span>Also put money in it now</span>
            </label>
            {alsoAllocate ? (
              <Field
                label="Allocate now"
                hint="Creates a separate allocate record"
              >
                <input
                  type="text"
                  inputmode="decimal"
                  value={allocateAmount}
                  placeholder="0.00"
                  onInput={(event) => {
                    setAllocateAmount(event.currentTarget.value);
                    setError("");
                  }}
                />
              </Field>
            ) : null}
          </>
        ) : (
          <div class="envelope-facts">
            <div>
              <span class="field-label">Available now</span>
              <Money
                minor={editing.available}
                precision={model.precision}
                currency={model.fileCurrency}
                className={editing.available < 0 ? "text-alert" : ""}
              />
            </div>
            <div>
              <span class="field-label">Defined</span>
              <span>{editing.startDate}</span>
            </div>
            <div>
              <span class="field-label">Records</span>
              <span>{editing.eventCount}</span>
            </div>
          </div>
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
