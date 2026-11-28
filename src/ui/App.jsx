import { useEffect, useState } from "preact/hooks";
import { dateLabel } from "../dates.js";
import {
  currentKey,
  currentModel,
  currentMonthReport,
  dialog,
  dismissNotice,
  drainQueue,
  exportFileContent,
  fileKind,
  isSignedIn,
  localFiles,
  maybeRemindToExport,
  notice,
  queuedForCurrent,
  remote,
  refreshAllRemote,
  refreshToday,
  selectFile,
  serverFiles,
  settings,
  storageError,
  undoLast,
  undoEntry,
  view,
} from "../store.js";
import { ActivityView } from "./ActivityView.jsx";
import { ConflictDialog } from "./ConflictDialog.jsx";
import { DistributeDialog } from "./DistributeDialog.jsx";
import { HelpDialog } from "./HelpDialog.jsx";
import { NoteDialog } from "./NoteDialog.jsx";
import { EnvelopeDetail } from "./EnvelopeDetail.jsx";
import { EnvelopeDialog } from "./EnvelopeDialog.jsx";
import { EnvelopesView } from "./EnvelopesView.jsx";
import { FilesDialog } from "./FilesDialog.jsx";
import { QuickEntry } from "./QuickEntry.jsx";
import { RawEditor } from "./RawEditor.jsx";
import { TransactionDialog } from "./TransactionDialog.jsx";

const TABS = [
  ["envelopes", "Envelopes"],
  ["activity", "Activity"],
  ["file", "File"],
];

export default function App() {
  const model = currentModel.value;
  const [installPrompt, setInstallPrompt] = useState(null);

  // Keep dates fresh and reconcile with the server when the app is used.
  useEffect(() => {
    const onFocus = () => {
      refreshToday();
      if (isSignedIn.value) refreshAllRemote();
    };
    const onOnline = () => {
      if (isSignedIn.value) refreshAllRemote();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    const beforeInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };

    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("beforeinstallprompt", beforeInstall);
    const interval = setInterval(() => {
      if (document.visibilityState === "visible" && isSignedIn.value) {
        refreshAllRemote();
      }
    }, 60000);

    if (isSignedIn.value) refreshAllRemote();
    maybeRemindToExport();

    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      clearInterval(interval);
    };
  }, []);

  // Keyboard shortcuts: / focuses quick entry, u undoes, escape closes.
  useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (event.key === "Escape") {
        if (dialog.value) dialog.value = null;
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "/") {
        event.preventDefault();
        if (view.value === "file") view.value = "envelopes";
        requestAnimationFrame(() => {
          document.getElementById("quick-entry")?.focus();
        });
      } else if (event.key === "u" && undoEntry.value) {
        event.preventDefault();
        undoLast();
      } else if (event.key === "?") {
        event.preventDefault();
        dialog.value = { type: "help" };
      } else if (event.key === "1") view.value = "envelopes";
      else if (event.key === "2") view.value = "activity";
      else if (event.key === "3") view.value = "file";
    };
    const onQueue = () => {
      if (isSignedIn.value) drainQueue();
    };
    document.addEventListener("keydown", onKeyDown);
    const timer = setInterval(onQueue, 5000);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      clearInterval(timer);
    };
  }, []);

  const queued = queuedForCurrent.value;
  const openConflict = remote.value.status === "conflict" && Boolean(queued);

  return (
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true" />
          <span class="brand-name">Budget</span>
        </div>

        <div class="file-switcher">
          <label class="visually-hidden" for="file-switcher">
            Current file
          </label>
          <select
            id="file-switcher"
            value={currentKey.value}
            onChange={(event) => selectFile(event.currentTarget.value)}
          >
            <optgroup label="This browser">
              {localFiles.value.map((file) => (
                <option key={file.key} value={file.key}>
                  {file.name}
                </option>
              ))}
            </optgroup>
            {serverFiles.value.length > 0 ? (
              <optgroup label={settings.value.base || "Server"}>
                {serverFiles.value.map((file) => (
                  <option key={file.key} value={file.key}>
                    {file.path}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>

        <div class="topbar-status">
          <SaveState />
          <button
            type="button"
            class="icon-button"
            title="How this works (?)"
            aria-label="How this works"
            onClick={() => (dialog.value = { type: "help" })}
          >
            ?
          </button>
          <button
            type="button"
            class="button button-quiet"
            onClick={() => (dialog.value = { type: "settings" })}
          >
            Files & settings
          </button>
          {installPrompt ? (
            <button
              type="button"
              class="button button-quiet"
              onClick={async () => {
                installPrompt.prompt();
                await installPrompt.userChoice;
                setInstallPrompt(null);
              }}
            >
              Install
            </button>
          ) : null}
        </div>
      </header>

      <nav class="tabs" role="tablist" aria-label="Views">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view.value === id}
            class={`tab${view.value === id ? " is-active" : ""}`}
            onClick={() => (view.value = id)}
          >
            {label}
            {id === "activity" && currentMonthReport.value?.totals.count ? (
              <span class="tab-count">
                {currentMonthReport.value.totals.count}
              </span>
            ) : null}
          </button>
        ))}
        <span class="tabs-spacer" />
        <span class="today-label">
          {dateLabel(model.today)}
          {model.totals.incomplete ? " · incomplete" : ""}
        </span>
      </nav>

      {storageError.value ? (
        <div class="banner banner-error" role="alert">
          <span>{storageError.value}</span>
          <button
            type="button"
            class="button button-secondary small"
            onClick={() => exportFileContent()}
          >
            Export now
          </button>
        </div>
      ) : null}

      {openConflict ? (
        <div class="banner banner-warn">
          <span>
            This file changed on the server while this device had unsaved edits.
          </span>
          <button
            type="button"
            class="button button-secondary small"
            onClick={() =>
              (dialog.value = { type: "conflict", key: currentKey.value })
            }
          >
            Review & resolve
          </button>
        </div>
      ) : null}

      {!openConflict && queued && isSignedIn.value ? (
        <div class="banner banner-info">
          <span>
            {queued.status === "error"
              ? "Changes are queued; the server is not reachable right now."
              : "Saving to the server…"}
          </span>
          <button
            type="button"
            class="button button-quiet small"
            onClick={() => drainQueue()}
          >
            Retry now
          </button>
        </div>
      ) : null}

      {model.unsupportedRecords.length > 0 ? (
        <div class="banner banner-warn">
          <span>
            {model.unsupportedRecords.length} record
            {model.unsupportedRecords.length === 1 ? " is" : "s are"} not
            understood
            {model.incompleteFrom === ""
              ? "; figures for the whole file are incomplete."
              : model.incompleteFrom
                ? `; figures from ${model.incompleteFrom} onward are incomplete.`
                : "."}
          </span>
          <button
            type="button"
            class="button button-quiet small"
            onClick={() => (view.value = "file")}
          >
            Show records
          </button>
        </div>
      ) : null}

      {model.options?.unsupportedVersion ? (
        <div class="banner banner-warn">
          <span>
            This file declares format version {model.options.unsupportedVersion}
            ; this app implements 1.0. Records are read with 1.0 rules and
            derived figures are marked incomplete.
          </span>
          <button
            type="button"
            class="button button-quiet small"
            onClick={() => (view.value = "file")}
          >
            Show file
          </button>
        </div>
      ) : null}

      {!model.currencyReady ? (
        <div class="banner banner-info">
          <span>
            {model.currencyStatus === "missing"
              ? "This file does not declare a currency."
              : `This file uses ${model.fileCurrency}, which this app cannot validate.`}{" "}
            Amounts below use the file's own decimal scale.
          </span>
          <button
            type="button"
            class="button button-secondary small"
            onClick={() => (dialog.value = { type: "settings", tab: "budget" })}
          >
            Set currency
          </button>
        </div>
      ) : null}

      {model.errors.length > 0 ? (
        <div class="banner banner-error">
          <span>
            {model.errors.length} problem{model.errors.length === 1 ? "" : "s"}{" "}
            in this file. The affected lines are skipped by reports.
          </span>
          <button
            type="button"
            class="button button-quiet small"
            onClick={() => (view.value = "file")}
          >
            Show lines
          </button>
        </div>
      ) : null}

      {view.value !== "file" && model.envelopes.length > 0 ? (
        <QuickEntry />
      ) : null}

      <main class="workspace">
        {view.value === "envelopes" ? <EnvelopesView /> : null}
        {view.value === "activity" ? <ActivityView /> : null}
        {view.value === "file" ? <RawEditor /> : null}
      </main>

      <footer class="site-footer">
        <span>
          {fileKind.value === "server" ? "Server file" : "Local file"} ·{" "}
          {model.fileCurrency || "no currency"} · envelope budgeting in plain
          text
        </span>
        <span class="shortcut-hints">
          <kbd>/</kbd> record <kbd>u</kbd> undo <kbd>1–3</kbd> views{" "}
          <kbd>?</kbd> help
        </span>
      </footer>

      {notice.value ? (
        <div class={`notice notice-${notice.value.kind}`} role="status">
          <span>{notice.value.message}</span>
          {notice.value.action?.type === "undo" ? (
            <button
              type="button"
              class="button button-quiet small"
              onClick={() => {
                undoLast();
                dismissNotice();
              }}
            >
              {notice.value.action.label}
            </button>
          ) : null}
          {notice.value.action?.type === "export" ? (
            <button
              type="button"
              class="button button-secondary small"
              onClick={() => {
                exportFileContent();
                dismissNotice();
              }}
            >
              {notice.value.action.label}
            </button>
          ) : null}
          <button
            type="button"
            class="icon-button"
            aria-label="Dismiss"
            onClick={dismissNotice}
          >
            ×
          </button>
        </div>
      ) : null}

      {dialog.value?.type === "transaction" ? (
        <TransactionDialog payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "envelope" ? (
        <EnvelopeDialog payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "envelope-detail" ? (
        <EnvelopeDetail payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "distribute" ? (
        <DistributeDialog payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "note" ? (
        <NoteDialog payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "help" ? <HelpDialog /> : null}
      {dialog.value?.type === "settings" ? (
        <FilesDialog payload={dialog.value} />
      ) : null}
      {dialog.value?.type === "conflict" ? (
        <ConflictDialog payload={dialog.value} />
      ) : null}
    </div>
  );
}

function SaveState() {
  const queued = queuedForCurrent.value;
  const status = remote.value.status;
  const signedIn = isSignedIn.value;
  let label = "Saved here";
  let tone = "local";
  if (signedIn && queued?.status === "conflict") {
    label = "Conflict";
    tone = "error";
  } else if (signedIn && queued?.status === "error") {
    label = "Waiting to sync";
    tone = "warn";
  } else if (signedIn && queued) {
    label = "Syncing…";
    tone = "warn";
  } else if (signedIn && status === "offline") {
    label = "Offline";
    tone = "warn";
  } else if (signedIn && status === "idle" && remote.value.lastSyncAt) {
    label = "Synced";
    tone = "ok";
  } else if (signedIn) {
    label = "Signed in";
    tone = "ok";
  }
  return (
    <span
      class={`save-state save-${tone}`}
      title={remote.value.message || label}
    >
      <span class="status-dot" />
      {label}
    </span>
  );
}
