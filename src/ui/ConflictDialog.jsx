import { useEffect, useMemo, useState } from "preact/hooks";
import {
  CHANGE_LABELS,
  createMergeRows,
  serializeMergeRows,
} from "../conflictMerge.js";
import { groupMergeRows, operationsForKey } from "../lineHistory.js";
import { parseFileKey } from "../localDocs.js";
import { readFile } from "../server.js";
import {
  announce,
  dialog,
  documents,
  lineHistory,
  pendingQueue,
  resolveConflict,
  settings,
} from "../store.js";
import { Modal } from "./bits.jsx";

export function ConflictDialog({ payload }) {
  const key = payload.key;
  const { base, path } = parseFileKey(key);
  const deviceContent = documents.value[key] ?? "";
  const queued = pendingQueue.value[key];
  const baseContent = queued?.baseContent ?? "";

  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [showUnchanged, setShowUnchanged] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const latest = await readFile(base, settings.value.token, path);
        if (cancelled) return;
        setSnapshot(latest);
        setRows(
          createMergeRows(baseContent, latest.content ?? "", deviceContent),
        );
      } catch (readError) {
        if (cancelled) return;
        setError(readError.message || String(readError));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base, path, deviceContent, baseContent, settings.value.token]);

  const operations = useMemo(
    () => operationsForKey(lineHistory.value, key),
    [key, lineHistory.value],
  );
  const items = useMemo(
    () => groupMergeRows(rows, operations),
    [rows, operations],
  );

  function toggle(rowId) {
    setRows((current) =>
      current.map((row) =>
        row.id === rowId ? { ...row, keep: !row.keep } : row,
      ),
    );
  }

  function toggleGroup(groupRows, keep) {
    const ids = new Set(groupRows.map((row) => row.id));
    setRows((current) =>
      current.map((row) => (ids.has(row.id) ? { ...row, keep } : row)),
    );
  }

  async function apply(choice) {
    setBusy(true);
    setError("");
    try {
      await resolveConflict(key, choice);
      announce(
        choice.use === "server"
          ? "Took the server copy."
          : choice.use === "device"
            ? "Kept this device's copy and queued it."
            : "Saved the merged copy and queued it.",
        { kind: "success", timeout: 5000 },
      );
      dialog.value = null;
    } catch (resolveError) {
      setError(resolveError.message || String(resolveError));
    } finally {
      setBusy(false);
    }
  }

  const changed = rows.filter((row) => row.change !== "unchanged");
  const unchanged = rows.filter((row) => row.change === "unchanged");

  return (
    <Modal
      title="Resolve a conflict"
      subtitle={`${path} changed on the server while this device had edits`}
      wide
      onClose={() => (dialog.value = null)}
      footer={
        <>
          <button
            type="button"
            class="button button-secondary"
            disabled={busy || !snapshot?.exists}
            onClick={() => apply({ use: "server" })}
          >
            Use the server copy
          </button>
          <button
            type="button"
            class="button button-secondary"
            disabled={busy || !snapshot}
            onClick={() => apply({ use: "device" })}
          >
            Keep this device's copy
          </button>
          <span class="footer-spacer" />
          <button
            type="button"
            class="button button-primary"
            disabled={busy || !snapshot?.exists}
            onClick={() =>
              apply({ use: "merge", content: serializeMergeRows(rows) })
            }
          >
            Save merged copy
          </button>
        </>
      }
    >
      {error ? (
        <p class="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {!snapshot && !error ? (
        <p class="muted">Fetching the server copy…</p>
      ) : null}

      {snapshot && !snapshot.exists ? (
        <p class="form-error">
          The file no longer exists on the server. Keeping this device's copy
          recreates it.
        </p>
      ) : null}

      {snapshot ? (
        <>
          <p class="muted">
            Changed lines are listed first. Unchanged lines are kept by default.
            Because lines have no identifiers, an edited record appears as a
            removal plus an addition, grouped where possible.
          </p>

          <div class="conflict-actions">
            <label class="toggle">
              <input
                type="checkbox"
                checked={showUnchanged}
                onChange={(event) =>
                  setShowUnchanged(event.currentTarget.checked)
                }
              />
              <span>Show {unchanged.length} unchanged lines</span>
            </label>
            <button
              type="button"
              class="button button-secondary small"
              onClick={() =>
                setRows((current) =>
                  current.map((row) => ({ ...row, keep: true })),
                )
              }
            >
              Keep everything
            </button>
            <button
              type="button"
              class="button button-secondary small"
              onClick={() =>
                setRows((current) =>
                  current.map((row) => ({ ...row, keep: false })),
                )
              }
            >
              Keep nothing
            </button>
          </div>

          <ul class="merge-list">
            {(showUnchanged ? rows : changed).map((row) => (
              <li key={row.id} class={`merge-row merge-${row.change}`}>
                <label class="merge-row-label">
                  <input
                    type="checkbox"
                    checked={row.keep}
                    onChange={() => toggle(row.id)}
                  />
                  <span class="merge-change">{CHANGE_LABELS[row.change]}</span>
                  <code class="merge-line">{row.line}</code>
                </label>
              </li>
            ))}
          </ul>

          {!showUnchanged && changed.length === 0 ? (
            <p class="muted">
              The two copies differ only in ordering or blank lines.
            </p>
          ) : null}

          {items.some((item) => item.type === "group") ? (
            <details class="merge-groups">
              <summary>Grouped edits</summary>
              <ul>
                {items
                  .filter((item) => item.type === "group")
                  .map((item) => (
                    <li key={item.id}>
                      <span class="merge-change">
                        {item.label || "One edit"}
                      </span>
                      <button
                        type="button"
                        class="button button-quiet small"
                        onClick={() => toggleGroup(item.rows, true)}
                      >
                        Keep all
                      </button>
                      <button
                        type="button"
                        class="button button-quiet small"
                        onClick={() => toggleGroup(item.rows, false)}
                      >
                        Drop all
                      </button>
                    </li>
                  ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
