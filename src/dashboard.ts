import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { IndexStatus } from "./workspace.ts";

const [directory = ".", ...options] = process.argv.slice(2);
const tests: string[] = [];
let port = 4937;
const desktopToken = process.send && /^[a-f0-9]{64}$/.test(process.env.CODEMIND_DESKTOP_TOKEN ?? "")
  ? Buffer.from(process.env.CODEMIND_DESKTOP_TOKEN!, "hex") : undefined;
delete process.env.CODEMIND_DESKTOP_TOKEN;
let scope;
let demo = false;
for (let index = 0; index < options.length; index += 2) {
  const [option, value] = options.slice(index, index + 2);
  if (!value) throw new Error("Usage: node src/dashboard.ts <project> [--port <port>] [--test <project-relative-test>]");
  if (option === "--port" && /^\d+$/.test(value) && Number(value) <= 65535) port = Number(value);
  else if (option === "--test") tests.push(value);
  else if (option === "--scope") scope = JSON.parse(value) as unknown;
  else if (option === "--demo" && value === "fixture" && desktopToken) demo = true;
  else throw new Error("Invalid dashboard option: " + option);
}
const root = resolve(directory);
const workerFile = import.meta.url.endsWith(".ts") ? "./dashboard-worker.ts" : "./dashboard-worker.js";
const cancellation = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(new URL(workerFile, import.meta.url), {
  workerData: { root, tests, cancellation, scope, demo, desktop: Boolean(desktopToken) },
  ...(desktopToken ? { resourceLimits: { maxOldGenerationSizeMb: 3072 } } : {}),
});
let status: IndexStatus = { state: "indexing", revision: 0, watching: false };
let sequence = 0;
let workerError: string | undefined;
let closing = false;
const pending = new Map<number, { resolve: (data: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
function notify(message: object) {
  if (desktopToken && process.connected && !closing) process.send?.(message, () => {});
}
worker.on("message", (message) => {
  if (message.companionDirty) { notify({ type: "companion-dirty" }); return; }
  if (message.status) {
    status = Atomics.load(cancellation, 0) ? { ...message.status, state: "paused", stage: undefined } : message.status;
    notify({ type: "status", status });
    return;
  }
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  clearTimeout(request.timer);
  if (message.error) request.reject(new Error(message.error));
  else request.resolve(message.data);
});
worker.on("error", (error) => {
  workerError = (error as NodeJS.ErrnoException).code === "ERR_WORKER_OUT_OF_MEMORY"
    ? "The analysis worker reached its memory limit. Select a package or reduce the analysis scope and retry."
    : error.message;
  status = { ...status, state: "error", error: workerError };
  notify({ type: "status", status });
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(error);
  }
  pending.clear();
});

function send(operation: unknown, companion = false) {
  return new Promise((resolve, reject) => {
    if (workerError) { reject(new Error(workerError)); return; }
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("The analysis request timed out."));
    }, companion ? 12_000 : 110_000);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, operation, companion });
  });
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/collaboration.js", ["collaboration.js", "text/javascript; charset=utf-8"]],
  ["/analysis.js", ["analysis.js", "text/javascript; charset=utf-8"]],
  ["/contracts.js", ["contracts.js", "text/javascript; charset=utf-8"]],
  ["/contract-draft.js", ["contract-draft.js", "text/javascript; charset=utf-8"]],
  ["/arena.js", ["arena.js", "text/javascript; charset=utf-8"]],
  ["/verification.js", ["verification.js", "text/javascript; charset=utf-8"]],
  ["/workflow.js", ["workflow.js", "text/javascript; charset=utf-8"]],
  ["/i18n.js", ["i18n.js", "text/javascript; charset=utf-8"]],
].map(([path, [file, type]]) => [path, { data: readFileSync(new URL("../web/" + file, import.meta.url)), type }]));

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readPayload(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > 400 * 1024) throw new Error("Dashboard request exceeds its size limit.");
    chunks.push(chunk);
  }
  const action = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const contract = typeof action?.name === "string" && action.name.startsWith("contract_") && bytes <= 128 * 1024;
  if (bytes > 16_384 && !contract && action?.name !== "rules_preview" && action?.name !== "rules_save") throw new Error("Dashboard request exceeds 16 KiB.");
  return action;
}

const server = createServer({ requestTimeout: 15_000 }, async (request, response) => {
  const host = "127.0.0.1:" + port;
  if (request.headers.host !== host) { json(response, 403, { error: "Unexpected dashboard host." }); return; }
  if (desktopToken) {
    const supplied = request.headers["x-codemind-session"];
    if (typeof supplied !== "string" || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(desktopToken, Buffer.from(supplied, "hex"))) {
      json(response, 403, { error: "The desktop session is required." });
      return;
    }
  }
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors " +
    (desktopToken ? "codemind://app" : "'none'"));
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  const path = (request.url ?? "/").split("?")[0];
  if (request.method === "GET" && path === "/api/status") { json(response, 200, status); return; }
  if (request.method === "POST" && path === "/api") {
    if (request.headers.origin !== "http://" + host || request.headers["content-type"]?.split(";")[0] !== "application/json") {
      json(response, 403, { error: "Dashboard actions require the local origin." });
      return;
    }
    try {
      const action = await readPayload(request);
      if (action?.name === "pause_analysis" || action?.name === "resume_analysis") {
        if (workerError) throw new Error(workerError);
        const pause = action.name === "pause_analysis";
        Atomics.store(cancellation, 0, Number(pause));
        status = { ...status, state: pause ? "paused" : "indexing", stage: pause ? undefined : "discovery", error: undefined };
        worker.postMessage({ control: action.name });
        notify({ type: "status", status });
        json(response, 200, status);
      } else json(response, 200, await send(action));
    } catch (error) {
      json(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  const asset = request.method === "GET" && assets.get(path);
  if (asset) {
    response.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-cache" });
    response.end(asset.data);
  } else if (request.method === "GET" && path === "/favicon.ico") {
    response.writeHead(204).end();
  } else {
    json(response, 404, { error: "Page not found." });
  }
});

server.once("error", (error) => {
  console.error(error.message);
  notify({ type: "error", code: (error as NodeJS.ErrnoException).code ?? "SERVER" });
  process.exitCode = 1;
  shutdown();
});
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") return;
  port = address.port;
  notify({ type: "ready", port, status });
  console.log("CodeMind http://127.0.0.1:" + port);
  console.log("Project " + root);
});
function shutdown() {
  if (closing) return;
  closing = true;
  server.close();
  server.closeAllConnections();
  Atomics.store(cancellation, 0, 1);
  if (worker.threadId === -1) {
    if (process.connected) process.disconnect?.();
    return;
  }
  worker.postMessage({ control: "shutdown" });
  const timeout = setTimeout(() => { void worker.terminate(); }, 5_000);
  timeout.unref();
  worker.once("exit", () => {
    clearTimeout(timeout);
    if (process.connected) process.disconnect?.();
  });
}
if (desktopToken) {
  process.on("message", (message) => {
    if (closing || !message || typeof message !== "object" || !("type" in message)) return;
    if (message.type === "shutdown") shutdown();
    if (message.type === "companion-status" && "id" in message && Number.isSafeInteger(message.id)) {
      const { id } = message;
      void send(null, true).then((facts) => notify({ type: "companion-status", id, facts }),
        () => notify({ type: "companion-status", id, facts: { ready: false } }));
    }
  });
  process.once("disconnect", shutdown);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
