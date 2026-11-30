import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { validateTracker } from "./lib/validation.mjs";
import { appDir, resolveDataPath } from "./lib/paths.mjs";

const trackerPath = resolveDataPath();
const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/lib/progress.mjs", ["lib/progress.mjs", "text/javascript; charset=utf-8"]],
]);

const requestedPort = Number.parseInt(process.env.TRACKER_PORT ?? process.env.FIRMWARE_TRACKER_PORT ?? "4317", 10);
const port = Number.isInteger(requestedPort) && requestedPort >= 1024 && requestedPort <= 65535 ? requestedPort : 4317;
const host = "127.0.0.1";
const maxBodyBytes = 2 * 1024 * 1024;

function revisionOf(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function readTracker() {
  const text = await readFile(trackerPath, "utf8");
  const data = JSON.parse(text);
  const validation = validateTracker(data);
  if (!validation.valid) {
    const error = new Error("Canonical tracker data failed validation.");
    error.validation = validation;
    throw error;
  }
  return { data, revision: revisionOf(text) };
}

function securityHeaders(contentType) {
  return {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
}

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, { ...securityHeaders("application/json; charset=utf-8"), ...extraHeaders });
  response.end(`${JSON.stringify(payload)}\n`);
}

async function readJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBodyBytes) throw Object.assign(new Error("Request body is too large."), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Request body must be valid JSON."), { statusCode: 400 });
  }
}

async function atomicWriteTracker(data) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const temporaryPath = path.join(path.dirname(trackerPath), `.tracker.${process.pid}.${Date.now()}.tmp`);
  await writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporaryPath, trackerPath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }
  return revisionOf(text);
}

async function handleApi(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/tracker") {
    const current = await readTracker();
    return sendJson(response, 200, current, { ETag: `"${current.revision}"` });
  }

  if (request.method === "GET" && pathname === "/api/revision") {
    const current = await readTracker();
    return sendJson(response, 200, { revision: current.revision });
  }

  if (request.method === "POST" && pathname === "/api/validate") {
    const body = await readJsonBody(request);
    const validation = validateTracker(body.data);
    return sendJson(response, validation.valid ? 200 : 422, validation);
  }

  if (request.method === "PUT" && pathname === "/api/tracker") {
    const body = await readJsonBody(request);
    if (typeof body.baseRevision !== "string" || !body.data) {
      return sendJson(response, 400, { error: "baseRevision and data are required." });
    }
    const current = await readTracker();
    if (current.revision !== body.baseRevision) {
      return sendJson(response, 409, {
        error: "Tracker changed on disk. Reload and reconcile before saving.",
        revision: current.revision,
      });
    }
    const validation = validateTracker(body.data);
    if (!validation.valid) return sendJson(response, 422, validation);
    const revision = await atomicWriteTracker(body.data);
    return sendJson(response, 200, { revision, validation });
  }

  return sendJson(response, 404, { error: "API endpoint not found." });
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${host}:${port}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url.pathname);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: "Method not allowed." }, { Allow: "GET, HEAD" });
      return;
    }
    const entry = staticFiles.get(url.pathname);
    if (!entry) {
      sendJson(response, 404, { error: "File not found." });
      return;
    }
    const [fileName, contentType] = entry;
    const resolved = path.resolve(appDir, fileName);
    if (!resolved.startsWith(`${appDir}${path.sep}`)) throw new Error("Invalid static path.");
    const content = await readFile(resolved);
    response.writeHead(200, securityHeaders(contentType));
    response.end(request.method === "HEAD" ? undefined : content);
  } catch (error) {
    const status = error.statusCode ?? 500;
    sendJson(response, status, {
      error: error.message,
      validation: error.validation,
    });
  }
});

server.listen(port, host, () => {
  console.log(`Progress tracker running at http://${host}:${port}`);
  console.log(`Tracker data: ${trackerPath}`);
});
