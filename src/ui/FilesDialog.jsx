import { useMemo, useRef, useState } from "preact/hooks";
import { sampleBudget } from "../sampleBudget.js";
import {
  announce,
  createLocalFile,
  exportFileContent,
  currentKey,
  currentModel,
  deleteLocalFile,
  dialog,
  fileKind,
  importText,
  isSignedIn,
  listServerPaths,
  loadExampleBudget,
  localFiles,
  openServerPath,
  pendingQueue,
  remote,
  renameLocalFile,
  selectFile,
  serverEtags,
  serverFiles,
  settings,
  setFileOption,
  signIn,
  signOut,
  updateSettings,
} from "../store.js";
import { buildServerFileTree, countServerFiles } from "../serverFileTree.js";
import { parseFileKey } from "../localDocs.js";
import { currencyCodes, isKnownCurrency } from "../money.js";
import { Field, Modal } from "./bits.jsx";

export function FilesDialog({ payload = {} }) {
  const model = currentModel.value;
  const [tab, setTab] = useState(payload.tab ?? "files");
  const [newName, setNewName] = useState("");
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [serverSearch, setServerSearch] = useState("");
  const [pathInput, setPathInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState("");
  const [credentials, setCredentials] = useState({
    base: settings.value.base,
    username: settings.value.username,
    password: "",
  });
  const [currency, setCurrency] = useState(model.fileCurrency);
  const [currencyError, setCurrencyError] = useState("");
  const [defaultAccount, setDefaultAccount] = useState(
    settings.value.defaultAccount,
  );
  const fileInput = useRef(null);

  const tree = useMemo(
    () => buildServerFileTree(settings.value.knownFiles, serverSearch),
    [settings.value.knownFiles, serverSearch],
  );

  const queued = pendingQueue.value;

  function withBusy(task) {
    setBusy(true);
    setServerError("");
    return Promise.resolve()
      .then(task)
      .catch((error) => setServerError(error.message || String(error)))
      .finally(() => setBusy(false));
  }

  function exportCurrent() {
    exportFileContent();
  }

  async function handleImport(event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    const text = await file.text();
    importText(file.name, text);
    event.currentTarget.value = "";
  }

  return (
    <Modal
      title="Files & settings"
      subtitle="Everything is stored as plain text you can move anywhere"
      wide
      onClose={() => (dialog.value = null)}
      footer={
        <>
          <span class="footer-spacer" />
          <button
            type="button"
            class="button button-primary"
            onClick={() => (dialog.value = null)}
          >
            Done
          </button>
        </>
      }
    >
      <nav class="dialog-tabs" role="tablist">
        {[
          ["files", "Files"],
          ["server", "Server"],
          ["budget", "Budget options"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            class={`dialog-tab${tab === id ? " is-active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "files" ? (
        <div class="dialog-section">
          <h3>Local files</h3>
          <p class="muted">
            Saved in this browser. Export any file to keep a copy elsewhere.
          </p>
          <ul class="file-list">
            {localFiles.value.map((file) => (
              <li
                key={file.key}
                class={file.key === currentKey.value ? "is-current" : ""}
              >
                <button
                  type="button"
                  class="file-name"
                  onClick={() => selectFile(file.key)}
                >
                  {file.name}
                  {file.key === currentKey.value ? (
                    <span class="badge">open</span>
                  ) : null}
                </button>
                <span class="file-actions">
                  {renameTarget === file.name ? (
                    <input
                      type="text"
                      class="inline-input"
                      value={renameValue}
                      autoFocus
                      onInput={(event) =>
                        setRenameValue(event.currentTarget.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          renameLocalFile(file.name, renameValue);
                          setRenameTarget(null);
                        }
                        if (event.key === "Escape") setRenameTarget(null);
                      }}
                      onBlur={() => setRenameTarget(null)}
                    />
                  ) : (
                    <button
                      type="button"
                      class="button button-quiet small"
                      onClick={() => {
                        setRenameTarget(file.name);
                        setRenameValue(file.name);
                      }}
                    >
                      Rename
                    </button>
                  )}
                  {confirmDelete === file.name ? (
                    <>
                      <button
                        type="button"
                        class="button button-danger small"
                        onClick={() => {
                          deleteLocalFile(file.name);
                          setConfirmDelete(null);
                        }}
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        class="button button-quiet small"
                        onClick={() => setConfirmDelete(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : localFiles.value.length > 1 ? (
                    <button
                      type="button"
                      class="button button-quiet small danger"
                      onClick={() => setConfirmDelete(file.name)}
                    >
                      Delete
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>

          <div class="inline-form">
            <input
              type="text"
              value={newName}
              placeholder="new-budget.txt"
              onInput={(event) => setNewName(event.currentTarget.value)}
            />
            <button
              type="button"
              class="button button-secondary"
              onClick={() => {
                const key = createLocalFile(newName);
                if (key) setNewName("");
              }}
            >
              Create
            </button>
          </div>

          <div class="button-row">
            <button
              type="button"
              class="button button-secondary"
              onClick={exportCurrent}
            >
              Export current file
            </button>
            <button
              type="button"
              class="button button-secondary"
              onClick={() => fileInput.current?.click()}
            >
              Import a .txt file
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,text/plain"
              class="visually-hidden"
              onChange={handleImport}
            />
          </div>

          <details class="file-details">
            <summary>This file</summary>
            <dl class="mini-ledger">
              <div>
                <dt>Location</dt>
                <dd class="mono">
                  {fileKind.value === "server" ? "server" : "this browser"}
                </dd>
              </div>
              <div>
                <dt>Path</dt>
                <dd class="mono">{parseFileKey(currentKey.value).path}</dd>
              </div>
              <div>
                <dt>Lines</dt>
                <dd>{currentModel.value.nodes.length}</dd>
              </div>
              <div>
                <dt>Pending sync</dt>
                <dd>{queued[currentKey.value] ? "yes" : "no"}</dd>
              </div>
            </dl>
          </details>
        </div>
      ) : null}

      {tab === "server" ? (
        <div class="dialog-section">
          <h3>Plain File Server (optional)</h3>
          <p class="muted">
            Keep the same file on a server so several devices share it. Reads
            and writes use ETags; conflicting edits are never overwritten
            silently.
          </p>

          {!isSignedIn.value ? (
            <form
              class="form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                withBusy(async () => {
                  await signIn(
                    credentials.base,
                    credentials.username,
                    credentials.password,
                  );
                  setCredentials((current) => ({ ...current, password: "" }));
                  await listServerPaths();
                });
              }}
            >
              <Field label="Server URL">
                <input
                  type="url"
                  value={credentials.base}
                  placeholder="https://files.example.com/api"
                  onInput={(event) =>
                    setCredentials((current) => ({
                      ...current,
                      base: event.currentTarget.value,
                    }))
                  }
                />
              </Field>
              <Field label="Username">
                <input
                  type="text"
                  value={credentials.username}
                  autocomplete="username"
                  onInput={(event) =>
                    setCredentials((current) => ({
                      ...current,
                      username: event.currentTarget.value,
                    }))
                  }
                />
              </Field>
              <Field label="Password">
                <input
                  type="password"
                  value={credentials.password}
                  autocomplete="current-password"
                  onInput={(event) =>
                    setCredentials((current) => ({
                      ...current,
                      password: event.currentTarget.value,
                    }))
                  }
                />
              </Field>
              <div class="button-row">
                <button
                  type="submit"
                  class="button button-primary"
                  disabled={busy}
                >
                  {busy ? "Signing in…" : "Sign in"}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div class="server-status">
                <span class="status-dot" />
                <span>
                  Signed in as <strong>{settings.value.username}</strong> to{" "}
                  <span class="mono">{settings.value.base}</span>
                </span>
                <span class="footer-spacer" />
                <button
                  type="button"
                  class="button button-quiet small"
                  onClick={() => signOut()}
                >
                  Sign out
                </button>
              </div>

              <div class="inline-form">
                <input
                  type="search"
                  value={serverSearch}
                  placeholder="Search files"
                  onInput={(event) =>
                    setServerSearch(event.currentTarget.value)
                  }
                />
                <button
                  type="button"
                  class="button button-quiet"
                  disabled={busy}
                  onClick={() => withBusy(() => listServerPaths())}
                >
                  Refresh
                </button>
              </div>

              <p class="muted">
                {countServerFiles(tree)} file
                {countServerFiles(tree) === 1 ? "" : "s"} readable
              </p>
              <div class="server-tree">
                <ServerTree
                  nodes={tree}
                  busy={busy}
                  onOpen={(path) =>
                    withBusy(async () => {
                      await openServerPath(path);
                    })
                  }
                />
              </div>

              <div class="inline-form">
                <input
                  type="text"
                  value={pathInput}
                  placeholder="path/to/budget.txt"
                  onInput={(event) => setPathInput(event.currentTarget.value)}
                />
                <button
                  type="button"
                  class="button button-secondary"
                  disabled={busy || !pathInput.trim()}
                  onClick={() =>
                    withBusy(async () => {
                      await openServerPath(pathInput, { create: true });
                      setPathInput("");
                    })
                  }
                >
                  Open or create
                </button>
              </div>

              {serverFiles.value.length > 0 ? (
                <div>
                  <h4>Open from this device</h4>
                  <ul class="file-list">
                    {serverFiles.value.map((file) => (
                      <li
                        key={file.key}
                        class={
                          file.key === currentKey.value ? "is-current" : ""
                        }
                      >
                        <button
                          type="button"
                          class="file-name"
                          onClick={() => selectFile(file.key)}
                        >
                          <span class="mono">{file.path}</span>
                          {queued[file.key] ? (
                            <span class="badge badge-warn">pending</span>
                          ) : null}
                        </button>
                        <span class="file-actions muted mono">
                          {serverEtags.value[file.key] ? "cached" : "unsynced"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {serverError ? (
                <div class="form-error" role="alert">
                  <p>{serverError}</p>
                  <p class="muted">
                    If this is a browser-side failure, check mixed content
                    (HTTPS → HTTP), a self-signed certificate, CORS, or that the
                    server is reachable. The server must allow{" "}
                    <code>If-None-Match</code> and expose <code>ETag</code>.
                  </p>
                </div>
              ) : null}

              <p class="muted">
                Remote state: {remote.value.status}
                {remote.value.busy ? " · working" : ""}
              </p>
            </>
          )}
        </div>
      ) : null}

      {tab === "budget" ? (
        <div class="dialog-section">
          <h3>Budget options</h3>
          <p class="muted">
            Options live in the file as <code>!options</code> declarations, so
            they travel with it.
          </p>

          <form
            class="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const code = currency.trim().toUpperCase();
              if (!code) {
                setCurrencyError("Enter a currency code, for example USD.");
                return;
              }
              if (!isKnownCurrency(code)) {
                setCurrencyError(
                  `This app does not know "${code}", so it cannot validate amounts in it.`,
                );
                return;
              }
              setFileOption("currency", code);
              setCurrencyError("");
              announce(`Currency set to ${code}.`, {
                kind: "success",
                timeout: 3000,
              });
            }}
          >
            <Field
              label="Currency"
              hint="Used for precision and display; amounts stay plain decimals in the file"
            >
              <input
                type="text"
                value={currency}
                maxLength={3}
                placeholder="USD"
                list="currency-options"
                onInput={(event) => {
                  setCurrency(event.currentTarget.value);
                  setCurrencyError("");
                }}
              />
              <datalist id="currency-options">
                {currencyCodes().map((code) => (
                  <option key={code} value={code} />
                ))}
              </datalist>
            </Field>
            <p class="muted">
              {model.currencyStatus === "ok"
                ? `In use: ${model.fileCurrency} (${model.precision} decimal place${model.precision === 1 ? "" : "s"}).`
                : model.currencyStatus === "missing"
                  ? "No currency is declared, so amounts cannot be validated."
                  : `"${model.fileCurrency}" is not a currency this app knows; amounts use the file's own decimal scale.`}
            </p>
            {currencyError ? <p class="form-error">{currencyError}</p> : null}
            <div class="button-row">
              <button type="submit" class="button button-secondary">
                Save currency
              </button>
            </div>
          </form>

          <Field label="Default account for quick entry">
            <input
              type="text"
              value={defaultAccount}
              placeholder="visa"
              onInput={(event) => {
                setDefaultAccount(event.currentTarget.value);
                updateSettings({
                  defaultAccount: event.currentTarget.value.trim(),
                });
              }}
            />
          </Field>

          <h4>Example budget</h4>
          <p class="muted">
            Replaces this file with a small example: seven envelopes, a month of
            allocations, and a few spends.
          </p>
          <button
            type="button"
            class="button button-secondary"
            onClick={() => {
              loadExampleBudget(sampleBudget(model.today));
              dialog.value = null;
              announce(
                "Example budget loaded. Undo it if you prefer a blank file.",
                {
                  kind: "info",
                  timeout: 8000,
                  action: { label: "Undo", type: "undo" },
                },
              );
            }}
          >
            Load example budget
          </button>

          <h4>Storage</h4>
          <p class="muted">
            Documents are kept in this browser's local storage. Clearing site
            data removes them, so export anything you care about.
          </p>
        </div>
      ) : null}
    </Modal>
  );
}

function ServerTree({ nodes, onOpen, busy }) {
  if (nodes.length === 0) return <p class="muted">No readable files.</p>;
  return (
    <ul class="tree">
      {nodes.map((node) =>
        node.type === "directory" ? (
          <li key={node.path} class="tree-directory">
            <details>
              <summary>{node.name}/</summary>
              <ServerTree nodes={node.children} onOpen={onOpen} busy={busy} />
            </details>
          </li>
        ) : (
          <li key={node.path} class="tree-file">
            <button
              type="button"
              class="file-name mono"
              disabled={busy}
              onClick={() => onOpen(node.path)}
            >
              {node.name}
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
