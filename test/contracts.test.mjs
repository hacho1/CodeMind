import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { writeSource } from "./fixtures.mjs";
import { Contracts } from "../src/contracts.ts";
import { contractDetail } from "../src/contract-schema.ts";
import { ProjectStore } from "../src/project-store.ts";
import { Workspace } from "../src/workspace.ts";
import { inspectArchitecture } from "../src/architecture.ts";

const signature = "symbol:src/api.ts#report";
const testPath = "test/report.test.mjs";
const originalUi = 'import { report } from "../api.ts";\nexport function panel(): string { return String(report()); }\n';
const normal = 'import { report } from "../api.ts";\nexport function panel(): string { const label = report(); return String(label); }\n';
const direct = 'import { row } from "../data.ts";\nexport function panel(): string { return String(row); }\n';
const api = "export function report(): number { return 12; }\n";
const nodeTest = 'import test from "node:test"; import assert from "node:assert/strict"; import { panel } from "../src/ui/panel.ts"; test("stable report", () => assert.equal(panel(), "12"));\n';
const files = {
  "src/api.ts": api, "src/data.ts": "export const row = 12;\n", "src/ui/panel.ts": originalUi,
  "config/protected.json": '{"stable":true}\n', "notes.txt": "original\n", "hidden/internal.ts": "export const hidden = 8;\n",
  [testPath]: nodeTest, "codemind.rules.json": JSON.stringify({ version: 1, rules: [
    { id: "no-ui-data", name: "Use the service from the UI", kind: "dependency", from: ["src/ui/**"], deny: ["src/data.ts"] },
  ] }),
};
const req = (title, check) => ({ title, required: true, check });
const approvedTests = req("Approved tests", { kind: "tests", files: [testPath] });
const uiSpec = {
  title: "Improve the report display", request: "Change presentation and keep inventory totals.", goal: "Update UI only.", assignee: "codex",
  scope: { mode: "restricted", targets: [{ kind: "glob", value: "src/ui/**" }] },
  protected: [{ kind: "file", value: "config/protected.json" }, { kind: "file", value: testPath },
    { kind: "symbol", value: signature, check: "content" }],
  requirements: [req("API signature", { kind: "api", rule: "public-api", symbols: [signature] }),
    req("Type check", { kind: "diagnostics", rule: "no-new" }),
    req("Architecture check", { kind: "architecture", rule: "no-new" }), approvedTests],
};
const opts = { signal: new AbortController().signal };
const version = ({ id, version, revision }) => ({ id, version, revision });
const get = (service, id, section = "validation", extra = {}) => service.detail(contractDetail.parse({ id, section, ...extra }));

const resources = new Map();
function fixture(t, contents) {
  const temp = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(temp, "codemind-contract-")));
  resources.set(root, []);
  t.after(() => {
    for (const close of resources.get(root)) close();
    resources.delete(root);
    assert.ok(root.startsWith(temp + sep) && root.slice(temp.length + 1).startsWith("codemind-contract-"));
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const [path, body] of Object.entries({
    "package.json": '{"type":"module"}',
    "tsconfig.json": '{"compilerOptions":{"strict":true,"noEmit":true,"target":"ES2024","module":"NodeNext","types":[],"allowImportingTsExtensions":true},"include":["src/**/*.ts"]}',
    ...contents,
  })) writeSource(root, path, body);
  return root;
}

function setup(t, root, scope) {
  const ws = new Workspace(root, undefined, { scope });
  const store = new ProjectStore(ws.root);
  const service = new Contracts(ws, () => store, [testPath]);
  resources.get(root).push(() => { store.close(); ws.close(); });
  return { ws, service, store };
}
function approve(service, spec = uiSpec) {
  const saved = service.save(spec);
  const preview = service.preview(get(service, saved.id, "summary").contract.spec);
  const approved = service.approve(saved, preview.fingerprint);
  return service.decision({ ...approved, action: "activate" });
}
function gitAt(root, ...args) {
  const result = spawnSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"),
    "-c", "user.name=CodeMind fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
}
function capture(report, expected, name, selected) {
  assert.equal(report.outcome, expected, JSON.stringify(report.results));
  if (selected) assert.ok(report.results.some(({ title, status }) => title === selected[0] && status === selected[1]), JSON.stringify(report.results));
  console.log(JSON.stringify({ scenario: name, expected, observed: report.outcome, evidence: report.evidenceCount }));
}

test("contract verification on a Git worktree", { timeout: 120_000 }, async (t) => {
  const root = fixture(t, files);
  gitAt(root, "init", "-q", "-b", "baseline");
  writeSource(root, ".gitignore", ".codemind/\n");
  gitAt(root, "add", "--all");
  gitAt(root, "commit", "-qm", "fixture", "--no-gpg-sign", "--no-verify");
  writeSource(root, "notes.txt", "Pre-existing uncommitted contents.\n");
  const { ws, service } = setup(t, root);
  const { id } = approve(service);
  const validate = (runTests = true) => service.validate(version(get(service, id, "summary").contract), runTests, opts.signal);
  const put = (path, body) => writeSource(root, path, body);

  await t.test("01 allowed edit and 15 preserve the pre-existing Git change", async () => {
    put("src/ui/panel.ts", normal);
    const report = await validate();
    capture(report, "verified", "01");
    assert.ok(report.changes.every(({ path }) => path !== "notes.txt"));
    assert.equal(report.git.preexistingCount, 1);
    console.log(JSON.stringify({ scenario: "15", expected: "unchanged pre-existing edit", observed: report.git.preexistingCount }));
  });
  await t.test("02 actual out-of-scope non-TypeScript edit", async () => {
    put("notes.txt", "Different after approval.\n");
    const report = await validate();
    capture(report, "violated", "02", ["Allowed change scope", "failed"]);
    assert.ok(report.changes.some(({ path, grade }) => path === "notes.txt" && grade === "outside"));
    put("notes.txt", "Pre-existing uncommitted contents.\n");
  });
  await t.test("03 protected file content", async () => {
    put("config/protected.json", '{"stable":false}\n');
    capture(await validate(), "violated", "03", ["Protected boundaries", "failed"]);
    put("config/protected.json", files["config/protected.json"]);
  });
  await t.test("04 protected file deletion", async () => {
    rmSync(join(root, "config/protected.json"));
    capture(await validate(), "violated", "04", ["Protected boundaries", "failed"]);
    put("config/protected.json", files["config/protected.json"]);
  });
  await t.test("05 protected file move reports both paths", async () => {
    const a = join(root, "config/protected.json"), b = join(root, "src/ui/relocated.json");
    assert.ok(a.startsWith(root + sep) && b.startsWith(root + sep));
    renameSync(a, b);
    const report = await validate();
    capture(report, "violated", "05", ["Protected boundaries", "failed"]);
    assert.ok(report.changes.some(({ from, path, grade }) => from === "config/protected.json" && path === "src/ui/relocated.json" && grade === "protected"));
    renameSync(b, a);
  });
  await t.test("06 protected symbol and public API", async () => {
    put("src/api.ts", "export function report(value = 12): number { return value; }\n");
    capture(await validate(), "violated", "06", ["API signature", "failed"]);
    put("src/api.ts", api);
  });
  await t.test("07 real approved test failure", async () => {
    put("src/ui/panel.ts", normal.replace("String(label)", "String(label + 1)"));
    const report = await validate();
    capture(report, "violated", "07", ["Approved tests", "failed"]);
    const { evidence } = get(service, id, "evidence", { limit: 30 });
    assert.ok(evidence.items.some(({ kind, details }) => kind === "test-execution" && details.executed && details.exitCode === 1));
    put("src/ui/panel.ts", normal);
  });
  await t.test("08 unexecuted required test", async () => {
    capture(await validate(false), "review-required", "08", ["Approved tests", "unverified"]);
  });
  await t.test("09 changed test stays blocked despite run approval", async () => {
    const marker = join(root, "test", "should-not-run");
    put(testPath, 'import {writeFileSync} from "node:fs"; writeFileSync(' + JSON.stringify(marker) + ', "unexpected");\n');
    const report = await validate();
    capture(report, "violated", "09", ["Approved tests", "unverified"]);
    assert.equal(existsSync(marker), false);
    put(testPath, nodeTest);
  });
  await t.test("10 new Architecture Guardian finding and repair", async () => {
    put("src/ui/panel.ts", direct);
    capture(await validate(), "violated", "10", ["Architecture check", "failed"]);
    const finding = inspectArchitecture(ws.refresh()).violations[0];
    assert.ok(get(service, id, "evidence", { limit: 30 }).evidence.items.some((row) => row.findingId === finding.id && row.line === finding.location.line));
    put("src/ui/panel.ts", normal);
    capture(await validate(), "verified", "repair");
    assert.ok(get(service, id, "history").reports.items.some(({ outcome }) => outcome === "violated"));
  });
  await t.test("11 pre-existing architecture finding", async () => {
    put("src/ui/panel.ts", direct);
    const other = approve(service);
    capture(await service.validate(version(other), true, opts.signal), "verified", "11", ["Architecture check", "passed"]);
    put("src/ui/panel.ts", normal);
  });
  await t.test("12 incorrect revision rejected", async () => {
    const current = version(get(service, id, "summary").contract);
    await assert.rejects(service.validate({ ...current, revision: current.revision + 1 }, false, opts.signal), /revision/);
    console.log(JSON.stringify({ scenario: "12", expected: "revision rejected", observed: "revision rejected" }));
  });
  await t.test("13 post-verification edit makes evidence stale", async () => {
    const report = await validate();
    put("notes.txt", "Edit after passing verification.\n");
    const { validation } = get(service, id);
    capture(validation, "stale", "13");
    assert.equal(validation.recordedOutcome, "verified");
    assert.throws(() => service.decision({ ...version(get(service, id).contract), action: "accept", reportId: report.id }), /current report/);
    put("notes.txt", "Pre-existing uncommitted contents.\n");
  });
  await t.test("14 revision and reapproval preserve records", async () => {
    const prior = get(service, id);
    const next = service.save({ ...prior.contract.spec, goal: "Revised display goal." }, version(prior.contract));
    assert.equal(next.revision, 2);
    assert.equal(get(service, id).validation, null);
    assert.equal(get(service, id, "validation", { reportId: prior.validation.id }).validation.outcome, "stale");
    assert.throws(() => service.approve(next, prior.contract.baseline.fingerprint.replace(/^./, "x")), /changed/);
    const preview = service.preview(get(service, id).contract.spec);
    const approved = service.approve(next, preview.fingerprint);
    service.decision({ ...approved, action: "activate" });
    capture(await validate(), "verified", "14");
    assert.equal(get(service, id, "history").revisions.total, 2);
  });
});

test("coverage, permissions, manual judgment and actual MCP calls", { timeout: 120_000 }, async (t) => {
  const root = fixture(t, files);
  const { service } = setup(t, root);
  const gate = req("Visual review", { kind: "manual" });
  const row = approve(service, { ...uiSpec, requirements: [...uiSpec.requirements, gate] });
  const read = () => get(service, row.id);
  await t.test("18 Git-less file comparison and 19 manual gate", async () => {
    const report = await service.validate(version(row), true, opts.signal);
    capture(report, "review-required", "19", ["Visual review", "manual-review"]);
    assert.equal(report.git.available, false);
    console.log(JSON.stringify({ scenario: "18", expected: "Git-less file proof", observed: "Git-less file proof" }));
  });
  await t.test("16 excluded required protection is unverified", async () => {
    const { service: scoped } = setup(t, root, { config: null, exclude: ["hidden"] });
    const activated = approve(scoped, { ...uiSpec, protected: [...uiSpec.protected, { kind: "file", value: "hidden/internal.ts" }] });
    capture(await scoped.validate(version(activated), true, opts.signal), "review-required", "16", ["Protected boundaries", "unverified"]);
  });
  await t.test("17 outside path, junction, cross-project IDs and unavailable MCP approval", async () => {
    const otherRoot = fixture(t, files);
    const { service: other } = setup(t, otherRoot);
    assert.throws(() => get(other, row.id), /not found/);
    const alias = join(root, "src", "fixture-link");
    symlinkSync(otherRoot, alias, process.platform === "win32" ? "junction" : "dir");
    try {
      assert.throws(() => service.checkScope(row.id, row.revision, ["../outside.ts"]), /relative|inside/);
      assert.throws(() => service.checkScope(row.id, row.revision, ["src/fixture-link/src/api.ts"]), /junctions/);
    } finally { rmSync(alias, { force: true }); }
    const transport = new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL("../src/server.ts", import.meta.url)), root, "--profile=essential", "--allow-writes"] });
    const cli = new Client({ name: "codemind-contract-readonly-qa", version: "1.0.0" });
    await cli.connect(transport);
    try {
      const { tools } = await cli.listTools();
      assert.ok(tools.some(({ name }) => name === "get_active_contract"));
      assert.ok(tools.every(({ name }) => !/approve|accept_contract|record_contract_statement/.test(name)));
      const answer = await cli.callTool({ name: "get_active_contract", arguments: {} });
      assert.ok(answer.structuredContent, JSON.stringify(answer.content));
      const result = answer.structuredContent;
      assert.ok(result.items.some(({ id }) => id === row.id));
    } finally { await cli.close(); }
    console.log(JSON.stringify({ scenario: "17", expected: "boundary and permissions enforced", observed: "boundary and permissions enforced" }));
  });
  await t.test("20 actual writable MCP records a claim with unverified provenance", async () => {
    const cli = new Client({ name: "codemind-contract-claims-qa", version: "1.0.0" });
    await cli.connect(new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL("../src/server.ts", import.meta.url)), root, "--profile=collaboration", "--allow-writes"] }));
    try {
      const { tools } = await cli.listTools();
      assert.ok(tools.every(({ name }) => !/approve|accept_contract/.test(name)));
      const answer = await cli.callTool({ name: "record_contract_statement", arguments: {
        id: row.id, revision: row.revision, kind: "claim", note: "All criteria are complete.", requirementId: read().contract.spec.requirements.at(-1).id,
      } });
      assert.ok(answer.structuredContent, JSON.stringify(answer.content));
      assert.equal(answer.structuredContent.status, "unverified");
      const current = read();
      capture(current.validation, "review-required", "20");
      assert.ok(get(service, row.id, "history").events.items.some(({ evidence }) => evidence?.origin === "agent-claim" && evidence.fingerprint === null));
      const report = service.review({ ...version(current.contract), reportId: current.validation.id, requirementId: current.contract.spec.requirements.at(-1).id,
        assessment: "passed", note: "Reviewed the visual output." });
      assert.equal(report.outcome, "verified");
      const final = service.decision({ ...version(read().contract), action: "accept", reportId: report.id });
      assert.equal(final.status, "accepted");
    } finally { await cli.close(); }
  });
});

test("verification captures changes during tests and concurrent stale writes", { timeout: 45_000 }, async (t) => {
  const root = fixture(t, { ...files, [testPath]: nodeTest + '\nimport { writeFileSync } from "node:fs"; writeFileSync("observed-side-effect.txt", "changed during tests");\n' });
  const { service } = setup(t, root);
  const { service: second } = setup(t, root);
  const row = approve(service);
  const first = service.validate(version(row), true, opts.signal);
  await assert.rejects(second.validate(version(row), true, opts.signal), /changed|progress/);
  capture(await first, "stale", "during-execution");
  assert.ok(existsSync(resolve(root, "observed-side-effect.txt")));
});

test("holdout boundaries keep nested packages and adjacent declarations separate", { timeout: 45_000 }, async (t) => {
  const root = fixture(t, {
    ...files,
    "package.json": '{"name":"holdout-root","type":"module","workspaces":["packages/*"]}',
    "packages/child/package.json": '{"name":"holdout-child","type":"module"}',
    "packages/child/details.ts": "export const child = 12;\n",
    "src/api.ts": "export function report(): number { return 12; } export const adjacent = 1;\n",
  });
  const { service } = setup(t, root);
  const replace = (kind, value) => approve(service, { ...uiSpec, protected: [], requirements: [uiSpec.requirements[1]],
    scope: { mode: "restricted", targets: [{ kind, value }] } });
  const packageContract = replace("package", "holdout-root");
  assert.deepEqual(service.checkScope(packageContract.id, packageContract.revision, ["src/api.ts", "packages/child/details.ts"])
    .paths.map(({ status }) => status), ["allowed", "outside"]);
  writeSource(root, "src/ui/panel.ts", normal);
  let current = get(service, packageContract.id, "summary").contract;
  capture(await service.validate(version(current), false, opts.signal), "verified", "holdout-owner-package");
  writeSource(root, "packages/child/details.ts", "export const child = 13;\n");
  current = get(service, packageContract.id, "summary").contract;
  capture(await service.validate(version(current), false, opts.signal), "violated", "holdout-nested-package");

  const symbolContract = replace("symbol", signature);
  writeSource(root, "src/api.ts", "export function report(): number { return 13; } export const adjacent = 1;\n");
  current = get(service, symbolContract.id, "summary").contract;
  capture(await service.validate(version(current), false, opts.signal), "verified", "holdout-allowed-declaration");
  writeSource(root, "src/api.ts", "export function report(): number { return 13; } export const adjacent = 2;\n");
  current = get(service, symbolContract.id, "summary").contract;
  capture(await service.validate(version(current), false, opts.signal), "violated", "holdout-adjacent-declaration");
});
