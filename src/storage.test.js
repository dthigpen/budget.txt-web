import test from "node:test";
import assert from "node:assert/strict";
import { buildServerFileTree, countServerFiles } from "./serverFileTree.js";
import {
  isServerKey,
  localFileNames,
  localKey,
  normalizeBase,
  parseFileKey,
  sanitizeFileName,
  serverKey,
} from "./localDocs.js";
import { loadLastList, saveLastList } from "./lastList.js";

test("builds a nested tree with folders before files", () => {
  const tree = buildServerFileTree([
    "budget.txt",
    "archive/2025-budget.txt",
    "archive/2024/old.txt",
  ]);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].type, "directory");
  assert.equal(tree[0].name, "archive");
  assert.equal(tree[1].name, "budget.txt");
  assert.equal(countServerFiles(tree), 3);
  const filtered = buildServerFileTree(
    ["a/one.txt", "a/two.txt", "b.txt"],
    "two",
  );
  assert.equal(countServerFiles(filtered), 1);
});

test("round-trips document keys", () => {
  assert.equal(localKey("budget.txt"), "local:budget.txt");
  assert.equal(
    serverKey("https://example.test/api/", "/home/budget.txt"),
    "server:https://example.test/api:home/budget.txt",
  );
  assert.deepEqual(
    parseFileKey("server:https://example.test/api:home/budget.txt"),
    {
      kind: "server",
      base: "https://example.test/api",
      path: "home/budget.txt",
    },
  );
  assert.deepEqual(parseFileKey("local:budget.txt"), {
    kind: "local",
    path: "budget.txt",
    base: "",
  });
  assert.equal(isServerKey("server:x:y"), true);
  assert.equal(isServerKey("local:y"), false);
  assert.equal(normalizeBase("  https://x.test// "), "https://x.test");
});

test("sanitizes local file names", () => {
  assert.equal(sanitizeFileName("My Budget"), "My-Budget.txt");
  assert.equal(sanitizeFileName("budget.txt"), "budget.txt");
  assert.equal(sanitizeFileName("../etc/passwd"), "etc-passwd.txt");
  assert.equal(sanitizeFileName("   "), "budget.txt");
});

test("lists local files in name order", () => {
  assert.deepEqual(
    localFileNames({
      "local:b.txt": "",
      "local:a.txt": "",
      "server:x:y": "",
    }),
    ["a.txt", "b.txt"],
  );
});

test("remembers the last file when storage allows", () => {
  const storage = new Map();
  const adapter = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  assert.equal(loadLastList(adapter, "local:budget.txt"), "local:budget.txt");
  saveLastList(adapter, "local:other.txt");
  assert.equal(loadLastList(adapter, "local:budget.txt"), "local:other.txt");
  assert.equal(
    loadLastList(
      {
        getItem() {
          throw new Error("blocked");
        },
      },
      "fallback",
    ),
    "fallback",
  );
});
