import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const here = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(import.meta.url);
const engine = join(here, "src/workspace.ts");
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const [command, ...args] = process.argv.slice(2);

if (command === "--compare-edit") {
  const [directory, selected] = args;
  const root = await realpath(resolve(directory));
  const scratch = await realpath(resolve(here, ".codemind-bench"));
  const relativeRoot = relative(scratch, root).replaceAll("\\", "/");
  assert.match(relativeRoot, /^performance-[a-zA-Z0-9]+\/(?:small|monorepo)$/);
  assert.match(selected, /^(?:src\/core\.ts|packages\/unit-0\/src\/p000\.ts)$/);
  const { Workspace } = await import(pathToFileURL(engine).href);
  const active = new Workspace(root, undefined, { cache: false });
  const fresh = new Workspace(root, undefined, { cache: false });
  const destination = join(root, selected);
  assert.equal(await realpath(destination), destination);
  const original = await readFile(destination, "utf8");
  const edited = original.replace("factor = 2", "factor = 3");
  assert.notEqual(edited, original);
  try {
    active.refresh();
    await writeFile(destination, edited);
    const incremental = active.refresh();
    const full = fresh.refresh();
    assert.equal(hash(incremental.graph), hash(full.graph));
    assert.equal(active.status.metrics.mode, "incremental");
    console.log(JSON.stringify({ equal: true, incremental: active.status.metrics, full: fresh.status.metrics }));
  } finally {
    await writeFile(destination, original);
    active.close();
    fresh.close();
  }
  process.exit(0);
}

if (command === "--sample") {
  const [root, loader, editFile] = args;
  const { Workspace } = await import(pathToFileURL(loader).href);
  const workspace = new Workspace(root);
  try {
    const measure = () => {
      const start = performance.now();
      const state = workspace.refresh();
      return {
        elapsedMs: Math.round(performance.now() - start), files: state.project.sourceNames?.length ?? state.project.sources.size,
        symbols: state.graph.symbols.length, relations: state.graph.relations.length,
        graph: hash(state.graph), rssMiB: Math.round(process.memoryUsage.rss() / 1048576), ...workspace.status.metrics,
      };
    };
    const initial = measure();
    if (editFile) {
      const destination = resolve(root, editFile);
      const old = await readFile(destination, "utf8");
      const next = old.replace("factor = 2", "factor = 3");
      assert.notEqual(next, old);
      try {
        await writeFile(destination, next);
        console.log(JSON.stringify({ initial, edit: measure() }));
      } finally { await writeFile(destination, old); }
    } else console.log(JSON.stringify({ initial }));
  } finally { workspace.close(); }
  process.exit(0);
}

const baseline = command ? resolve(command) : null;
const published = args[0] ? resolve(args[0]) : null;
if (args.length > 1) throw new Error("Usage: node bench/performance.mjs [0.3-checkout] [public-checkout]");
const output = join(here, ".codemind-bench");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "performance-"));
const report = { startedAt: new Date().toISOString(), node: process.version, platform: process.platform, results: [] };
const save = () => writeFile(join(run, "report.json"), JSON.stringify(report, null, 2));
const write = async (root, file, data) => {
  const path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof data === "string" ? data : JSON.stringify(data, null, 2));
};
const config = { compilerOptions: { lib: ["ES5"], types: [], strict: true, target: "ES2024", module: "NodeNext" }, include: ["src/**/*.ts"] };
const small = join(run, "small");
await write(small, "tsconfig.json", config);
await write(small, "package.json", { type: "module", name: "small-fixture" });
await write(small, "src/core.ts", "export function compute(input: number): number { const factor = 2; return input * factor; }\n");
await write(small, "src/view.ts", 'import { compute } from "./core.js"; export const view = () => compute(8);\n');

const multi = join(run, "monorepo");
const packageCount = 8;
const filesPerPackage = 128;
const ids = Array.from({ length: packageCount }, (_, index) => "unit-" + index);
await write(multi, "package.json", { name: "workspace-fixture", private: true, workspaces: ["packages/*"] });
await write(multi, "tsconfig.json", { files: [], references: ids.map((name) => ({ path: "./packages/" + name })) });
for (const [i, name] of ids.entries()) {
  const dir = "packages/" + name;
  const sibling = i !== 0;
  await write(multi, dir + "/package.json", { name: "@fixture/" + name, type: "module" });
  await write(multi, dir + "/tsconfig.json", { ...config, compilerOptions: { ...config.compilerOptions,
    composite: true, rootDir: "./src", outDir: "./dist", ...(sibling ? { paths: { "@fixture/unit-0": ["../unit-0/src/p000.ts"] } } : {}) },
    references: sibling ? [{ path: "../unit-0" }] : [] });
  for (let n = 0; n < filesPerPackage; n++) {
    const file = String(n).padStart(3, "0");
    const parent = String(n - 1).padStart(3, "0");
    const input = n ? 'import { transform as previous } from "./p' + parent + '.js";\n' :
      sibling ? 'import { transform as previous } from "@fixture/unit-0";\n' : "";
    await write(multi, dir + "/src/p" + file + ".ts", input +
      "export interface Row { value: number; name: string }\n" +
      "export function transform(input: number): number { const factor = 2; return " +
      (input ? "previous(input) + factor" : "input * factor") + "; }\n" +
      "export const adapt = (row: Row): number => transform(row.value);\n");
  }
}

async function copyTarget(source, name, dependencies = false) {
  const target = join(run, name);
  const omitted = new Set([".git", ".codemind", ".codemind-bench", ".local", "dist"]);
  await cp(source, target, { recursive: true, filter: (path) => !relative(source, path).split(/[\\/]/).some((part) =>
    omitted.has(part) || (!dependencies && part === "node_modules")) });
  return target;
}
const own = await copyTarget(baseline ?? here, "codemind-source");
await cp(join(here, "node_modules"), join(own, "node_modules"), { recursive: true, dereference: false });
const datasets = [
  { name: "small", root: small, edit: "src/core.ts", symbol: "compute", compare: true },
  { name: "monorepo", root: multi, edit: "packages/unit-0/src/p000.ts", symbol: "transform", compare: true },
  { name: "codemind-source", root: own, compare: true },
];
if (published) {
  const target = await copyTarget(published, "public-source");
  const git = spawnSync("git", ["-c", "safe.directory=" + published.replaceAll("\\", "/"), "rev-parse", "HEAD"],
    { cwd: published, windowsHide: true, encoding: "utf8" });
  const license = (await readFile(join(target, "LICENSE"), "utf8")).split(/\r?\n/)[0].trim();
  datasets.push({ name: "public-source", root: target, compare: true, commit: git.status === 0 ? git.stdout.trim() : null, license });
}

function sample(root, module, edited) {
  const child = spawnSync(process.execPath, [entry, "--sample", root, module, ...(edited ? [edited] : [])], {
    windowsHide: true, encoding: "utf8", timeout: 180_000, maxBuffer: 2_000_000,
  });
  if (child.status !== 0) return { failure: (child.error?.message || child.stderr.split(/\r?\n/).find((line) => line.includes("Error:")) || "Process did not finish").slice(0, 240) };
  return JSON.parse(child.stdout);
}

async function toolLatency(dataset) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(here, "src/server.ts"), dataset.root] });
  const client = new Client({ name: "codemind-performance-benchmark", version: "0.4.0" });
  await client.connect(transport);
  try {
    await client.callTool({ name: "get_index_status", arguments: {} });
    const measurements = [];
    async function call(name, args = {}) {
      const start = performance.now();
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, undefined, JSON.stringify(result.content));
      const returned = result.structuredContent;
      measurements.push({ name, ms: Math.round(performance.now() - start), bytes: Buffer.byteLength(JSON.stringify(returned)),
        ...(name === "get_relevant_context" ? { items: returned.items.length } : {}) });
    }
    await call("get_project_overview");
    await call("search_symbols", { query: dataset.symbol ?? "index", limit: 12 });
    if (dataset.symbol) await call("get_relevant_context", { symbol: dataset.symbol, file: dataset.edit, maxBytes: 8500, includeCode: true });
    return measurements;
  } finally { await client.close(); }
}

for (const dataset of datasets) {
  const item = { name: dataset.name, commit: dataset.commit, license: dataset.license,
    old: baseline && dataset.compare ? sample(dataset.root, join(baseline, "src/workspace.ts"), dataset.edit) : null,
    cold: sample(dataset.root, engine), warm: sample(dataset.root, engine, dataset.edit) };
  if (item.cold.initial && item.warm.initial) {
    assert.equal(item.warm.initial.mode, "cache", dataset.name);
    assert.equal(item.warm.initial.graph, item.cold.initial.graph, dataset.name);
    item.mcp = await toolLatency(dataset);
  }
  report.results.push(item);
  await save();
  console.log(dataset.name + " " + JSON.stringify(item));
}
console.log("Performance report " + join(run, "report.json"));
