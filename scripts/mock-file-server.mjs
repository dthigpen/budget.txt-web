// A tiny Plain File Server stand-in for development: login, file listing,
// conditional reads with ETags, and conditional writes.
//
//   npm run dev:server          # http://127.0.0.1:8787, login demo / demo
//
// It is not a security boundary; it exists so the sync path can be exercised
// without deploying a real server.
import { createServer } from "node:http";

const files = new Map([
  [
    "budget.txt",
    {
      content: [
        "!options version=1.0",
        "!options currency=USD",
        "",
        "2026-01-01 envelope groceries budget=500",
        "2026-01-01 allocate 500 groceries",
        "",
      ].join("\n"),
      etag: '"1"',
    },
  ],
]);
let counter = 1;
const nextEtag = () => `"${++counter}"`;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, If-Match, If-None-Match",
  "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
  "Access-Control-Expose-Headers": "ETag",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...CORS,
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...headers,
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function text(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...CORS,
    "Content-Type": "text/plain; charset=utf-8",
    ...headers,
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = decodeURIComponent(url.pathname);

  if (req.method === "OPTIONS") return send(res, 204);

  if (path === "/v1/login" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { username, password } = JSON.parse(body || "{}");
    if (username === "demo" && password === "demo")
      return send(res, 200, { token: "jwt" });
    return send(res, 401, { error: "bad credentials" });
  }

  if (req.headers.authorization !== "Bearer jwt")
    return send(res, 401, { error: "unauthorized" });

  if (path === "/v1/files" && req.method === "GET") {
    return send(res, 200, { files: [...files.keys()] });
  }

  if (path === "/_edit" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { path: target, content } = JSON.parse(body);
    files.set(target, { content, etag: nextEtag() });
    return send(res, 200, { ok: true });
  }

  if (path === "/_state" && req.method === "GET") {
    return send(res, 200, Object.fromEntries(files));
  }

  const match = path.match(/^\/v1\/files\/(.+)$/);
  if (!match) return send(res, 404, { error: "not found" });
  const filePath = match[1];

  if (req.method === "GET") {
    const file = files.get(filePath);
    if (!file) return text(res, 404, "not found");
    if (req.headers["if-none-match"] === file.etag) {
      res.writeHead(304, { ...CORS, ETag: file.etag });
      return res.end();
    }
    return text(res, 200, file.content, { ETag: file.etag });
  }

  if (req.method === "PUT") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const existing = files.get(filePath);
    const ifMatch = req.headers["if-match"];
    if (ifMatch && (!existing || ifMatch !== existing.etag)) {
      return send(res, 412, { error: "precondition failed" });
    }
    const etag = nextEtag();
    files.set(filePath, { content: body, etag });
    res.writeHead(204, { ...CORS, ETag: etag });
    return res.end();
  }

  return send(res, 405, { error: "method not allowed" });
});

server.listen(8787, () => console.log("mock server on 8787"));
