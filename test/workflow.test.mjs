import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { Arena } from "../src/arena.ts";
import { Collaboration } from "../src/collaboration.ts";
import { Contracts } from "../src/contracts.ts";
import { GuidedDemo, demoAction } from "../src/guided-demo.ts";
import { Verification } from "../src/verification.ts";
import { Workspace } from "../src/workspace.ts";

const suite = { timeout: 60_000 };
const approvedTest = "test/inventory.test.mjs";
const priceFile = "src/service/value.ts";
const uiFile = "src/ui/summary.ts";
const signal = new AbortController().signal;

function fixture(t, managed = true) {
  const temporary = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(temporary, "CodeMind walkthrough "));
  cpSync(new URL("../desktop/demo/", import.meta.url), root, { recursive: true });
  if (managed) writeFileSync(join(root, ".codemind-demo"), "codemind-demo-v1\n");
  let close;
  t.after(() => {
    close?.();
    assert.ok(root.startsWith(temporary + sep + "CodeMind walkthrough "));
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  });
  function open() {
    close?.();
    const workspace = new Workspace(root, undefined, { cache: false });
    const collaboration = new Collaboration(workspace);
    close = () => { collaboration.close(); workspace.close(); };
    const contracts = new Contracts(workspace, () => collaboration.store, [approvedTest]);
    const verification = new Verification(contracts, new Arena(workspace, collaboration, contracts));
    return new GuidedDemo(root, contracts, verification);
  }
  return { root, open, read: (file) => readFileSync(join(root, file), "utf8") };
}

const advance = (demo, action = "continue", scenario) => demo.advance(demoAction.parse({
  action, version: demo.read().version, ...(scenario ? { scenario } : {}),
}), signal);

async function begin(demo, scenario) {
  await advance(demo, "start", scenario);
  assert.equal(demo.read().phase, "protect");
  await advance(demo);
  assert.equal(demo.read().phase, "approve");
  assert.equal(demo.read().contract.status, "draft");
  assert.equal(demo.read().contract.approvedAt, null);
  assert.ok(demo.read().contract.spec.protected.some(({ value }) => value === priceFile));
  await advance(demo);
  assert.equal(demo.read().phase, "apply");
  assert.equal(demo.read().contract.status, "active");
}

test("guided Inventory walkthrough resumes and requires observed tests before user acceptance", suite, async (t) => {
  const project = fixture(t);
  let demo = project.open();
  const originalUi = project.read(uiFile);
  const originalPrice = project.read(priceFile);
  await begin(demo, "normal");
  await advance(demo);
  assert.equal(demo.read().phase, "inspect");
  assert.notEqual(project.read(uiFile), originalUi);
  assert.equal(project.read(priceFile), originalPrice);
  await advance(demo);
  assert.equal(demo.read().phase, "diagnose");
  const initial = demo.read();
  assert.deepEqual(initial.snapshot.changes.map(({ path }) => path), [uiFile]);
  assert.equal(initial.snapshot.status, "incomplete");
  assert.ok(initial.snapshot.gaps.some(({ kind, status }) => kind === "test-not-run" && status === "verification-required"));
  assert.equal(initial.snapshot.evidence[0].executed, false);
  assert.equal(initial.contract.accepted, null);
  demo = project.open();
  assert.equal(demo.read().version, initial.version);
  assert.equal(demo.read().contract.id, initial.contract.id);
  await advance(demo);
  assert.equal(demo.read().phase, "test");
  assert.equal(demo.read().snapshot.evidence[0].executed, false);
  const execution = advance(demo);
  try {
    const during = demo.verification.dashboard({ id: initial.contract.id, revision: initial.contract.revision });
    assert.equal(during.busy, true);
    assert.equal(during.fresh, false);
    const states = demo.contracts.store.list("verification-state", { limit: 10 }).items;
    assert.ok(states.some(({ gaps }) => gaps.some(({ kind, status }) => kind === "test-not-run" && status === "verification-required")));
  } finally { await execution; }
  assert.equal(demo.read().phase, "review");
  const snapshot = demo.read().snapshot;
  assert.ok(snapshot.gaps.some(({ kind, status, resolution }) => kind === "test-not-run" && status === "resolved" && resolution.evidenceIds.length));
  const observed = snapshot.evidence.find(({ executed }) => executed);
  assert.equal(observed.exitCode, 0);
  assert.equal(observed.runnerCompleted, true);
  assert.equal(observed.cases[0].file, approvedTest);
  assert.ok(observed.cases[0].counts.passed > 0);
  await advance(demo);
  assert.equal(demo.read().phase, "decide");
  assert.equal(demo.read().contract.accepted, null);
  await advance(demo);
  assert.equal(demo.read().phase, "complete");
  assert.equal(demo.read().contract.accepted.exception, false);
});

test("guided protected-edit scenario repairs real pricing change and preserves stale evidence", suite, async (t) => {
  const project = fixture(t);
  const demo = project.open();
  const original = project.read(priceFile);
  await begin(demo, "violation");
  await advance(demo);
  assert.notEqual(project.read(priceFile), original);
  await advance(demo);
  const violation = demo.read();
  assert.ok(violation.snapshot.changes.some(({ path, classification }) => path === priceFile && classification === "protected"));
  assert.equal(violation.snapshot.status, "incomplete");
  const reportId = violation.contract.reportId;
  await advance(demo);
  assert.equal(project.read(priceFile), original);
  assert.equal(demo.read().phase, "test");
  assert.ok(demo.read().snapshot.changes.every(({ classification }) => classification !== "protected"));
  assert.equal(demo.contracts.store.get("contract-report", reportId).contractId, violation.contract.id);
  await advance(demo);
  writeFileSync(join(project.root, uiFile), project.read(uiFile) + "\n// Source changed after tests\n");
  const stale = demo.read();
  assert.equal(stale.snapshot.fresh, false);
  assert.notEqual(stale.snapshot.status, "verified");
  await assert.rejects(advance(demo), /current verification report/);
  assert.equal(demo.read().contract.accepted, null);
});

test("walkthrough rejects replay and protects ordinary sources from scripted edits", suite, async (t) => {
  const managed = fixture(t);
  const demo = managed.open();
  const start = { action: "start", scenario: "normal", version: 0 };
  await demo.advance(start, signal);
  await assert.rejects(demo.advance(start, signal), /walkthrough changed/i);
  await advance(demo);
  const draft = demo.read().contract;
  demo.contracts.save(draft.spec, { id: draft.id, revision: draft.revision, version: draft.version });
  assert.equal(demo.read().phase, "blocked");
  await assert.rejects(advance(demo), /current contract revision/i);

  const external = fixture(t, false);
  const other = external.open();
  const source = external.read(uiFile);
  await advance(other, "start", "violation");
  await assert.rejects(advance(other), /CodeMind-managed Inventory demo/);
  assert.equal(external.read(uiFile), source);
  assert.equal(other.contracts.list().total, 0);
  assert.deepEqual(demoAction.safeParse({ action: "continue", version: 7, shell: "echo ignored" }).success, false);

  const corrupt = fixture(t);
  mkdirSync(join(corrupt.root, ".codemind"));
  writeFileSync(join(corrupt.root, ".codemind/collaboration.sqlite"), "a corrupt SQLite test fixture");
  assert.throws(() => corrupt.open().read(), /database|sqlite/i);
  assert.equal(corrupt.read(".codemind/collaboration.sqlite"), "a corrupt SQLite test fixture");
});
