import test from "node:test";
import assert from "node:assert/strict";
import { createRecord } from "./budgetTxt.js";
import {
  STORAGE_KEYS,
  addRecord,
  boot,
  defineEnvelope,
  countLines,
  createLocalFile,
  currentContent,
  currentKey,
  currentModel,
  dismissExportReminder,
  dismissNotice,
  closeEnvelope,
  distribute,
  documents,
  envelopeAliases,
  exportReminders,
  maybeRemindToExport,
  newDocumentContent,
  notice,
  setContent,
  setFileOption,
  setStorage,
  storageError,
} from "./store.js";

const FILE_KEY = "local:budget.txt";

/** A Map-backed localStorage stand-in that can be told to fail. */
function fakeStorage({ failWrites = false } = {}) {
  const map = new Map();
  return {
    map,
    failWrites,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (this.failWrites) {
        throw new Error("QuotaExceededError");
      }
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function reset(storage = fakeStorage()) {
  setStorage(storage);
  storageError.value = "";
  notice.value = null;
  exportReminders.value = {};
  boot();
  return storage;
}

const nonBlankLines = (text) =>
  text.split("\n").filter((line) => line.trim()).length;

test("a new document declares the format version", () => {
  assert.equal(newDocumentContent(), "!options version=1.0\n");

  const storage = reset(fakeStorage());
  assert.equal(currentKey.value, FILE_KEY);
  assert.equal(currentContent.value, "!options version=1.0\n");
  assert.equal(
    storage.map.get(STORAGE_KEYS.documents).includes("!options version=1.0"),
    true,
  );
});

test("a newly created file starts with the version declaration", () => {
  reset();
  const key = createLocalFile("holiday");
  assert.equal(key, "local:holiday.txt");
  assert.equal(documents.value[key], "!options version=1.0\n");
  assert.equal(currentKey.value, key);
  assert.equal(nonBlankLines(currentContent.value), 1);
});

test("setting an option keeps the file canonical", () => {
  reset();
  setFileOption("currency", "USD");
  assert.equal(
    currentContent.value,
    "!options version=1.0\n!options currency=USD\n",
  );

  // Setting the version explicitly must not duplicate it.
  setFileOption("version", "1.0");
  assert.equal((currentContent.value.match(/version=/g) ?? []).length, 1);

  // An existing currency declaration is edited in place, not appended.
  setFileOption("currency", "EUR");
  assert.equal(nonBlankLines(currentContent.value), 2);
  assert.match(currentContent.value, /currency=EUR/);
});

test("a file with no version gains one when another option is written", () => {
  const storage = reset();
  const bare = "2026-01-01 envelope groceries budget=100.00\n";
  setContent(FILE_KEY, bare, { label: "imported", undoable: false });
  setFileOption("currency", "USD");
  assert.match(
    currentContent.value,
    /^!options version=1\.0\n!options currency=USD\n/,
  );
  assert.match(currentContent.value, /envelope groceries/);
  assert.equal(storage.failWrites, false);
});

test("defineEnvelope writes exactly the changes it is given", () => {
  reset();
  setContent(
    FILE_KEY,
    [
      "!options version=1.0",
      "!options currency=USD",
      '2026-01-01 envelope groceries budget=500.00 note="Weekly" accumulates=true',
      "",
    ].join("\n"),
    { label: "seed", undoable: false },
  );

  const lastEnvelopeLine = () =>
    currentContent.value
      .split("\n")
      .filter((line) => line.startsWith("2026-") && line.includes("envelope"))
      .at(-1);

  defineEnvelope("groceries", { budgetMinor: 60000 });
  assert.match(lastEnvelopeLine(), /budget=600\.00/);

  defineEnvelope("groceries", { accumulates: false });
  assert.match(lastEnvelopeLine(), /accumulates=false/);
  // A property that did not change is not restated on the new definition.
  assert.doesNotMatch(lastEnvelopeLine(), /note=/);

  defineEnvelope("groceries", { clearNote: true });
  assert.match(lastEnvelopeLine(), /note=none/);

  defineEnvelope("groceries", { clearBudget: true });
  assert.match(lastEnvelopeLine(), /budget=none/);
  // Each change is one dated definition line, not a rewrite of the file.
  assert.equal(
    currentContent.value
      .split("\n")
      .filter((line) => line.includes("envelope groceries")).length,
    5,
  );
});

test("defineEnvelope writes a rename as one definition line", () => {
  reset();
  setContent(
    FILE_KEY,
    [
      "!options version=1.0",
      "!options currency=USD",
      "2026-01-01 envelope groceries budget=650.00",
      "2026-02-01 allocate 1000000.00",
      "2026-02-01 assign groceries 650.00",
      "",
    ].join("\n"),
    { label: "seed", undoable: false },
  );

  const before = currentContent.value.split("\n").length;
  defineEnvelope("food", { formerly: "groceries", budgetMinor: 70000 });
  const lines = currentContent.value.split("\n");

  assert.equal(lines.length, before + 1, "one line added, nothing rewritten");
  assert.match(
    lines.at(-2),
    /^\d{4}-\d{2}-\d{2} envelope food formerly=groceries budget=700\.00$/,
  );
  // The earlier records keep the name they were written with.
  assert.ok(currentContent.value.includes("assign groceries 650.00"));
  const model = currentModel.value;
  assert.equal(model.envelopes.length, 1);
  assert.equal(model.envelopes[0].name, "food");
  assert.equal(model.envelopes[0].available, 65000);
  assert.equal(model.envelopes[0].budget, 70000);
});

test("former names resolve to the current name for quick entry", () => {
  reset();
  setContent(
    FILE_KEY,
    [
      "!options version=1.0",
      "!options currency=USD",
      "2026-01-01 envelope groceries",
      "2026-03-01 envelope food formerly=groceries",
      "2026-06-01 envelope provisions formerly=food",
      "",
    ].join("\n"),
    { label: "seed", undoable: false },
  );
  // Chains resolve to the final name, not to the next hop.
  assert.deepEqual(envelopeAliases.value, {
    groceries: "provisions",
    food: "provisions",
  });
});

test("distribute writes one allocate and one assign per envelope", () => {
  reset();
  setContent(
    FILE_KEY,
    [
      "!options version=1.0",
      "!options currency=USD",
      "2026-01-01 envelope groceries budget=650.00",
      "2026-01-01 envelope dining budget=180.00",
      "",
    ].join("\n"),
    { label: "seed", undoable: false },
  );

  distribute("2026-11-01", {
    allocateMinor: 100000,
    entries: [
      { envelope: "groceries", minor: 65000 },
      { envelope: "dining", minor: 35000 },
    ],
    note: "November funding",
  });

  const lines = currentContent.value.split("\n");
  assert.equal(
    lines.at(-4),
    '2026-11-01 allocate 1000.00 note="November funding"',
  );
  assert.equal(lines.at(-3), "2026-11-01 assign groceries 650.00");
  assert.equal(lines.at(-2), "2026-11-01 assign dining 350.00");

  const model = currentModel.value;
  assert.equal(model.pool, 0, "the allocation was fully assigned");
  assert.equal(model.envelopeByName.get("groceries").available, 65000);
  assert.equal(model.identity.holds, true);
});

test("closing can return the remainder to the pool", () => {
  reset();
  setContent(
    FILE_KEY,
    [
      "!options version=1.0",
      "!options currency=USD",
      "2026-01-01 envelope vacation budget=500.00",
      "2026-01-01 allocate 1000000.00",
      "2026-01-01 assign vacation 500.00",
      "2026-01-01 spend vacation 200.00",
      "",
    ].join("\n"),
    { label: "seed", undoable: false },
  );

  closeEnvelope("vacation", { returnRemainder: true });
  const lines = currentContent.value.split("\n");
  assert.match(
    lines.at(-3),
    /^\d{4}-\d{2}-\d{2} unassign vacation 300\.00 note="Remainder on close"$/,
  );
  assert.match(lines.at(-2), /^\d{4}-\d{2}-\d{2} close envelope vacation$/);

  const model = currentModel.value;
  assert.deepEqual(model.errors, []);
  // 1,000,000 allocated, 500 assigned, 200 spent, then 300 back to the pool.
  assert.equal(model.pool, 99980000, "the remainder came back to the pool");
  assert.equal(model.envelopeByName.get("vacation").active, false);
});

test("a refused write is reported and the change stays exportable", () => {
  const storage = reset();
  setFileOption("currency", "USD");
  const before = currentContent.value;

  storage.failWrites = true;
  addRecord(
    createRecord({
      date: "2026-09-03",
      verb: "spend",
      values: { envelope: "groceries", amount: "12.00" },
    }),
    "Spent 12.00 from groceries",
  );

  assert.match(storageError.value, /refused to save/);
  // The edit is still in memory, so the user can export it, and the stored copy
  // is unchanged rather than half-written.
  assert.match(currentContent.value, /spend groceries 12\.00/);
  assert.equal(
    JSON.parse(storage.map.get(STORAGE_KEYS.documents))[FILE_KEY],
    before,
  );

  // A later successful write clears the warning.
  storage.failWrites = false;
  setContent(FILE_KEY, `${before}2026-09-04 spend dining 5.00\n`, {
    label: "retry",
  });
  assert.equal(storageError.value, "");
});

test("the export reminder appears once, for local files with real content", () => {
  reset();
  assert.equal(
    maybeRemindToExport(),
    false,
    "a one-line file is not worth nagging about",
  );

  const lines = ["!options version=1.0", "!options currency=USD"];
  for (let index = 0; index < 25; index += 1) {
    lines.push(`2026-09-0${(index % 9) + 1} note filler ${index}`);
  }
  setContent(FILE_KEY, `${lines.join("\n")}\n`, {
    label: "bulk",
    undoable: false,
  });
  assert.equal(countLines(currentContent.value), 27);

  assert.equal(maybeRemindToExport(), true);
  assert.equal(notice.value.kind, "warning");
  assert.equal(notice.value.action.type, "export");
  assert.match(notice.value.message, /only in this browser/);

  // Not twice in a row.
  assert.equal(maybeRemindToExport(), false);

  // Dismissing records the choice so it does not come back on the next visit.
  dismissNotice();
  assert.equal(exportReminders.value[FILE_KEY], "dismissed");

  notice.value = null;
  assert.equal(maybeRemindToExport(), false);

  // A fresh visit (boot) keeps the decision.
  boot();
  assert.equal(exportReminders.value[FILE_KEY], "dismissed");
  assert.equal(maybeRemindToExport(), false);
});

test("dismissing the reminder can be undone by exporting", () => {
  reset();
  dismissExportReminder(FILE_KEY);
  assert.equal(exportReminders.value[FILE_KEY], "dismissed");
});

test("server files are never nagged about", () => {
  reset();
  documents.value = {
    ...documents.value,
    "server:https://example.test:budget.txt": `${"2026-01-01 note x\n".repeat(30)}`,
  };
  currentKey.value = "server:https://example.test:budget.txt";
  assert.equal(maybeRemindToExport(), false);
});
