/**
 * Minimal client for Plain File Server, used as optional remote storage.
 *
 * The server is a versioned file transport: it stores text and returns ETags.
 * It knows nothing about budget.txt semantics.
 */

function apiUrl(base, endpoint) {
  const normalizedBase = String(base ?? "").replace(/\/+$/, "");
  const versionedBase = normalizedBase.endsWith("/v1")
    ? normalizedBase
    : `${normalizedBase}/v1`;
  return `${versionedBase}${endpoint}`;
}

function headers(token, extras = {}) {
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extras,
  };
}

async function checked(response) {
  if (response.ok) return response;
  let details = "";
  try {
    const body = await response.json();
    details = body.error || body.message || "";
  } catch {
    // Error bodies are optional; the status line still explains the failure.
  }
  const error = new Error(
    `${response.status} ${response.statusText}${details ? `: ${details}` : ""}`,
  );
  error.status = response.status;
  throw error;
}

export async function login(base, username, password) {
  const response = await checked(
    await fetch(apiUrl(base, "/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  );
  return response.json();
}

export async function listFiles(base, token) {
  const response = await checked(
    await fetch(apiUrl(base, "/files"), { headers: headers(token) }),
  );
  const body = await response.json();
  if (
    !Array.isArray(body.files) ||
    !body.files.every((path) => typeof path === "string")
  ) {
    throw new Error("The server returned an invalid file listing.");
  }
  return body.files;
}

function pathUrl(base, path) {
  const encoded = String(path).split("/").map(encodeURIComponent).join("/");
  return apiUrl(base, `/files/${encoded}`);
}

/**
 * Reads a file. Passing `etag` makes the request conditional; an unchanged file
 * returns `{unchanged: true, content: null}`.
 */
export async function readFile(base, token, path, etag) {
  const response = await fetch(pathUrl(base, path), {
    headers: headers(token, etag ? { "If-None-Match": etag } : {}),
  });
  if (response.status === 304) {
    return {
      content: null,
      etag: response.headers.get("ETag") || etag || null,
      exists: true,
      unchanged: true,
    };
  }
  if (response.status === 404) {
    return { content: "", etag: null, exists: false, unchanged: false };
  }
  await checked(response);
  return {
    content: await response.text(),
    etag: response.headers.get("ETag"),
    exists: true,
    unchanged: false,
  };
}

/** Writes a file, using `If-Match` when an ETag is known (lost-race guard). */
export async function writeFile(base, token, path, content, etag) {
  return checked(
    await fetch(pathUrl(base, path), {
      method: "PUT",
      headers: headers(token, {
        "Content-Type": "text/plain; charset=utf-8",
        ...(etag ? { "If-Match": etag } : {}),
      }),
      body: content,
    }),
  );
}
