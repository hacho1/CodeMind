import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { observeContract } from "../src/contract-snapshot.ts";
import { requirementCoverage } from "../src/verification-coverage.ts";
import { changeSignals } from "../src/verification-signals.ts";
import { Workspace } from "../src/workspace.ts";

const [comparisonPath, trialPath, rankingHoldout] = process.argv.slice(2);
if (!comparisonPath || !trialPath) {
  throw new Error("Usage: node bench/verification-gaps.mjs <0.7 report.json> <saved trial directory> [0.4.1 holdout directory]");
}
const historical = JSON.parse(readFileSync(comparisonPath, "utf8"));
const expectedCases = ["api", "behavior", "coverage"];
assert.deepEqual(historical.fixtures.map(({ id }) => id), expectedCases);
const results = [];
for (const id of expectedCases) {
  const root = realpathSync.native(join(trialPath, id));
  const database = new DatabaseSync(join(root, ".codemind", "collaboration.sqlite"), { readOnly: true });
  const find = (kind, id) => {
    const row = database.prepare("SELECT data FROM records WHERE kind = ? AND id = ?").get(kind, id);
    assert.ok(row, "Missing saved trial record " + kind);
    return JSON.parse(row.data);
  };
  const workspace = new Workspace(root, undefined, { cache: false });
  try {
    const expected = historical.fixtureSteps.find((row) => row.id === id);
    const stored = database.prepare("SELECT data FROM records WHERE kind = 'arena' ORDER BY updated_at DESC").all()
      .map(({ data }) => JSON.parse(data)).find(({ stamp }) => stamp.fingerprint === expected.sourceFingerprint);
    assert.ok(stored?.revealedAt, "The trial must retain the published 0.7 session.");
    const { stamp } = stored;
    const row = find("contract", stamp.contractId);
    const { spec } = find("contract-revision", row.definitionId);
    const base = find("contract-baseline", stamp.baselineId);
    const report = find("contract-report", stamp.reportId);
    const packet = find("arena-packet", stored.packetId).value;
    assert.deepEqual(packet.stamp, stamp);
    const start = performance.now();
    const observation = observeContract(workspace);
    assert.equal(observation.fingerprint, stamp.fingerprint, "The saved trial was edited. Leave the original results unchanged.");
    const verified = requirementCoverage({ report, row, base, spec, observation, fresh: true, busy: false, scope: stamp.scope, approved: [] }, stamp);
    assert.equal(observeContract(workspace).fingerprint, stamp.fingerprint);
    const elapsedMs = performance.now() - start;
    const requirement = spec.requirements.find(({ check }) => check.kind === "tests");
    const current = verified.rows.find(({ id }) => id === requirement.id);
    const priorContract = report.results.find(({ id }) => id === requirement.id);
    const priorPacket = packet.requirements.find(({ id }) => id === requirement.id);
    const detection = verified.gaps.find((item) => item.requirementId === requirement.id)?.kind ?? null;
    const expectedMissing = historical.fixtures.find((row) => row.id === id).expected.includes("missing-test");
    assert.equal(detection === "test-not-run", expectedMissing);
    if (expectedMissing) {
      assert.equal(priorContract.status, "unverified");
      assert.equal(priorPacket.status, "unverified");
      assert.ok(!historical.arena.find((row) => row.id === id).observed.includes("missing-test"));
    }
    results.push({ id, fingerprint: observation.fingerprint, missedRequiredRunExpected: expectedMissing,
      contractReport: priorContract.status, frozenArenaPacket: priorPacket.status,
      arenaFindingForMissedRun: historical.arena.find((row) => row.id === id).observed.includes("missing-test"),
      detectorStatus: current.status, detection, derivedFromExistingTestRecord: expectedMissing, elapsedMs: Math.round(elapsedMs) });
  } finally { workspace.close(); database.close(); }
}

let runtimeHoldout = null;
if (rankingHoldout) {
  const workspace = new Workspace(realpathSync.native(rankingHoldout), undefined, { cache: false });
  try {
    const observation = observeContract(workspace);
    // Reuse the exact 0.4.1 source fixture. Compare it with itself because the old
    // ranking test evaluated a proposed edit, and did not change the worktree.
    const stamp = { projectId: "holdout", contractId: "runtime-dependency", contractRevision: 1,
      baselineId: "identical-source", fingerprint: observation.fingerprint, reportId: null, scope: observation.scope };
    const base = { manifest: observation.manifest, git: { branch: observation.index.snapshot.branch }, symbols: { items: [] } };
    const signals = changeSignals({ observation, base, spec: { protected: [], requirements: [] }, fresh: false, busy: false }, stamp, []);
    const entry = signals.gaps.find(({ kind, paths }) => kind === "runtime-relation" && paths.includes("runtime/entry.ts"));
    assert.ok(entry);
    assert.ok(!signals.gaps.some(({ kind, paths }) => kind === "caller-coverage" && paths.includes("runtime/launcher.ts")));
    runtimeHoldout = { fixture: "new-runtime-dependency", observed: { file: entry.paths[0], line: entry.line, reason: entry.reason },
      destinationResolved: false, originalLauncherProven: false };
  } finally { workspace.close(); }
}
console.log(JSON.stringify({ modelCalls: 0, originalScores: { single: historical.single, arena: historical.arena }, results, runtimeHoldout }, null, 2));
