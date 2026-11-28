import { useState } from "preact/hooks";
import { createRecord, positionalValue } from "../budgetTxt.js";
import {
  addRecord,
  announce,
  currentModel,
  dialog,
  updateRecord,
} from "../store.js";
import { Field, Modal } from "./bits.jsx";

/**
 * A standalone `note` record: one line of prose about the budget as a whole.
 * The format consumes the rest of the line, so the editor stays single-line.
 */
export function NoteDialog({ payload = {} }) {
  const model = currentModel.value;
  const existing =
    payload.lineIndex !== undefined ? model.nodes[payload.lineIndex] : null;
  const [date, setDate] = useState(existing?.date ?? model.today);
  const [text, setText] = useState(
    existing ? positionalValue(existing, "text") : (payload.text ?? ""),
  );
  const [error, setError] = useState("");

  function save(event) {
    event?.preventDefault();
    const body = text.trim();
    if (!body) {
      setError("Write something first.");
      return;
    }
    const node = createRecord({ date, verb: "note", values: { text: body } });
    if (payload.lineIndex !== undefined) {
      updateRecord(payload.lineIndex, node, "Edited a note");
      announce("Note updated.", { kind: "success", timeout: 3000 });
    } else {
      addRecord(node, "Added a note");
      announce("Note recorded.", {
        kind: "success",
        timeout: 5000,
        action: { type: "undo", label: "Undo" },
      });
    }
    dialog.value = null;
  }

  return (
    <Modal
      title={payload.lineIndex !== undefined ? "Edit note" : "New note"}
      subtitle="One line; everything after `note` is the text"
      onClose={() => (dialog.value = null)}
      footer={
        <>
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
            form="note-form"
            class="button button-primary"
            disabled={!text.trim()}
          >
            {payload.lineIndex !== undefined ? "Save" : "Add note"}
          </button>
        </>
      }
    >
      <form id="note-form" class="form-grid" onSubmit={save}>
        <Field label="Date">
          <input
            type="date"
            value={date}
            required
            onInput={(event) => setDate(event.currentTarget.value)}
          />
        </Field>
        <Field
          label="Note"
          hint="Stored as literal text; quotes are ordinary characters"
        >
          <input
            type="text"
            value={text}
            placeholder="Paycheck cleared; funded the month"
            onInput={(event) => {
              setText(event.currentTarget.value);
              setError("");
            }}
          />
        </Field>
        {error ? (
          <p class="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
