import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyRemoteContent,
  markQueueStatus,
  queueWrite,
  settlePendingWrite,
} from "./syncQueue.js";

test("classifies remote reads against local and queued state", () => {
  const queued = { content: "local", baseContent: "base", status: "pending" };
  assert.equal(
    classifyRemoteContent("local", null, { exists: false }),
    "deleted",
  );
  assert.equal(
    classifyRemoteContent("local", null, { exists: true, content: "local" }),
    "unchanged",
  );
  assert.equal(
    classifyRemoteContent("local", null, { exists: true, content: "other" }),
    "fast-forward",
  );
  assert.equal(
    classifyRemoteContent("local", queued, { exists: true, unchanged: true }),
    "retry",
  );
  assert.equal(
    classifyRemoteContent("local", queued, { exists: true, content: "local" }),
    "already-synced",
  );
  assert.equal(
    classifyRemoteContent("local", queued, { exists: true, content: "base" }),
    "retry",
  );
  assert.equal(
    classifyRemoteContent("local", queued, { exists: true, content: "both" }),
    "conflict",
  );
  assert.equal(
    classifyRemoteContent(
      "local",
      { ...queued, status: "conflict" },
      { exists: true, content: "x" },
    ),
    "conflict",
  );
});

test("keeps the queued base when writes overlap", () => {
  let queue = {};
  queue = queueWrite(queue, "k", {
    base: "https://x",
    path: "budget.txt",
    content: "first",
    etag: '"1"',
    baseContent: "base",
  });
  queue = queueWrite(queue, "k", {
    base: "https://x",
    path: "budget.txt",
    content: "second",
    etag: '"1"',
  });
  assert.equal(queue.k.content, "second");
  assert.equal(queue.k.baseContent, "base");

  const settled = settlePendingWrite(queue, "k", "first", '"2"');
  assert.equal(settled.k.content, "second");
  assert.equal(settled.k.baseContent, "first");
  assert.equal(settled.k.etag, '"2"');

  const cleared = settlePendingWrite(settled, "k", "second", '"3"');
  assert.equal(cleared.k, undefined);
});

test("marks queue entries with a status and message", () => {
  const queue = queueWrite({}, "k", { base: "b", path: "p", content: "c" });
  const failed = markQueueStatus(queue, "k", "error", "offline");
  assert.equal(failed.k.status, "error");
  assert.equal(failed.k.message, "offline");
  assert.equal(
    markQueueStatus(failed, "missing", "error").k.message,
    "offline",
  );
});
