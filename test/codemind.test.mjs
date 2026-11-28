import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { cases, grade } from "../bench/cases.mjs";
import { analyzeChangeImpact } from "../src/impact.ts";
import { validateChanges } from "../src/project.ts";

const fixture = fileURLToPath(new URL("../bench/fixture", import.meta.url));
const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));

function copyFixture(t) {
  const output = fileURLToPath(new URL("../.codemind-bench", import.meta.url));
  mkdirSync(output, { recursive: true });
  const folder = realpathSync(mkdtempSync(join(output, "test-")));
  assert.match(relative(realpathSync(output), folder), /^test-[a-zA-Z0-9]+$/);
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(fixture, folder, { recursive: true });
  return folder;
}

test("compiler resolves aliases and reports a confirmed indirect import edge", () => {
  const impact = analyzeChangeImpact(fixture, { symbol: "retryDelay", file: "src/policy/backoff.ts" });
  assert.deepEqual(impact.target, { symbol: "retryDelay", file: "src/policy/backoff.ts", line: 2, column: 17 });
  assert.deepEqual(impact.direct.map(({ file }) => file), [
    "jobs/backlog-summary.ts", "jobs/reconcile.ts", "src/adapters.ts", "src/console/job-card.ts",
    "src/dispatch/scheduler.ts", "src/policy/index.ts", "src/report/incident-export.ts", "src/transport/queue.ts",
  ]);
  const replay = impact.indirect.find(({ file }) => file === "jobs/replay.ts");
  assert.deepEqual(replay?.chain.map(({ file, imports, line }) => ({ file, imports, line })), [
    { file: "jobs/replay.ts", imports: "src/dispatch/scheduler.ts", line: 1 },
  ]);
  assert.ok(![...impact.direct, ...impact.indirect].some(({ file }) => file === "src/ui/animation.ts"));
});

test("ambiguous, missing and out-of-project declarations are rejected", () => {
  assert.throws(() => analyzeChangeImpact(fixture, { symbol: "retryDelay" }), /Multiple declarations/);
  assert.throws(() => analyzeChangeImpact(fixture, { symbol: "absent" }), /No declaration/);
  assert.throws(() => analyzeChangeImpact(fixture, {
    symbol: "retryDelay", file: "../fixture/src/policy/backoff.ts",
  }), /No declaration/);
});

test("the original read-only tools work over a real stdio connection and re-read edits", async (t) => {
  const workspace = copyFixture(t);
  const client = new Client({ name: "codemind-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, workspace] }));
  try {
    const { tools } = await client.listTools();
    assert.ok(["analyze_change_impact", "validate_changes"].every((name) => tools.some((tool) => tool.name === name)));
    assert.ok(tools.every(({ annotations }) => annotations.readOnlyHint));
    const impact = await client.callTool({
      name: "analyze_change_impact", arguments: { symbol: "jobStatus", file: "src/policy/job-status.ts" },
    });
    assert.ok(impact.structuredContent?.direct.some(({ file }) => file === "jobs/backlog-summary.ts"));
    const check = await client.callTool({ name: "validate_changes", arguments: {} });
    assert.equal(check.structuredContent?.passed, true);
    writeFileSync(join(workspace, "src/oops.ts"), 'export const quantity: number = "wrong";\n');
    const changed = await client.callTool({ name: "validate_changes", arguments: {} });
    assert.equal(changed.structuredContent?.passed, false);
    assert.deepEqual(changed.structuredContent?.diagnostics[0].location, { file: "src/oops.ts", line: 1, column: 14 });
    assert.equal(changed.structuredContent?.diagnostics[0].code, 2322);
  } finally {
    await client.close();
  }
});

const coreEdits = {
  "retry-delay": (source) => source.replace("return Math.min", "return 1_000 * Math.min"),
  "job-status": (source) => source.replace(/"(Queued|Running|Completed|Unknown)"/g, (label) => label.toLowerCase()),
  "pallet-count": () => `export function parsePalletCount(value: string): number | undefined {
  const raw = value.trim();
  const count = Number(raw);
  return /^[0-9]+$/.test(raw) && Number.isSafeInteger(count) ? count : undefined;
}
`,
};

for (const task of cases) {
  test(`the ${task.id} grader catches every downstream contract left after a core-only edit`, async (t) => {
    const workspace = copyFixture(t);
    const file = join(workspace, task.file);
    writeFileSync(file, coreEdits[task.id](readFileSync(file, "utf8")));

    const score = await grade(workspace, task);
    assert.equal(score.primary.passed, true, score.primary.reason);
    assert.ok(score.dependents.every(({ passed }) => !passed));
    if (task.id !== "pallet-count") assert.equal(validateChanges(workspace).passed, true);
  });
}
