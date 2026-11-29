import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { IndexStatus } from "./workspace.ts";

const [directory = ".", ...options] = process.argv.slice(2);
const tests: string[] = [];
let port = 4937;
for (let index = 0; index < options.length; index += 2) {
  const [option, value] = options.slice(index, index + 2);
  if (!value) throw new Error("Usage: node src/dashboard.ts <project> [--port <port>] [--test <project-relative-test>]");
  if (option === "--port" && /^\d+$/.test(value) && Number(value) <= 65535) port = Number(value);
  else if (option === "--test") tests.push(value);
  else throw new Error("Invalid dashboard option: " + option);
}
const root = resolve(directory);
const workerFile = import.meta.url.endsWith(".ts") ? "./dashboard-worker.ts" : "./dashboard-worker.js";
const cancellation = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(new URL(workerFile, import.meta.url), { workerData: { root, tests, cancellation } });
let status: IndexStatus = { state: "indexing", revision: 0, watching: false };
let sequence = 0;
let workerError: string | undefined;
const pending = new Map<number, { resolve: (data: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
worker.on("message", (message) => {
  if (message.status) {
    status = Atomics.load(cancellation, 0) ? { ...message.status, state: "paused", stage: undefined } : message.status;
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
  workerError = error.message;
  status = { ...status, state: "error", error: workerError };
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(error);
  }
  pending.clear();
});

function send(operation: unknown) {
  return new Promise((resolve, reject) => {
    if (workerError) { reject(new Error(workerError)); return; }
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("The analysis request timed out."));
    }, 110_000);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, operation });
  });
}

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/collaboration.js", ["collaboration.js", "text/javascript; charset=utf-8"]],
  ["/analysis.js", ["analysis.js", "text/javascript; charset=utf-8"]],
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
    if (bytes > 16_384) throw new Error("Dashboard request exceeds 16 KiB.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = createServer({ requestTimeout: 15_000 }, async (request, response) => {
  const host = "127.0.0.1:" + port;
  if (request.headers.host !== host) { json(response, 403, { error: "Unexpected dashboard host." }); return; }
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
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
  process.exitCode = 1;
  void worker.terminate();
});
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") return;
  port = address.port;
  console.log("CodeMind http://127.0.0.1:" + port);
  console.log("Project " + root);
});
function shutdown() {
  server.close();
  void worker.terminate();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
