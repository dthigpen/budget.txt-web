// Durable per-file sync queue helpers. Kept free of storage/fetch so the
// reconciliation rules can be tested directly.

/** Updates the queue after a successful conditional write. */
export function settlePendingWrite(queue, key, submittedContent, etag) {
  const latest = queue[key];
  if (!latest) return queue;

  const next = { ...queue };
  if (latest.content === submittedContent) {
    delete next[key];
  } else {
    next[key] = {
      ...latest,
      baseContent: submittedContent,
      etag,
      status: "pending",
    };
  }
  return next;
}

/**
 * Decides what to do with a remote read.
 *
 * Returns one of: `deleted`, `conflict`, `retry`, `unchanged`,
 * `fast-forward`, `already-synced`.
 */
export function classifyRemoteContent(localContent, queued, remote) {
  if (!remote.exists) return "deleted";
  if (queued?.status === "conflict") return "conflict";
  if (queued && remote.unchanged) return "retry";
  if (remote.unchanged) return "unchanged";
  if (!queued) {
    return remote.content === localContent ? "unchanged" : "fast-forward";
  }
  if (remote.content === queued.content || remote.content === localContent) {
    return "already-synced";
  }
  if (
    typeof queued.baseContent === "string" &&
    remote.content === queued.baseContent
  ) {
    return "retry";
  }
  return "conflict";
}

/** Adds or refreshes a pending write without losing the queued content. */
export function queueWrite(
  queue,
  key,
  { base, path, content, etag, baseContent, status },
) {
  const existing = queue[key];
  return {
    ...queue,
    [key]: {
      base,
      path,
      etag: etag ?? existing?.etag ?? null,
      baseContent:
        typeof existing?.baseContent === "string"
          ? existing.baseContent
          : (baseContent ?? ""),
      content,
      // A conflicted file stays flagged until the user resolves it, even if
      // more local edits arrive in the meantime; the resolver passes an
      // explicit status once it has chosen a copy.
      status:
        status ?? (existing?.status === "conflict" ? "conflict" : "pending"),
      updatedAt: Date.now(),
    },
  };
}

export function markQueueStatus(queue, key, status, message = "") {
  const entry = queue[key];
  if (!entry) return queue;
  return {
    ...queue,
    [key]: { ...entry, status, message, updatedAt: Date.now() },
  };
}
