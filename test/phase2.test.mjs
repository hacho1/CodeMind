import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { agentActivity } from "../src/state.ts";
import { captureBaseline, snapshotDiff, testPolicy, verify } from "../src/guardian.ts";
import { checkProject, openProject } from "../src/project.ts";
import { inspectImpact, searchSymbols } from "../src/queries.ts";
import { buildGraph } from "../src/relations.ts";
import { Workspace } from "../src/workspace.ts";
import { fixture, until, writeSource } from "./fixtures.mjs";

test("TypeScript confirms cross-file, aliased, inherited, nested, generic and async relations", (t) => {
  const root = fixture(t, {
    "src/core.ts": `
export interface Item { value: number }
export interface Formatter { format(item: Item): string }
export class Base { format(item: Item) { return String(item.value); } }
export async function lookup<T extends Item>(value: T) { return value.value; }
export const lab = { lookup };
`,
    "src/strong.ts": `
import { Base, type Formatter, type Item } from "@domain/core";
export class Strong extends Base implements Formatter { override format(item: Item) { return super.format(item); } }
`,
    "src/public.ts": 'export { lookup as price } from "@domain/core";',
    "src/use.ts": 'import { price as sum } from "./public.ts"; export async function report() { async function nested() { return await sum({value: 8}); } return nested(); }',
    "src/unrelated.ts": 'export function lookup(value: string) { return value.length; }',
    "src/method.ts": 'import { lab } from "./core.ts"; export const viaObject = () => lab.lookup({value: 3});',
    "src/dynamic.ts": "export function dynamic(name: string) { return import(name); }",
    "src/a.ts": 'import { b } from "./b.ts"; export function a(level: number): number { return level ? b(level - 1) : 0; }',
    "src/b.ts": 'import { a } from "./a.ts"; export function b(level: number): number { return level ? a(level - 1) : 0; }',
  }, { paths: { "@domain/*": ["./src/*.ts"] } });
  const ws = new Workspace(root);
  try {
    const index = ws.refresh();
    assert.equal(checkProject(index.project).passed, true, JSON.stringify(checkProject(index.project).diagnostics));
    const symbol = (name, file) => index.graph.symbols.find((node) => node.qualifiedName === name && node.file === file).id;
    const nested = symbol("report.nested", "src/use.ts");
    const lookup = symbol("lookup", "src/core.ts");
    const strong = symbol("Strong", "src/strong.ts");
    const edge = (from, to, kind) => index.graph.relations.find((item) => item.from === from && item.to === to && item.kind === kind);
    assert.equal(edge(nested, lookup, "calls")?.file, "src/use.ts");
    assert.ok(edge(symbol("viaObject", "src/method.ts"), lookup, "calls"));
    assert.equal(edge(nested, symbol("lookup", "src/unrelated.ts"), "calls"), undefined);
    assert.ok(edge(strong, symbol("Base", "src/core.ts"), "extends"));
    assert.ok(edge(strong, symbol("Formatter", "src/core.ts"), "implements"));
    assert.ok(edge(lookup, symbol("Item", "src/core.ts"), "reference"));
    assert.ok(edge("file:src/public.ts", "file:src/core.ts", "re-export"));
    assert.ok(index.graph.uncertain.some(({ file, kind }) => file === "src/dynamic.ts" && kind === "dynamic-import"));
    assert.deepEqual(index.graph.cycles, [["src/a.ts", "src/b.ts"]]);
    assert.equal(new Set(index.graph.symbols.map(({ id }) => id)).size, index.graph.symbols.length);
    const impact = inspectImpact(index, { symbol: "lookup", file: "src/core.ts" });
    assert.ok(impact.direct.some(({ file }) => file === "src/use.ts"));
    assert.ok(impact.relatedSymbols.items.some(({ id }) => id === nested));
    assert.equal(searchSymbols(index, { query: "lookup", limit: 1 }).nextOffset, 1);
  } finally { ws.close(); }
});

test("text edits reuse unchanged compiler sources and replace only changed declarations", (t) => {
  const root = fixture(t, { "src/alpha.ts": "export const alpha = 1;", "src/beta.ts": "export const beta = 2;" });
  const session = openProject(root);
  try {
    const first = session.refresh();
    assert.equal(session.refresh(), first);
    writeSource(root, "src/beta.ts", "export const newer = 3;");
    const next = session.refresh();
    assert.equal(next.sources.get("src/alpha.ts"), first.sources.get("src/alpha.ts"));
    assert.notEqual(next.sources.get("src/beta.ts"), first.sources.get("src/beta.ts"));
    assert.ok(buildGraph(next).symbols.some(({ name }) => name === "newer"));
    assert.ok(!buildGraph(next).symbols.some(({ name }) => name === "beta"));
  } finally { session.close(); }
});

test("watch detects create, edit, delete, rename, Git switch, stale and recovery", async (t) => {
  const root = fixture(t, { "src/alpha.ts": "export const alpha = 1;", "src/anchor.ts": "export const anchor = 9;" });
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"),
      "-c", "user.name=CodeMind Test", "-c", "user.email=test@example.invalid", ...args], { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "--quiet", "-b", "before");
  git("add", "--all");
  git("commit", "--quiet", "--no-gpg-sign", "--no-verify", "-m", "fixture");
  const statuses = [];
  const ws = new Workspace(root, ({ state }) => statuses.push(state));
  ws.startWatching();
  try {
    ws.refresh();
    const recorded = (kind, path) => ws.changes.find(({ changes }) => changes.files.some((entry) => entry.kind === kind && entry.path === path));
    writeSource(root, "src/added.ts", "export const fresh = 3;");
    await until(() => recorded("added", "src/added.ts"), "new file was not indexed");
    writeSource(root, "src/alpha.ts", "export const alpha = 2;");
    const modified = await until(() => recorded("modified", "src/alpha.ts"), "content edit was not indexed");
    assert.equal(modified.author, "unknown");
    assert.match(snapshotDiff(modified.before, modified.after, "src/alpha.ts").after[0], /2/);
    renameSync(join(root, "src/added.ts"), join(root, "src/moved.ts"));
    await until(() => recorded("renamed", "src/moved.ts"), "rename was not detected");
    rmSync(join(root, "src/moved.ts"));
    await until(() => recorded("deleted", "src/moved.ts"), "delete was not detected");
    git("switch", "-c", "after");
    await until(() => ws.changes.some(({ branch, changes }) => branch === "after" && changes.branchChanged), "branch switch was not detected");
    const config = readFileSync(join(root, "tsconfig.json"), "utf8");
    writeSource(root, "tsconfig.json", "{broken");
    await until(() => ws.status.state === "error", "broken config did not mark the existing graph stale");
    assert.ok(ws.current.graph.symbols.some(({ name }) => name === "alpha"));
    writeSource(root, "tsconfig.json", config);
    await until(() => ws.status.state === "ready", "the index did not recover");
    if (ws.status.watching) assert.ok(statuses.includes("stale"));
  } finally { ws.close(); }
});

test("Guardian compares existing and new errors and measures explicitly approved tests", async (t) => {
  const root = fixture(t, {
    "src/core.ts": "export const scale = (input: number) => input * 2;",
    "src/view.ts": 'import { scale } from "./core.ts"; export const display = () => scale(2);',
    "src/old.ts": 'export const existing: number = "old";',
    "test/view.test.mjs": 'import assert from "node:assert/strict"; import { display } from "../src/view.ts"; assert.equal(display(), 4);',
  });
  const ws = new Workspace(root);
  try {
    const approved = testPolicy(root, ["test/view.test.mjs"]);
    assert.throws(() => testPolicy(root, ["package.json"]), /Invalid project-relative test file/);
    assert.equal(captureBaseline(ws).errors, 1);
    writeSource(root, "src/core.ts", "export const scale = (input: number) => input * 3;");
    writeSource(root, "src/new.ts", 'export const introduced: number = "new";');
    const withoutTests = await verify(ws, approved, false);
    assert.equal(withoutTests.tests, null);
    const report = await verify(ws, approved, true);
    assert.equal(report.diagnostics.existing.total, 1);
    assert.equal(report.diagnostics.introduced.total, 1);
    assert.deepEqual(report.needsFix, ["src/new.ts"]);
    assert.ok(report.review.some(({ file }) => file === "src/view.ts"));
    assert.ok(report.relatedTests.some(({ file, related }) => file === "test/view.test.mjs" && related));
    assert.equal(report.tests.passed, false, report.tests.output);
    assert.equal(report.tests.exitCode, 1);
    assert.equal(report.current, true);
    const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
    const independent = spawnSync(process.execPath, [tsc, "-p", root, "--pretty", "false"], { encoding: "utf8", windowsHide: true });
    assert.equal(independent.status, 2);
    assert.equal((independent.stdout.match(/error TS2322/g) ?? []).length, report.compiler.errorCount);
  } finally { ws.close(); }
});

test("STDIO exposes schemas, paginated tools, real activity and live changes", async (t) => {
  const root = fixture(t, {
    "src/core.ts": "export const compute = (input: number) => input + 1;",
    "src/consumer.ts": 'import { compute as call } from "./core.ts"; export function use() { return call(2); }',
  });
  const client = new Client({ name: "codemind-schemas-test", version: "1.0.0" });
  const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, root] }));
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.ok(result.structuredContent, name + " had no structured output");
    return result.structuredContent;
  };
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.length >= 11);
    assert.ok(tools.every(({ annotations }) => annotations.readOnlyHint));
    assert.ok(tools.every(({ inputSchema, outputSchema }) => inputSchema.type === "object" && outputSchema.type === "object"));
    assert.equal((await call("get_project_overview")).fileCount, 2);
    const result = await call("search_symbols", { query: "compute", limit: 1 });
    assert.equal(result.total, 1);
    const id = result.items[0].id;
    assert.equal((await call("get_symbol_details", { id })).preview, undefined);
    assert.ok((await call("get_symbol_details", { id, includeCode: true })).preview.lines.length > 0);
    assert.equal((await call("get_dependencies", { id: "src/consumer.ts", depth: 1, kind: "import" })).total, 1);
    assert.ok((await call("get_dependents", { id, kind: "calls", depth: 1 })).total > 0);
    assert.ok((await call("analyze_change_impact", { symbol: "compute", file: "src/core.ts" })).directFileCount > 0);
    assert.equal((await call("validate_changes")).passed, true);
    assert.equal((await call("get_index_status")).state, "ready");
    assert.equal((await call("get_related_tests", { files: ["src/core.ts"] })).total, 0);
    assert.equal((await call("get_validation_report")).available, false);
    writeSource(root, "src/core.ts", "export const compute = (input: number) => input + 2;");
    assert.equal((await call("get_changed_files")).items[0].kind, "modified");
    assert.ok(agentActivity(root).calls.some((event) => event.tool === "get_changed_files" && event.status === "ok"));
  } finally { await client.close(); }
});
