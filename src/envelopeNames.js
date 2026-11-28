/**
 * Matching a typed or historical envelope name to an envelope.
 *
 * Shared by quick entry (what did the user mean?), the model (diagnostics for
 * names that no longer resolve) and the UI (suggestions).
 */

/** Levenshtein distance. */
function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

/** Rank of a candidate name for a fuzzy input. */
function scoreName(name, query) {
  const target = name.toLowerCase().replace(/-/g, " ");
  const needle = query.toLowerCase().replace(/-/g, " ").trim();
  if (!needle) return 0;
  if (target === needle) return 100;
  if (target.startsWith(needle)) {
    return 90 - Math.min(30, target.length - needle.length);
  }
  if (target.includes(needle)) return 70;
  const distance = editDistance(target, needle);
  const similarity = 1 - distance / Math.max(target.length, needle.length);
  if (similarity >= 0.6) return Math.round(similarity * 60);
  // Subsequence match: "grcs" matches "groceries".
  let position = 0;
  for (const character of target) {
    if (character === needle[position]) position += 1;
    if (position === needle.length) return 25;
  }
  return 0;
}

export function suggestEnvelopes(query, names, limit = 5) {
  const trimmed = String(query ?? "").trim();
  if (!trimmed) return [];
  return names
    .map((name) => ({ name, score: scoreName(name, trimmed) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.name);
}

/**
 * Resolves a typed envelope reference against existing envelopes.
 *
 * Accepts an exact name, a case-insensitive name, a unique prefix, or a name the
 * envelope used to have (`aliases` maps an old name to its current one).
 */
export function resolveEnvelope(query, names, aliases = {}) {
  const needle = String(query ?? "").trim();
  if (!needle) return { name: null, reason: "missing" };
  if (names.includes(needle)) return { name: needle, corrected: false };
  const lower = needle.toLowerCase();
  const exact = names.find((name) => name.toLowerCase() === lower);
  if (exact) return { name: exact, corrected: exact !== needle };
  const prefixed = names.filter((name) => name.toLowerCase().startsWith(lower));
  if (prefixed.length === 1) return { name: prefixed[0], corrected: true };
  if (prefixed.length > 1) {
    return { name: null, reason: "ambiguous", candidates: prefixed };
  }
  // A former name still points at the same envelope, so it resolves — with a
  // note, because the file will be written with the current name.
  const aliased = aliases[needle] ?? aliases[lower];
  if (aliased) {
    return { name: aliased, corrected: true, renamedFrom: needle };
  }
  return {
    name: null,
    reason: "unknown",
    suggestions: suggestEnvelopes(needle, names),
  };
}

/** Greedy multi-token match: "eating out" -> "eating-out". */
export function matchEnvelopeTokens(
  tokens,
  names,
  startIndex,
  maxLength = 3,
  aliases = {},
) {
  for (let length = maxLength; length >= 1; length -= 1) {
    const slice = tokens.slice(startIndex, startIndex + length);
    if (slice.length < length) continue;
    const text = slice.map((token) => token.value).join("-");
    const resolved = resolveEnvelope(text, names, aliases);
    if (resolved.name) return { ...resolved, consumed: length };
  }
  return null;
}
