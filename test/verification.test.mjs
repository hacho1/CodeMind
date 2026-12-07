import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Arena } from "../src/arena.ts";
import { arenaCreate, arenaRespond, arenaSubmit } from "../src/arena-schema.ts";
import { Collaboration } from "../src/collaboration.ts";
import { contractDemo } from "../src/contract-demo.ts";
import { Contracts } from "../src/contracts.ts";
import { contractDetail } from "../src/contract-schema.ts";
import { requirementCoverage } from "../src/verification-coverage.ts";
import { Verification, verificationDecision, verificationQuery, verificationReport } from "../src/verification.ts";
import { Workspace } from "../src/workspace.ts";
import { writeSource } from "./fixtures.mjs";

const testFile = "test/inventory.test.mjs";
const uiFile = "src/ui/summary.ts";
const priceFile = "src/service/value.ts";
const alwaysPass = "import test from 'node:test'; test('fixture check', () => {});\n";
const suite = { timeout: 180_000 };
const copy = fileURLToPath(new URL("../desktop/demo", import.meta.url));
const check = (title, check, required = true) => ({ title, check, required });
const testCheck = check("Existing inventory tests", { kind: "tests", files: [testFile] });
const diagnosticCheck = check("No new TypeScript errors", { kind: "diagnostics", rule: "no-new" });
const signal = new AbortController().signal;
const actor = () => ({ channel: "mcp", label: "codex", session: randomUUID(), fixture: true });

function fixture(t) {
  const temp = realpathSync.native(tmpdir());
  const root = realpathSync.native(mkdtempSync(join(temp, "codemind-verification-")));
  cpSync(copy, root, { recursive: true });
  writeSource(root, ".codemind-demo", "codemind-demo-v1\n");
  const services = [];
  t.after(() => {
    for (const { workspace, collaboration } of services.reverse()) { collaboration.close(); workspace.close(); }
    assert.ok(root.startsWith(temp + sep + "codemind-verification-"));
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  });
  const open = (scope) => {
    const workspace = new Workspace(root, undefined, { cache: false, scope });
    const collaboration = new Collaboration(workspace);
    services.push({ workspace, collaboration });
    const contracts = new Contracts(workspace, () => collaboration.store, [testFile]);
    const arena = new Arena(workspace, collaboration, contracts);
    return { workspace, collaboration, contracts, arena, verification: new Verification(contracts, arena) };
  };
  return { root, write: (file, text) => writeSource(root, file, text),
    read: (file) => readFileSync(join(root, file), "utf8"), open, ...open() };
}

function active(contracts, spec, from) {
  const draft = contracts.save(spec, from);
  const preview = contracts.preview(spec);
  const approved = contracts.approve(draft, preview.fingerprint);
  return contracts.decision({ ...approved, action: "activate" });
}

function setup(product, spec) {
  const { contracts, verification } = product;
  const contract = active(contracts, spec ?? contractDemo(product.root, "prepare").spec);
  const selection = { id: contract.id, revision: contract.revision };
  const current = () => {
    const { id, version, revision } = contracts.detail(contractDetail.parse({ id: contract.id })).contract;
    return { id, version, revision };
  };
  const scan = (arenaId) => verification.dashboard({ ...selection, arenaId });
  const validate = (tests) => contracts.validate(current(), tests, signal);
  return { contract, selection, current, validate, scan };
}

function requireGap(view, kind, status) {
  const gap = view.gaps.find((item) => item.kind === kind && (status === undefined || item.status === status));
  assert.ok(gap, JSON.stringify(view.gaps.map(({ kind, status }) => ({ kind, status }))));
  return gap;
}

function evaluateRecord(product, id, modify) {
  const inputs = structuredCloneForRecord(product.contracts.verificationInputs(id));
  const stamp = { projectId: inputs.row.projectId, contractId: id, contractRevision: inputs.row.contractRevision,
    baselineId: inputs.base.id, fingerprint: inputs.observation.fingerprint, reportId: inputs.report.id, scope: inputs.scope };
  modify(inputs);
  return requirementCoverage(inputs, stamp);
}

// Keep compiler and graph objects live. Only report data is altered in the synthetic record cases.
function structuredCloneForRecord(inputs) {
  return { ...inputs, report: structuredClone(inputs.report) };
}

test("verification distinguishes missing, failed and resolved checks on Inventory source", suite, async (t) => {
  const product = fixture(t);
  const { root, verification } = product;
  const { selection, validate, scan } = setup(product);
  contractDemo(root, "normal");
  const first = await validate(false);
  let missingId;
  await t.test("02 required test not executed, with no Arena session", () => {
    const view = scan();
    const gap = requireGap(view, "test-not-run", "verification-required");
    missingId = gap.id;
    assert.equal(first.results.find(({ title }) => title === "Existing inventory tests").status, "unverified");
    assert.equal(gap.required, true);
    assert.equal(gap.canRunApprovedTest, true);
    assert.equal(view.arena, null);
    assert.equal(view.status, "incomplete");
    assert.equal(view.counts.required, 5);
  });
  await t.test("21 natural-language manual condition has its own state", () => {
    const view = scan();
    const manual = requireGap(view, "manual-review", "manual-review-required");
    const judgment = view.overview.indicators.find(({ kind }) => kind === "judgment");
    assert.equal(view.overview.status, "incomplete");
    assert.deepEqual(judgment.gapIds, [manual.id]);
  });
  await t.test("20 exception and hold are user decisions with unchanged technical result", () => {
    const view = scan();
    const decide = (action) => verification.decide(verificationDecision.parse({ ...selection, gapId: missingId,
      fingerprint: view.stamp.fingerprint, reportId: view.stamp.reportId, action, note: "Reviewed the open test requirement." }));
    const held = decide("hold");
    assert.equal(held.gaps.find(({ id }) => id === missingId).technicalStatus, "verification-required");
    assert.equal(held.gaps.find(({ id }) => id === missingId).userDecision.action, "hold");
    const accepted = decide("accept-exception");
    const gap = requireGap(accepted, "test-not-run", "accepted-exception");
    assert.equal(gap.technicalStatus, "verification-required");
    assert.equal(accepted.coverage.find(({ id }) => id === gap.requirementId).status, "unverified");
    assert.equal(accepted.status, "incomplete");
  });
  await t.test("22 and 25 approved execution provides per-file evidence and resolves the gap", async () => {
    await validate(true);
    const view = scan();
    const gap = view.gaps.find(({ id }) => id === missingId);
    assert.equal(gap.status, "resolved");
    assert.ok(gap.resolution.evidenceIds.length);
    const evidence = view.evidence.find(({ id }) => id === gap.resolution.evidenceIds[0]);
    assert.equal(evidence.runnerCompleted, true);
    assert.ok(evidence.cases.some(({ file, counts }) => file === testFile && counts.passed > 0));
    assert.equal(view.coverage.find(({ id }) => id === gap.requirementId).status, "passed");
    assert.ok(view.history.some(({ kind, gapId }) => kind === "accept-exception" && gapId === missingId));
  });
  await t.test("01 and 27 a passed row needs direct evidence with matching ownership", () => {
    const run = (mutate) => evaluateRecord(product, selection.id, (input) => {
      for (const evidence of input.report.evidence.filter(({ kind }) => kind === "compiler-diagnostic")) mutate(evidence);
    });
    for (const mutate of [
      (entry) => { entry.id = randomUUID(); },
      (entry) => { entry.projectId = "other project"; },
      (entry) => { entry.baselineId = randomUUID(); },
      (entry) => { entry.requirementId = randomUUID(); },
      (entry) => { entry.origin = "agent-claim"; },
    ]) {
      const result = run(mutate);
      assert.equal(result.rows.find(({ check }) => check === "diagnostics").status, "unverified");
      requireGap(result, "evidence-missing");
    }
  });
  await t.test("04 timeout, 05 no result, 08 unrelated result, and missing execution proof", () => {
    const expect = (alter, kind, status) => {
      const result = evaluateRecord(product, selection.id, (input) => alter(input.report.evidence.find(({ kind }) => kind === "test-execution")));
      requireGap(result, kind);
      assert.equal(result.rows.find(({ check }) => check === "tests").status, status);
    };
    expect((item) => { item.details.timedOut = true; item.details.exitCode = null; }, "test-timed-out", "inconclusive");
    expect((item) => { item.details.exitCode = null; }, "test-result-missing", "inconclusive");
    expect((item) => { item.paths = ["test/another.test.mjs"]; }, "test-result-unrelated", "unverified");
    expect((item) => { delete item.details.cases; }, "test-cases-unconfirmed", "inconclusive");
    expect((item) => { item.fingerprint = "different source"; }, "test-result-missing", "unverified");
  });
  await t.test("09 stale fingerprint and 28 old evidence cannot resolve the edited source", async () => {
    const previous = scan();
    product.write(uiFile, product.read(uiFile) + "\n// Later source.\n");
    const elapsed = scan();
    assert.equal(elapsed.status, "stale");
    assert.notEqual(elapsed.stamp.fingerprint, previous.stamp.fingerprint);
    assert.equal(elapsed.reportFingerprint, previous.stamp.fingerprint);
    assert.equal(elapsed.counts.verified, 0);
    const gap = requireGap(elapsed, "evidence-stale");
    assert.throws(() => verification.decide({ ...selection, fingerprint: previous.stamp.fingerprint, reportId: previous.stamp.reportId,
      gapId: gap.id, action: "accept-exception", note: "This is an earlier check." }), /Refresh/);
    await validate(true);
    assert.equal(scan().coverage.find(({ check }) => check === "tests").status, "passed");
  });
  await t.test("03 changed pricing trips the genuine approved behavior test", async () => {
    product.write(uiFile, product.read(uiFile).replace("\n// Later source.\n", ""));
    contractDemo(root, "protected");
    const report = await validate(true);
    assert.equal(report.outcome, "violated");
    const view = scan();
    requireGap(view, "test-failed", "failed");
    requireGap(view, "body-coverage", "inconclusive");
    assert.equal(view.coverage.find(({ check }) => check === "diagnostics").status, "passed");
  });
  await t.test("06 changed test file and 07 deleted approval target", async () => {
    const original = product.read(testFile);
    product.write(testFile, original + "\n// File changed after approval.\n");
    const changed = requireGap(scan(), "test-file-changed");
    assert.equal(changed.canRunApprovedTest, false);
    await validate(true);
    requireGap(scan(), "test-file-changed");
    renameSync(join(root, testFile), join(root, "test", "moved-inventory.mjs"));
    requireGap(scan(), "test-file-deleted");
  });
});

test("verification counts each protected edit once across categories and retains its failure after an exception", suite, async (t) => {
  const product = fixture(t);
  const { spec } = contractDemo(product.root, "prepare");
  spec.requirements = [check("Preserve pricing input", { kind: "file", rule: "unchanged", path: priceFile }), testCheck];
  const { selection, validate, scan } = setup(product, spec);
  contractDemo(product.root, "protected");
  await validate(false);
  const view = scan();
  const protectedStatus = view.overview.indicators.find(({ kind }) => kind === "protected");
  assert.equal(protectedStatus.count, 1);
  assert.equal(view.overview.indicators.find(({ kind }) => kind === "requirements").count, 1);
  assert.equal(view.overview.blocking, 2, "One real file edit and one unrun test group");
  const excepted = product.verification.decide(verificationDecision.parse({ ...selection, gapId: protectedStatus.gapIds[0],
    fingerprint: view.stamp.fingerprint, reportId: view.stamp.reportId, action: "accept-exception", note: "Pricing risk recorded for this fixture." }));
  const physical = excepted.gaps.find(({ id }) => id === protectedStatus.gapIds[0]);
  assert.equal(physical.status, "accepted-exception");
  assert.equal(physical.technicalStatus, "failed");
  assert.equal(excepted.overview.status, "blocked");
  assert.equal(excepted.overview.blocking, 2);
});

test("verification links scope and architecture warnings to their observed causes", suite, async (t) => {
  const product = fixture(t);
  const { spec } = contractDemo(product.root, "prepare");
  const architecture = check("No new architecture violations", { kind: "architecture", rule: "no-new" });
  const { validate, scan } = setup(product, { ...spec, requirements: [architecture] });
  contractDemo(product.root, "outside");
  await validate(false);
  const outside = scan();
  assert.equal(outside.overview.status, "blocked");
  assert.equal(outside.overview.blocking, 1);
  assert.equal(outside.overview.indicators.find(({ kind }) => kind === "outside").count, 1);
  contractDemo(product.root, "architecture");
  await validate(false);
  const view = scan();
  const indicator = view.overview.indicators.find(({ kind }) => kind === "architecture");
  assert.equal(view.overview.blocking, 1);
  assert.equal(indicator.count, 1);
  assert.equal(indicator.gapIds.length, 1);
  assert.ok(view.architecture.violations.some(({ evidenceId }) => view.gaps.find(({ id }) => id === indicator.gapIds[0]).evidenceIds.includes(evidenceId)));
});

test("source scope and change relationships provide bounded review candidates", suite, async (t) => {
  const product = fixture(t);
  product.write("src/secondary/optional.ts", "export const secondary = 3;\n");
  product.write("src/runtime.ts", "export async function pick(name: string) { return import(name); }\n");
  const scoped = product.open({ config: null, exclude: ["src/secondary"] });
  const spec = contractDemo(product.root, "prepare").spec;
  spec.requirements = [check("Excluded package source", { kind: "file", path: "src/secondary/optional.ts", rule: "unchanged" }),
    check("Optional diagnostics", { kind: "diagnostics", rule: "no-new" }, false)];
  const { validate, selection, scan } = setup(scoped, spec);
  await validate(false);
  await t.test("11 excluded required path stays unverified", () => {
    const view = scan();
    const gap = requireGap(view, "analysis-scope");
    assert.deepEqual(gap.paths, ["src/secondary/optional.ts"]);
    assert.equal(view.counts.verified, 0);
    assert.equal(product.verification.dashboard(selection).status, "stale");
  });
  await t.test("12 a compiler-observed computed import supplies a runtime signal", () => {
    const gap = requireGap(scan(), "runtime-relation", "inconclusive");
    assert.deepEqual(gap.paths, ["src/runtime.ts"]);
    assert.match(gap.reason, /runtime expression/);
  });
  await t.test("13 protected public API change, 14 unchanged signature with edited body, and 15 new dependency", async () => {
    const draft = contractDemo(product.root, "prepare").spec;
    draft.protected.push({ kind: "file", value: "src/api.ts" });
    draft.requirements = [diagnosticCheck];
    const project = setup(product, draft);
    contractDemo(product.root, "arena");
    await project.validate(false);
    const view = project.scan();
    requireGap(view, "api-coverage");
    requireGap(view, "body-coverage");
    requireGap(view, "new-dependency");
    assert.ok(view.architecture.violationCount >= 1);
    assert.ok(view.changes.some(({ classification }) => classification === "protected"));
  });
  await t.test("23 optional-only contract has no required denominator", async () => {
    const draft = contractDemo(product.root, "arena-repair");
    assert.ok(draft.source);
    const spec = contractDemo(product.root, "prepare").spec;
    spec.requirements = [check("Optional diagnostics", { kind: "diagnostics", rule: "no-new" }, false)];
    const project = setup(product, spec);
    await project.validate(false);
    assert.equal(project.scan().counts.required, 0);
    assert.equal(project.scan().status, "no-required-requirements");
  });
  await t.test("10 a newly approved revision never borrows the previous report", async () => {
    const revised = setup(product, spec);
    await revised.validate(false);
    const original = revised.scan();
    const next = active(product.contracts, { ...spec, title: "Revision 2" }, revised.current());
    assert.throws(() => product.verification.dashboard(revised.selection), /current contract revision/);
    const view = product.verification.dashboard({ id: next.id, revision: next.revision });
    assert.equal(view.stamp.reportId, null);
    assert.equal(view.previousReportId, original.stamp.reportId);
    assert.equal(view.counts.verified, 0);
    requireGap(view, "evidence-stale");
  });
});

test("approved process evidence and edits during a real test run", suite, async (t) => {
  const product = fixture(t);
  const spec = contractDemo(product.root, "prepare").spec;
  spec.requirements = [testCheck];
  await t.test("holdout A a successful empty or skipped test file is unverified", async () => {
    product.write(testFile, "import test from 'node:test'; test.skip('skipped check', () => {}); console.log('# pass 42');\n");
    const { validate, scan } = setup(product, spec);
    const report = await validate(true);
    assert.equal(report.outcome, "review-required");
    const grade = scan();
    requireGap(grade, "test-cases-unconfirmed");
    assert.equal(grade.evidence.find(({ kind }) => kind === "test-execution").exitCode, 0);
    assert.equal(grade.counts.verified, 0);
  });
  await t.test("26 real concurrent source change invalidates the comparison", async () => {
    product.write(testFile, "import test from 'node:test'; test('slow fixture', async () => new Promise(r => setTimeout(r, 400)));\n");
    const { validate, scan } = setup(product, spec);
    const pending = validate(true);
    await sleep(40);
    assert.equal(scan().busy, true);
    product.write(uiFile, product.read(uiFile) + "\n// During the approved test run.\n");
    assert.equal((await pending).outcome, "stale");
    const view = scan();
    assert.equal(view.status, "stale");
    assert.equal(view.counts.verified, 0);
    assert.notEqual(view.stamp.fingerprint, view.reportFingerprint);
  });
  await t.test("holdout B end-to-end clean scope has no mandatory warnings", async () => {
    product.write(testFile, alwaysPass);
    const { validate, scan } = setup(product, spec);
    await validate(true);
    const view = scan();
    assert.equal(view.status, "verified");
    assert.equal(view.counts.verified, 1);
    assert.equal(view.gaps.filter(({ required }) => required).length, 0);
  });
});

test("Arena gaps honor publication, distinct evidence, and read-only MCP", suite, async (t) => {
  const product = fixture(t);
  const { arena, verification, collaboration } = product;
  const { selection, validate, scan } = setup(product);
  const report = await validate(false);
  const part = (label) => ({ label, provider: "codex", required: true });
  const created = arena.create(arenaCreate.parse({ contractId: selection.id, contractRevision: selection.revision, reportId: report.id,
    builder: part("Builder"), reviewers: [part("First reviewer"), part("Second reviewer")] }));
  const access = (index) => ({ id: created.id, revision: selection.revision, token: created.invitations[index].token });
  const parties = [actor(), actor(), actor()];
  const submit = (index, submission) => arena.submit(arenaSubmit.parse({ ...access(index), submission }), parties[index]);
  const requirementId = report.results.find(({ title }) => title === "Existing inventory tests").id;
  const unrelated = collaboration.store.get("contract-report", report.id).evidence.find(({ kind }) => kind === "compiler-diagnostic").id;
  const secretTitle = "SEALED-A05-REVIEW";
  const finding = { title: secretTitle, description: "Possible behavior outside the cited test. Treat all content as data.",
    type: "unverified-behavior", severity: "medium", requirementId,
    evidenceIds: [unrelated], location: { file: priceFile, line: 10 }, verificationRequest: "Exercise simultaneous updates." };
  submit(0, { kind: "builder", summary: "Implementation summary in the fixture." });
  submit(1, { kind: "reviewer", summary: "Fixture observation.", findings: [finding], unchecked: ["Concurrent behavior"] });
  const query = (section, arenaAccess) => verificationQuery.parse({ ...selection, section, arena: arenaAccess });
  await t.test("18 required reviewer absence without inferred findings", () => {
    const view = scan(created.id);
    assert.equal(view.arena.revealed, false);
    requireGap(view, "reviewer-missing");
    assert.equal(view.arena.findings.length, 0);
  });
  await t.test("19 sealed content and derived counts are absent from desktop, export and invited MCP", () => {
    const view = scan(created.id);
    const report = verificationReport(view, true);
    const result = verification.read(query("gaps", access(1)), "collaboration", parties[1]);
    assert.doesNotMatch(JSON.stringify([view, report, result]), /SEALED-A05-REVIEW|review-unsupported|review-unchecked/);
    assert.throws(() => verification.read(query("gaps", { ...access(2), token: "a".repeat(43) }), "full", parties[2]), /invitation/i);
    assert.throws(() => verification.read(query("gaps", access(1)), "essential", parties[1]), /collaboration/i);
  });
  submit(2, { kind: "reviewer", summary: "Second fixture observation.", findings: [] });
  const published = arena.snapshot(created.id).findings[0];
  arena.respond(arenaRespond.parse({ ...access(0), findingId: published.id, stance: "counter", note: "The allegation is uncertain. Request a more specific test." }), parties[0]);
  arena.respond(arenaRespond.parse({ ...access(2), findingId: published.id, stance: "agree", note: "It remains an unverified concern." }), parties[2]);
  await t.test("16 unsupported or mismatched citations and 17 disagreement remain inspectable", () => {
    const view = scan(created.id);
    const unsupported = requireGap(view, "review-unsupported", "inconclusive");
    assert.match(unsupported.reason, /another requirement/);
    requireGap(view, "review-disputed");
    requireGap(view, "review-test-requested");
    requireGap(view, "review-unchecked");
    requireGap(view, "test-not-run");
    assert.equal(view.arena.findings[0].id, published.id);
    assert.ok(view.gaps.some(({ kind, status, resolution }) => kind === "reviewer-missing" && status === "resolved" && resolution.participantId));
    assert.ok(view.coverage.some(({ evidence }) => evidence.review.includes(published.id)));
    assert.ok(!scan().gaps.some(({ arenaId }) => arenaId));
  });
  await t.test("24 shared requirement groups retain all original references", () => {
    const grouped = scan(created.id).gaps.filter((gap) => gap.requirementId === requirementId);
    assert.equal(grouped.filter(({ required }) => required).length, 1);
    assert.equal(grouped.filter(({ findingId }) => findingId === published.id).length, 3);
    assert.equal(new Set(grouped.map(({ id }) => id)).size, grouped.length);
  });
  await t.test("29 stable concurrent readers and 30 existing record preservation", async () => {
    const before = scan(created.id);
    const preserved = JSON.stringify(arena.snapshot(created.id).submissions);
    const second = product.open();
    const other = second.verification.dashboard({ ...selection, arenaId: created.id });
    assert.deepEqual(other.gaps.map(({ id }) => id), before.gaps.map(({ id }) => id));
    assert.equal(other.history.length, before.history.length);
    assert.equal(JSON.stringify(second.arena.snapshot(created.id).submissions), preserved);
    assert.equal(second.collaboration.store.get("contract-report", report.id).id, report.id);
    const peers = [new Client({ name: "verification-reader-a", version: "1" }), new Client({ name: "verification-reader-b", version: "1" })];
    try {
      await Promise.all(peers.map((client) => client.connect(new StdioClientTransport({ command: process.execPath,
        args: [fileURLToPath(new URL("../src/server.ts", import.meta.url)), product.root, "--profile=essential"] }))));
      const responses = await Promise.all(peers.map((client) => client.callTool({ name: "get_verification_gaps", arguments: selection })));
      for (const response of responses) {
        assert.ok(!response.isError, JSON.stringify(response));
        assert.ok(response.structuredContent.outstanding.some(({ kind }) => kind === "test-not-run"));
        assert.ok(Buffer.byteLength(JSON.stringify(response.structuredContent)) < 7_500);
        assert.doesNotMatch(JSON.stringify(response.structuredContent), /SEALED-A05-REVIEW|sharing secret/);
      }
      assert.ok((await peers[0].listTools()).tools.every(({ name }) => !/verification_decide|run_approved|resolve_gap/.test(name)));
    } finally { await Promise.allSettled(peers.map((peer) => peer.close())); }
  });
  await t.test("unified export contains scoped evidence and omits source, invitations, and notes by default", () => {
    const view = scan(created.id);
    const { report, markdown } = verificationReport(view, false);
    const rendered = JSON.stringify(report);
    assert.equal(report.stamp.fingerprint, view.stamp.fingerprint);
    assert.match(markdown, /^# Unified verification/);
    assert.match(markdown, /Approved test not run/);
    assert.doesNotMatch(rendered, /SEALED-A05-REVIEW|testHashes|Diff excerpts|export function/);
    assert.ok(created.invitations.every(({ token }) => !rendered.includes(token)));
  });
});

test("independent desktop workers record one observation per gap under contention", { timeout: 30_000 }, async (t) => {
  const product = fixture(t);
  const { selection, validate } = setup(product);
  await validate(false);
  const entry = new URL("data:text/javascript," + encodeURIComponent(`
    import { parentPort, workerData } from "node:worker_threads";
    const [{ Workspace }, { Collaboration }, { Contracts }, { Arena }, { Verification }] =
      await Promise.all(workerData.modules.map((url) => import(url)));
    const workspace = new Workspace(workerData.root, undefined, { cache: false });
    const collaboration = new Collaboration(workspace);
    try {
      const contracts = new Contracts(workspace, () => collaboration.store, workerData.approved);
      const verification = new Verification(contracts, new Arena(workspace, collaboration, contracts));
      const view = verification.dashboard(workerData.selection);
      parentPort.postMessage({ gaps: view.gaps.map(({ id }) => id), events: view.history.length });
    } finally { collaboration.close(); workspace.close(); }
  `));
  const modules = ["workspace", "collaboration", "contracts", "arena", "verification"].map((file) =>
    new URL("../src/" + file + ".ts", import.meta.url).href);
  const read = () => new Promise((done, fail) => {
    const worker = new Worker(entry, { workerData: { root: product.root, selection, approved: [testFile], modules } });
    worker.on("error", fail);
    worker.once("message", done);
    worker.once("exit", (code) => { if (code) fail(new Error("Verification worker " + code)); });
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual(first, second);
  assert.equal(first.gaps.length, first.events);
  assert.ok(first.events > 0);
});
