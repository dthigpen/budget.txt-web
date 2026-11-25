import test from "node:test";
import assert from "node:assert/strict";
import { listFiles, login, readFile, writeFile } from "./server.js";

function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("logs in and reads files against the versioned API", async () => {
  const stub = stubFetch((url) => {
    if (url.endsWith("/login")) return json({ token: "jwt" });
    if (url.endsWith("/files")) return json({ files: ["budget.txt"] });
    return new Response("!options currency=USD\n", {
      status: 200,
      headers: { ETag: '"abc"' },
    });
  });
  try {
    assert.deepEqual(await login("https://example.test/api/", "me", "secret"), {
      token: "jwt",
    });
    assert.equal(stub.calls[0].url, "https://example.test/api/v1/login");
    assert.deepEqual(await listFiles("https://example.test/api", "jwt"), [
      "budget.txt",
    ]);
    const file = await readFile(
      "https://example.test/api",
      "jwt",
      "budget.txt",
    );
    assert.equal(file.content, "!options currency=USD\n");
    assert.equal(file.etag, '"abc"');
    assert.equal(stub.calls[1].options.headers.Authorization, "Bearer jwt");
  } finally {
    stub.restore();
  }
});

test("conditional reads report unchanged files and missing files", async () => {
  const stub = stubFetch((url, options) => {
    if (options.headers["If-None-Match"] === '"abc"') {
      return new Response(null, { status: 304, headers: { ETag: '"abc"' } });
    }
    return new Response("missing", { status: 404 });
  });
  try {
    const unchanged = await readFile(
      "https://x.test",
      "t",
      "budget.txt",
      '"abc"',
    );
    assert.equal(unchanged.unchanged, true);
    assert.equal(unchanged.content, null);
    const missing = await readFile("https://x.test", "t", "budget.txt");
    assert.equal(missing.exists, false);
    assert.equal(missing.content, "");
  } finally {
    stub.restore();
  }
});

test("writes conditionally and surfaces conflict statuses", async () => {
  const stub = stubFetch((url, options) => {
    if (options.headers["If-Match"] === '"stale"') {
      return json({ error: "conflict" }, 412);
    }
    return new Response(null, { status: 204, headers: { ETag: '"new"' } });
  });
  try {
    const created = await writeFile(
      "https://x.test",
      "t",
      "a/b.txt",
      "hi",
      null,
    );
    assert.equal(created.status, 204);
    assert.equal(stub.calls[0].url, "https://x.test/v1/files/a/b.txt");
    assert.equal(stub.calls[0].options.headers["If-Match"], undefined);

    await assert.rejects(
      writeFile("https://x.test", "t", "budget.txt", "hi", '"stale"'),
      (error) => error.status === 412,
    );
  } finally {
    stub.restore();
  }
});
