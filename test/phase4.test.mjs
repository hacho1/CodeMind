import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { architectureRules } from "../src/architecture.ts";
import { Collaboration } from "../src/collaboration.ts";
import { captureBaseline, verify } from "../src/guardian.ts";
import { architectureReport, changeRisks } from "../src/inspection.ts";
import { checkProject } from "../src/project.ts";
import { inspectImpact, nodeDetails } from "../src/queries.ts";
import { Workspace } from "../src/workspace.ts";
import { structure, workspacePackages } from "../src/workspace-queries.ts";
import { fixture, writeSource } from "./fixtures.mjs";

const noCache = (root) => new Workspace(root, undefined, { cache: false });
const json = (value) => JSON.stringify(value, null, 2);
const entry = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const workspaceEntry = new URL("../src/workspace.ts", import.meta.url).href;
const small = {
  "src/core.ts": "export function compute(n: number): number { return n * 2; }",
  "src/consumer.ts": 'import { compute } from "./core.ts"; export function view(): number { return compute(5); }',
};
const moduleOptions = { target: "ES2024", module: "NodeNext", strict: true, types: [], rootDir: "src", outDir: "build", composite: true };

function git(root, ...args) {
  const result = spawnSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"), "-c", "core.hooksPath=.git/empty-hooks",
    "-c", "user.name=CodeMind test", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, windowsHide: true, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

test("configured workspaces resolve project references and JavaScript, with explicit exclusions", (t) => {
  const root = fixture(t, {
    "package.json": json({ name: "storefront", private: true, type: "module", workspaces: ["packages/*"] }),
    "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  - '!packages/hidden'\n",
    "tsconfig.json": json({ files: [], references: [{ path: "./packages/web" }] }),
    "packages/data/package.json": json({ name: "@fixture/data", type: "module" }),
    "packages/data/tsconfig.json": json({ compilerOptions: moduleOptions, include: ["src/**/*.ts"] }),
    "packages/data/src/index.ts": "export function price(n: number): number { return n * 2; }",
    "packages/web/package.json": json({ name: "@fixture/web", type: "module" }),
    "packages/web/tsconfig.json": json({
      compilerOptions: { ...moduleOptions, allowJs: true, checkJs: true, paths: { "@fixture/data": ["../data/src/index.ts"] } },
      include: ["src/**/*"], references: [{ path: "../data" }],
    }),
    "packages/web/src/view.js": 'import { price } from "@fixture/data"; export function display() { return price(5); }',
    "packages/hidden/package.json": json({ name: "ignored" }),
    "packages/hidden/src/old.ts": "const ignored = true;",
    "packages/web/build/stale.ts": "export const compiled = true;",
    "scratch/transient.ts": "export const outsideScope = true;",
  });
  const workspace = noCache(root);
  t.after(() => workspace.close());
  const current = workspace.refresh();
  assert.deepEqual(current.project.sourceNames, ["packages/data/src/index.ts", "packages/web/src/view.js"]);
  assert.equal(current.project.layout.configs.length, 3);
  assert.equal(checkProject(current.project).passed, true, JSON.stringify(checkProject(current.project).diagnostics));
  assert.ok(current.graph.local.some(({ file, imports }) => file.endsWith("view.js") && imports.endsWith("index.ts")));
  const impact = inspectImpact(current, { symbol: "price", file: "packages/data/src/index.ts" });
  assert.ok(impact.direct.some(({ file }) => file.endsWith("view.js")));
  assert.deepEqual(structure(workspace).languages, { typescript: 1, javascript: 1 });
  assert.ok(structure(workspace).outsideScope.items.includes("scratch/transient.ts"));
  assert.ok(workspacePackages(workspace).connections.items.some(({ from, to }) => from === "packages/web" && to === "packages/data"));
  assert.ok(!workspacePackages(workspace).packages.items.some(({ name }) => name === "ignored"));

  const jsRoot = fixture(t, {
    "jsconfig.json": json({ compilerOptions: { checkJs: true, types: [], lib: ["ES5"] }, include: ["src/**/*.js"] }),
    "src/value.js": "export const value = 1;",
  });
  rmSync(join(jsRoot, "tsconfig.json"));
  const javascript = noCache(jsRoot);
  try { assert.deepEqual(javascript.refresh().project.sourceNames, ["src/value.js"]); }
  finally { javascript.close(); }
});

test("persistent index survives a new process and rejects changed dependencies or corrupted bytes", async (t) => {
  const root = fixture(t, {
    "src/core.ts": 'import type { Qty } from "units"; export const total: Qty = 2;',
    "node_modules/units/package.json": json({ name: "units", types: "./index.d.ts" }),
    "node_modules/units/index.d.ts": "export type Qty = number;",
  });
  const read = () => {
    const program = 'import { Workspace } from ' + JSON.stringify(workspaceEntry) +
      '; const w=new Workspace(process.argv[1]); try { const i=w.refresh(); console.log(JSON.stringify({mode:w.status.metrics.mode, cache:w.status.metrics.cache, fingerprint:i.snapshot.fingerprint, graph:i.graph.symbols.map(s=>s.id), errors:i.project.scopes[0].program.getSemanticDiagnostics().length})); } finally { w.close(); }';
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", program, root], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "", err = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => out += chunk);
      child.stderr.setEncoding("utf8").on("data", (chunk) => err += chunk);
      once(child, "close").then(([code]) => {
        if (code !== 0) reject(new Error(err));
        else { try { resolve(JSON.parse(out)); } catch (error) { reject(error); } }
      }, reject);
    });
  };
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.errors, 0);
  const warm = await read();
  assert.equal(warm.mode, "cache");
  assert.equal(warm.fingerprint, first.fingerprint);
  assert.deepEqual(warm.graph, first.graph);
  writeSource(root, "node_modules/units/index.d.ts", "export type Qty = string;");
  const changed = await read();
  assert.equal(changed.cache, "invalidated");
  assert.equal(changed.errors, 1);
  assert.notEqual(changed.fingerprint, warm.fingerprint);
  writeSource(root, ".codemind/analysis-v1.json", "incomplete file");
  const repaired = await read();
  assert.equal(repaired.cache, "invalidated");
  assert.deepEqual(repaired.graph, warm.graph);
});

test("safe source edits and all full fallbacks match a fresh graph", (t) => {
  const root = fixture(t, small, { lib: ["ES5"] });
  git(root, "init", "--quiet", "-b", "base");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--no-gpg-sign", "-m", "Starter");
  const workspace = noCache(root);
  t.after(() => workspace.close());
  workspace.refresh();
  const core = (code) => writeSource(root, "src/core.ts", code);
  const scenarios = [
    ["body", () => core("export function compute(n: number): number { const factor = 3; return n * factor; }")],
    ["invalid body", () => core("export function compute(n: number): number { const factor = ; return n * factor; }")],
    ["name", () => core("export function multiplier(n: number): number { return n * 3; }")],
    ["parameter", () => core("export function multiplier(n: number, factor: number): number { return n * factor; }")],
    ["return", () => core("export function multiplier(n: number, factor: number): string { return String(n * factor); }")],
    ["interface", () => core("export interface Row { size: number } export function multiplier(row: Row): string { return String(row.size); }")],
    ["add file and edge", () => {
      writeSource(root, "src/math.ts", "export const unit = 7;");
      core('export { unit } from "./math.ts"; export function multiplier(n: number): number { return n; }');
    }],
    ["remove edge", () => core("export function multiplier(n: number): number { return n; }")],
    ["move file", () => renameSync(join(root, "src/math.ts"), join(root, "src/moved.ts"))],
    ["delete file", () => rmSync(join(root, "src/moved.ts"))],
    ["configuration", () => writeSource(root, "tsconfig.json", json({ compilerOptions: { strict: true, types: [], lib: ["ES5"] }, include: ["src/core.ts"] }))],
    ["branch", () => git(root, "switch", "-c", "verified-next")],
  ];
  for (const [label, mutate] of scenarios) {
    mutate();
    const actual = workspace.refresh();
    assert.equal(workspace.status.metrics.mode, label === "body" ? "incremental" : "full", label);
    if (label === "body") assert.equal(workspace.status.metrics.reanalyzedFiles, 1);
    const fresh = noCache(root);
    try {
      const expected = fresh.refresh();
      assert.deepEqual(actual.graph, expected.graph, label);
    } finally { fresh.close(); }
  }
});

const policy = {
  version: 1, rules: [
    { id: "ui-to-data", name: "UI uses the service", kind: "dependency", from: ["src/ui/**"], deny: ["src/data/**"], severity: "error",
      except: [{ from: "src/ui/allowed.ts", to: "src/data/db.ts", reason: "Legacy adapter" }] },
    { id: "cycle", name: "No static cycles", kind: "cycle" },
    { id: "protected", name: "Stable data module", kind: "protected", paths: ["src/data/db.ts"] },
  ],
};
const layers = {
  "codemind.rules.json": json(policy),
  "src/data/db.ts": "export function stock(): number { return 2; }",
  "src/service/stock.ts": 'import { stock } from "../data/db.ts"; export function available(): number { return stock(); }',
  "src/ui/view.ts": 'import { available } from "../service/stock.ts"; export function view(): number { return available(); }',
  "src/ui/allowed.ts": 'export { stock } from "../data/db.ts";',
};

test("Architecture Guardian locates new violations, honors exceptions, integrates with verification, and reports resolution", async (t) => {
  let workspace;
  let local;
  t.after(() => { local?.close(); workspace?.close(); });
  const root = fixture(t, layers, { lib: ["ES5"] });
  writeSource(root, "codemind.rules.json", "\uFEFF" + json(policy));
  workspace = noCache(root);
  local = new Collaboration(workspace);
  const remembered = local.recordMemory({ kind: "rule", title: "Use service", body: "The UI delegates to the service.", files: ["src/ui/view.ts"] },
    { channel: "dashboard", label: "test-user" });
  captureBaseline(workspace);
  assert.equal(architectureReport(workspace).violations.total, 0);
  writeSource(root, "src/ui/view.ts", 'import { stock } from "../data/db.ts"; export function view(): number { return stock(); }');
  writeSource(root, "src/data/db.ts", 'import { available } from "../service/stock.ts"; export function stock(): number { return 3; } export const cycle = available;');
  const report = architectureReport(workspace);
  assert.deepEqual(report.added.items.map(({ ruleId }) => ruleId).sort(), ["cycle", "protected", "ui-to-data"]);
  const issue = report.violations.items.find(({ ruleId }) => ruleId === "ui-to-data");
  assert.deepEqual(issue.location, { file: "src/ui/view.ts", line: 1, column: 23 });
  assert.equal(issue.target, "src/data/db.ts");
  const verified = await verify(workspace, [], false);
  assert.equal(verified.architecture.added.total, 3);
  const risks = changeRisks(workspace, {}, local);
  assert.ok(risks.architecture.issues.items.some(({ ruleId }) => ruleId === "ui-to-data"));
  assert.equal(risks.recordsToReview.items[0].id, remembered.id);
  captureBaseline(workspace);
  writeSource(root, "src/ui/view.ts", layers["src/ui/view.ts"]);
  assert.ok(architectureReport(workspace).resolved.items.some(({ ruleId }) => ruleId === "ui-to-data"));
  writeSource(root, "codemind.rules.json", '{"version":2}');
  assert.equal(architectureRules(root).state, "invalid");
  assert.equal(architectureReport(workspace).configuration.state, "invalid");
});

test("new MCP tools return current evidence, existing reads remain, and context limits are enforced", async (t) => {
  const client = new Client({ name: "codemind-stage4-test", version: "1.0.0" });
  t.after(() => client.close());
  const root = fixture(t, { ...layers, "src/ui/view.ts": 'import { stock } from "../data/db.ts"; export const screen = stock();' },
    { lib: ["ES5"] });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, root] }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  };
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 35);
  assert.ok(tools.every(({ annotations, outputSchema }) => annotations.readOnlyHint && outputSchema.type === "object"));
  assert.equal((await call("get_project_structure")).configs.total, 1);
  assert.equal((await call("get_workspace_packages")).packages.total, 1);
  assert.equal((await call("get_analyzer_capabilities")).languages.find(({ id }) => id === "javascript").level, "experimental");
  assert.ok((await call("get_architecture_rules", { file: "src/ui/view.ts" })).rules.items.some(({ id }) => id === "ui-to-data"));
  assert.equal((await call("check_architecture_violations")).violations.total, 1);
  assert.equal((await call("get_change_risks")).architecture.issues.total, 1);
  assert.ok((await call("get_dependency_path", { from: "src/ui/view.ts", to: "src/data/db.ts", depth: 2 })).found);
  assert.equal((await call("get_graph_changes")).changes, null);
  const context = await call("get_relevant_context", { symbol: "screen", file: "src/ui/view.ts", includeMemory: false, includeTests: false, maxFiles: 1, limit: 10, maxBytes: 2000 });
  assert.equal(context.bytes, Buffer.byteLength(JSON.stringify(context)));
  assert.equal(context.items.filter(({ kind }) => kind === "source").length, 1);
  assert.ok(context.items.some(({ kind }) => kind === "rule"));
  const forbidden = await client.callTool({ name: "get_architecture_rules", arguments: { file: "../outside.ts" } });
  assert.equal(forbidden.isError, true);
});

test("pausing the index retains the last valid graph and out-of-root junctions are excluded", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "codemind-junction-"));
  const root = join(scratch, "project");
  const outside = join(scratch, "unrelated");
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  writeSource(root, "tsconfig.json", json({ compilerOptions: { strict: true, types: [], lib: ["ES5"] }, include: ["src/**/*.ts"] }));
  for (const [name, text] of Object.entries(small)) writeSource(root, name, text);
  writeSource(outside, "src/elsewhere.ts", "export const privateFixtureValue = 1;");
  symlinkSync(join(outside, "src"), join(root, "src/outside"), process.platform === "win32" ? "junction" : "dir");
  let pause = false;
  const workspace = new Workspace(root, undefined, { cache: false, cancelled: () => pause });
  t.after(() => workspace.close());
  const first = workspace.refresh();
  assert.ok(!first.project.sourceNames.some((file) => file.includes("outside")));
  assert.throws(() => nodeDetails(first, "src/outside/elsewhere.ts", true), /indexed/);
  pause = true;
  writeSource(root, "src/core.ts", "export function compute(n: number): number { return n * 6; }");
  assert.throws(() => workspace.refresh(), /paused/);
  assert.equal(workspace.status.state, "paused");
  assert.equal(workspace.current, first);
  pause = false;
  assert.notEqual(workspace.refresh().snapshot.fingerprint, first.snapshot.fingerprint);
});
