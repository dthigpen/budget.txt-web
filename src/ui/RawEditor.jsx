import { useEffect, useRef, useState } from "preact/hooks";
import { sortRecords } from "../docText.js";
import { dateLabel } from "../dates.js";
import {
  announce,
  currentContent,
  currentKey,
  currentModel,
  setContent,
  undoLast,
} from "../store.js";
import { displayName } from "./bits.jsx";

export function RawEditor() {
  const content = currentContent.value;
  const model = currentModel.value;
  const [text, setText] = useState(content);
  const [dirty, setDirty] = useState(false);
  const textareaRef = useRef(null);
  const lastKey = useRef(currentKey.value);

  useEffect(() => {
    if (lastKey.current !== currentKey.value) {
      lastKey.current = currentKey.value;
      setText(content);
      setDirty(false);
      return;
    }
    if (!dirty) setText(content);
  }, [content, currentKey.value, dirty]);

  function save() {
    const changed = setContent(currentKey.value, text, {
      label: "Edited the file directly",
    });
    setDirty(false);
    announce(changed ? "File saved." : "No changes to save.", {
      kind: changed ? "success" : "info",
      timeout: 3000,
    });
  }

  function selectLine(lineIndex) {
    const element = textareaRef.current;
    if (!element) return;
    const lines = text.split("\n");
    let offset = 0;
    for (let index = 0; index < lineIndex && index < lines.length; index += 1) {
      offset += lines[index].length + 1;
    }
    element.focus();
    element.setSelectionRange(offset, offset + (lines[lineIndex]?.length ?? 0));
    const lineHeight = 18;
    element.scrollTop = Math.max(
      0,
      lineIndex * lineHeight - element.clientHeight / 2,
    );
  }

  const issues = [...model.issues].sort(
    (a, b) =>
      Number(b.severity === "error") - Number(a.severity === "error") ||
      (a.line ?? 0) - (b.line ?? 0),
  );

  return (
    <section class="raw-view" aria-label="File text">
      <div class="raw-toolbar">
        <div>
          <h2>The file</h2>
          <p class="muted">
            {model.nodes.filter((node) => node.kind === "record").length}{" "}
            records · {model.envelopes.length} envelopes · as of{" "}
            {dateLabel(model.today)}
          </p>
        </div>
        <div class="toolbar-actions">
          <button
            type="button"
            class="button button-quiet"
            onClick={() => {
              setText(sortRecords(text));
              setDirty(true);
            }}
          >
            Sort by date
          </button>
          <button
            type="button"
            class="button button-quiet"
            disabled={!dirty}
            onClick={() => {
              setText(content);
              setDirty(false);
            }}
          >
            Revert
          </button>
          <button
            type="button"
            class="button button-primary"
            disabled={!dirty}
            onClick={save}
          >
            Save
          </button>
        </div>
      </div>

      <div class="raw-layout">
        <div class="raw-editor-wrap">
          <label class="visually-hidden" for="raw-editor">
            budget.txt contents
          </label>
          <textarea
            id="raw-editor"
            ref={textareaRef}
            class="raw-editor"
            value={text}
            spellcheck={false}
            onInput={(event) => {
              setText(event.currentTarget.value);
              setDirty(event.currentTarget.value !== content);
            }}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "s") {
                event.preventDefault();
                save();
              }
            }}
          />
        </div>

        <aside class="validation-panel">
          <h3>
            Validation{" "}
            {issues.length === 0 ? (
              <span class="badge badge-ok">clean</span>
            ) : (
              <span class="badge badge-warn">{issues.length}</span>
            )}
          </h3>
          {issues.length === 0 ? (
            <p class="muted">
              Every line parses and resolves. Balances are derived from the
              records.
            </p>
          ) : (
            <ul class="issue-list">
              {issues.map((issue, index) => (
                <li
                  key={`${issue.code}-${issue.line}-${index}`}
                  class={`issue issue-${issue.severity}`}
                >
                  <button
                    type="button"
                    class="issue-target"
                    onClick={() => issue.line != null && selectLine(issue.line)}
                  >
                    <span class="issue-line">
                      {issue.line == null ? "file" : `line ${issue.line + 1}`}
                    </span>
                    <span class="issue-message">{issue.message}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h3>Envelopes</h3>
          <ul class="raw-envelope-list">
            {model.envelopes.map((envelope) => (
              <li key={envelope.name}>
                <span>{displayName(envelope.name)}</span>
                <span
                  class={`mono${envelope.available < 0 ? " text-alert" : ""}`}
                >
                  {envelope.available < 0 ? "over" : "ok"}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            class="button button-quiet small"
            onClick={undoLast}
          >
            Undo last change
          </button>
        </aside>
      </div>
    </section>
  );
}
