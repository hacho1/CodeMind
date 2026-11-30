import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const [server, directory, reportPath, symbol = "transform", file = "packages/unit-0/src/p000.ts", count = "30", ...flags] = process.argv.slice(2);
assert(server && directory && reportPath && Number.isInteger(+count) && +count > 0,
  "Usage: node bench/repeat-mcp.mjs server.ts scratch-project report.json [symbol] [file] [repeats] [--edit]");
const root = resolve(directory);
const report = { node: process.version, platform: process.platform, repeats: +count, startedAt: new Date().toISOString() };
const requests = [
  ["get_project_overview", {}],
  ["search_symbols", { query: symbol, limit: 12 }],
  ["get_relevant_context", { symbol, file, maxBytes: 8500, includeCode: true }],
];
const summarize = (list) => {
  const values = list.filter((item) => !item.error).map((item) => item.ms).sort((a, b) => a - b);
  const kth = (fraction) => values[Math.ceil(fraction * values.length) - 1];
  const median = values.length % 2 === 0 ? (kth(0.5) + values[values.length / 2]) / 2 : kth(0.5);
  return { median: values.length ? median : null, p95: kth(0.95) ?? null, max: values.at(-1) ?? null,
    failures: list.length - values.length, minBytes: Math.min(...list.map(({ bytes }) => bytes ?? Infinity)),
    maxBytes: Math.max(...list.map(({ bytes }) => bytes ?? 0)) };
};

async function connect(args = []) {
  const start = performance.now();
  const client = new Client({ name: "codemind-performance-benchmark", version: "0.4.1" });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [resolve(server), root, ...args], env: { CODEMIND_PROFILE_PATH: resolve(reportPath) + ".trace.jsonl" }, stderr: "pipe" });
  transport.stderr?.resume();
  await client.connect(transport);
  return { client, ms: Math.round(performance.now() - start), pid: transport.pid };
}

async function call(client, [name, args]) {
  const start = performance.now();
  try {
    const response = await client.callTool({ name, arguments: args }, { timeout: 120_000 });
    const data = response.structuredContent;
    if (response.isError || !data) throw new Error(response.content?.[0]?.text ?? "Invalid MCP response");
    return { ms: Math.round(performance.now() - start), bytes: Buffer.byteLength(JSON.stringify(data)),
      responseBytes: Buffer.byteLength(JSON.stringify(response)), index: name === "get_index_status" ? data : data.index,
      query: data.query, items: data.items?.length, duplicate: data.packet?.duplicate };
  } catch (error) {
    return { ms: Math.round(performance.now() - start), error: String(error).slice(0, 180) };
  }
}

const status = ["get_index_status", {}];
const cache = join(root, ".codemind", "analysis-v1.json");
try { await rename(cache, cache + ".before-repeat-" + Date.now()); } catch (error) { if (error.code !== "ENOENT") throw error; }
const cold = await connect();
try { report.cold = { connectMs: cold.ms, first: await call(cold.client, status) }; }
finally { await cold.client.close(); }
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2));
const warm = await connect();
try {
  report.warm = { connectMs: warm.ms, first: await call(warm.client, status) };
  await writeFile(resolve(reportPath), JSON.stringify(report, null, 2));
  report.samples = Object.fromEntries(requests.map(([name]) => [name, []]));
  for (let iteration = 0; iteration < +count; iteration++) {
    for (const request of requests) report.samples[request[0]].push(await call(warm.client, request));
  }
  report.summary = Object.fromEntries(Object.entries(report.samples).map(([name, items]) => [name, summarize(items)]));
  if (flags.includes("--inspect")) {
    report.project = {};
    for (const name of ["get_project_overview", "get_project_structure"]) {
      const result = await warm.client.callTool({ name, arguments: {} }, { timeout: 120_000 });
      report.project[name] = result.structuredContent ?? { error: result.content?.[0]?.text };
    }
  }
  report.contextLevels = {};
  if (process.env.CODEMIND_MEASURE_LEVELS === "1") {
    for (const level of ["summary", "evidence", "source"]) {
      const [name, args] = requests.at(-1);
      const incoming = { ...args, level };
      delete incoming.includeCode;
      const values = [];
      for (let sample = 0; sample < 5; sample++) values.push(await call(warm.client, [name, incoming]));
      report.contextLevels[level] = { samples: values, ...summarize(values) };
    }
    const [name, args] = requests.at(-1);
    const start = performance.now();
    const source = await warm.client.callTool({ name, arguments: { ...args, level: "source" } });
    const known = source.structuredContent?.packet?.fingerprint;
    if (known) {
      report.contextDedup = { sourceMs: Math.round(performance.now() - start), bytes: source.structuredContent.bytes,
        ack: await call(warm.client, [name, { ...args, level: "source", knownPacket: known }]) };
    }
  }
  if (process.platform === "win32" && warm.pid) {
    const rss = spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${Number(warm.pid)}).WorkingSet64`],
      { encoding: "utf8", windowsHide: true });
    report.warm.rssMiB = Math.round(Number(rss.stdout?.trim()) / 1048576) || null;
  }
  if (flags.includes("--edit")) {
    const edit = join(root, file);
    const original = await readFile(edit, "utf8");
    try {
      await writeFile(edit, original + "\n// Isolated benchmark edit\n");
      report.afterEdit = { first: await call(warm.client, requests[0]), strict: await call(warm.client, requests[2]),
        next: await call(warm.client, requests[0]) };
    } finally { await writeFile(edit, original); }
  }
  if (flags.includes("--dual")) {
    const start = performance.now();
    const worker = new Worker(new URL("../src/dashboard-worker.ts", import.meta.url), {
      workerData: { root, tests: [], cancellation: new Int32Array(new SharedArrayBuffer(4)) },
    });
    const ready = (after = 0) => new Promise((resolve, reject) => {
      const deadline = setTimeout(() => finish(new Error("Dashboard analysis timed out")), 120_000);
      const onError = (error) => finish(error);
      const onMessage = ({ status }) => {
        if (status?.state === "error") finish(new Error(status.error));
        else if (status?.freshness?.state === "Fresh" && status.revision > after) finish(undefined, status);
      };
      const finish = (error, status) => {
        clearTimeout(deadline);
        worker.off("message", onMessage).off("error", onError);
        if (error) reject(error);
        else resolve(status);
      };
      worker.on("message", onMessage).on("error", onError);
    });
    const initialized = ready();
    const edit = join(root, file);
    const original = await readFile(edit, "utf8");
    try {
      const before = await initialized;
      const uiStartupMs = Math.round(performance.now() - start);
      const update = ready(before.revision);
      const editStart = performance.now();
      await writeFile(edit, original + "\nexport const benchmarkSharedIndexMarker = true;\n");
      const [ui, mcp] = await Promise.all([update, call(warm.client, status)]);
      report.dual = { uiStartupMs, editElapsedMs: Math.round(performance.now() - editStart),
        dashboard: { before, after: ui }, mcp: { before: report.warm.first, after: mcp } };
    } finally { await worker.terminate(); await writeFile(edit, original); }
  }
} finally { await warm.client.close(); }
if (process.env.CODEMIND_MEASURE_LEVELS === "1") {
  report.profiles = [];
  for (const profile of ["essential", "collaboration", "full"]) {
    for (const writes of [false, true]) {
      const { client } = await connect(["--profile=" + profile, ...(writes ? ["--allow-writes"] : [])]);
      try {
        const { tools } = await client.listTools();
        report.profiles.push({ profile, requestedWrites: writes, count: tools.length, bytes: Buffer.byteLength(JSON.stringify(tools)),
          permissions: tools.map(({ name, annotations }) => ({ name, write: annotations.readOnlyHint === false })) });
      } finally { await client.close(); }
    }
  }
}
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ summary: report.summary, cold: report.cold, warm: report.warm }, null, 2));
