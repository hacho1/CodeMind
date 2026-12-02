import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import appearance from "../desktop/companion/appearance.cjs";
import companion from "../desktop/companion/state.cjs";

const { normalSettings, clampBounds, notifications, selectState } = companion;
const id = randomUUID();
const arenaId = randomUUID();
const project = "test-project";
const fingerprint = "f".repeat(64);
const stamp = { id, revision: 2, fingerprint };
const time = 10_000;
const observed = (contract, facts = {}) => selectState(project, { ready: true, at: time, contract, ...facts }, time);

test("Mindy selects observed project activity, verification and human decisions independently", () => {
  assert.equal(observed(null).reason, "idle");
  assert.equal(observed(null, { task: true }).reason, "task");
  assert.equal(observed(null, { activity: true }).state, "idle");
  assert.equal(observed(null, { task: true, activity: true }).state, "working");
  assert.equal(observed({ id, revision: 1, status: "draft" }).reason, "approval");
  assert.equal(observed({ ...stamp, status: "approved" }).reason, "activation");
  assert.equal(observed({ ...stamp, missingTests: 2 }).reason, "missing-tests");
  assert.equal(observed({ ...stamp, missingTests: 2 }, { running: true }).missing, 2);
  assert.equal(observed({ ...stamp }, { running: true }).state, "verifying");
  assert.equal(observed({ ...stamp, manual: 1 }).reason, "manual");
  assert.equal(observed({ ...stamp, verified: true }).reason, "decision");
  assert.equal(observed({ ...stamp, verified: true, accepted: true }).reason, "accepted");
});

test("Mindy keeps matching failures, exceptions and historical observations distinct", () => {
  const failure = { ...stamp, failed: 2, boundaryFailed: true, verified: true, exception: true };
  const state = observed(failure, { running: true, architecture: 1 });
  assert.equal(state.state, "violation");
  assert.equal(state.reason, "boundary");
  assert.equal(state.alerts, 2);
  assert.equal(state.exception, true);
  assert.equal(observed({ ...failure, stale: true }).reason, "stale");
  assert.equal(observed({ ...stamp, exception: true }).reason, "exception");
  assert.equal(observed(null, { architecture: 1 }).view, "architecture");
  assert.equal(observed({ ...stamp, verified: true, fingerprint: null }).state, "attention");
  const switched = selectState(null, null, time);
  assert.equal(switched.state, "disconnected");
  assert.equal(switched.contractId, null);
  assert.equal(switched.fingerprint, null);
  assert.equal(observed(failure, { ready: false }).state, "disconnected");
});

test("Arena notification reports only review phase on the matching snapshot", () => {
  const waiting = observed(stamp, { review: { id: arenaId, phase: "waiting", findings: [{ message: "sealed" }], count: 11 } });
  assert.equal(waiting.state, "reviewing");
  assert.equal(waiting.reason, "review-waiting");
  assert.equal(waiting.alerts, 0);
  assert.equal(waiting.arenaId, arenaId);
  assert.doesNotMatch(JSON.stringify(waiting), /sealed|findings/);
  assert.equal(observed(stamp, { review: { id: arenaId, phase: "published" } }).reason, "published");
  assert.equal(observed({ ...stamp, stale: true }, { review: { id: arenaId, phase: "published" } }).reason, "stale");
});

test("Notifications honor pause, important-only, repeated identities and bounded history", () => {
  const add = notifications();
  const full = normalSettings();
  const idle = observed(null);
  const issues = observed({ ...stamp, failed: 1 });
  assert.equal(add(idle, { ...full, importantOnly: true }, time).show, false);
  assert.equal(add(issues, full, time).show, true);
  assert.equal(add(issues, full, time + 1000).show, false);
  assert.equal(add(idle, { ...full, paused: true }, time + 2300).history.length, 1);
  assert.equal(add(issues, full, time + 10_000).show, false);
  assert.equal(add(idle, { ...full, bubble: false }, time + 22_000).show, false);
  assert.equal(add(issues, full, time + 22_001).show, true);
  for (let index = 0; index < 20; index++) add({ ...issues, revision: index }, full, time + 30_000 + index);
  assert.equal(add(issues, full, time + 32_000).history.length, 12);
});

test("Settings accept only known fields and preserve work areas with negative desktop coordinates", () => {
  const safe = normalSettings({ enabled: "true", size: "__proto__", profile: "ignored", position: { x: -1740, y: 400 },
    appearance: { key: "../../elsewhere", mode: "image" } });
  assert.equal(safe.enabled, false);
  assert.equal(safe.size, "medium");
  assert.equal(safe.appearance, null);
  assert.equal(Object.hasOwn(safe, "profile"), false);
  assert.deepEqual(safe.position, { x: -1740, y: 400 });
  assert.deepEqual(clampBounds(safe.position, { x: -1920, y: 0, width: 1920, height: 1050 }, { width: 242, height: 252 }),
    { x: -1740, y: 400, width: 242, height: 252 });
  assert.deepEqual(clampBounds({ x: 2000, y: 900 }, { x: 0, y: 25, width: 1280, height: 700 }, { width: 242, height: 252 }),
    { x: 1038, y: 473, width: 242, height: 252 });
});

test("Mindy rejects unsafe or ambiguous image headers before decoding", () => {
  const header = (width, height) => {
    const data = Buffer.alloc(33);
    Buffer.from("89504e470d0a1a0a", "hex").copy(data);
    data.writeUInt32BE(13, 8);
    data.write("IHDR", 12);
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
  };
  assert.deepEqual(appearance.pngSize(header(128, 64), "sheet"), { width: 128, height: 64 });
  assert.deepEqual(appearance.pngSize(header(1, 1), "image"), { width: 1, height: 1 });
  assert.throws(() => appearance.pngSize(header(128, 65), "sheet"), /4 × 2/);
  assert.throws(() => appearance.pngSize(header(30_000, 30_000), "image"), /valid PNG/);
  assert.throws(() => appearance.pngSize(Buffer.from("<svg onload='anything'>"), "image"), /valid PNG/);
});
