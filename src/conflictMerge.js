// Three-way line merge used by the conflict resolver.
//
// Budget lines have no stable identifiers, so a merge compares multisets of
// lines against the last commonly saved content. An edited line therefore shows
// up as one removal plus one addition; lineHistory.js re-groups those pairs for
// review.

function contentLines(content) {
  return String(content ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
}

export function createMergeRows(baseContent, serverContent, deviceContent) {
  const counts = new Map();
  const tally = (content, field) => {
    for (const line of contentLines(content)) {
      const count = counts.get(line) || { base: 0, server: 0, device: 0 };
      count[field] += 1;
      counts.set(line, count);
    }
  };
  tally(baseContent, "base");
  tally(serverContent, "server");
  tally(deviceContent, "device");

  const rows = [];
  for (const [line, count] of counts) {
    const total = Math.max(count.base, count.server, count.device);
    for (let index = 0; index < total; index += 1) {
      const inBase = index < count.base;
      const inServer = index < count.server;
      const inDevice = index < count.device;
      if (!inBase && !inServer && !inDevice) continue;
      let change;
      if (inBase && inServer && inDevice) change = "unchanged";
      else if (!inBase && inServer && inDevice) change = "added-both";
      else if (!inBase && inServer) change = "added-server";
      else if (!inBase && inDevice) change = "added-device";
      else if (inBase && inServer) change = "removed-device";
      else if (inBase && inDevice) change = "removed-server";
      else if (inBase) continue;

      rows.push({
        id: rows.length,
        line,
        change,
        serverPresent: inServer,
        devicePresent: inDevice,
        keep: change.startsWith("added") || change === "unchanged",
      });
    }
  }
  return rows;
}

export function serializeMergeRows(rows) {
  const lines = rows.filter((row) => row.keep).map((row) => row.line);
  return lines.length ? `${lines.join("\n")}\n` : "";
}

export const CHANGE_LABELS = {
  unchanged: "Unchanged",
  "added-both": "Added in both copies",
  "added-server": "Added on the server",
  "added-device": "Added on this device",
  "removed-device": "Removed on this device",
  "removed-server": "Removed on the server",
};
