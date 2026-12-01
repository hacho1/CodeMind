import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { applyRegistration, previewRegistration } from "../src/agent-config.ts";
import { Collaboration } from "../src/collaboration.ts";
import { relevantContext } from "../src/context.ts";
import { captureBaseline, verify } from "../src/guardian.ts";
import { ProjectStore } from "../src/project-store.ts";
import { agentActivity } from "../src/state.ts";
import { Workspace } from "../src/workspace.ts";
import { fixture, writeSource } from "./fixtures.mjs";

const files = {
  "src/math.ts": "export function scale(value: number) { return value * 2; }",
  "src/view.ts": 'import { scale as measure } from "./math.ts"; export const display = () => measure(2);',
  "src/indirect.ts": 'import { display } from "./view.ts"; export const receipt = () => display();',
  "src/other.ts": "export const unrelated = 9;",
  "src/credentials.ts": "export const localFixtureOnly = 1;",
  "test/view.test.mjs": 'import { display } from "../src/view.ts"; import assert from "node:assert/strict"; assert.ok(display() > 0);',
};
const actor = { channel: "dashboard", label: "test-user" };
const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const storeEntry = new URL("../src/project-store.ts", import.meta.url).href;
const start = { title: "Scale migration", request: "Change scale safely.", goal: "Update the output.", owner: "codex",
  files: ["src/math.ts"], remaining: ["Update the caller", "Verify behavior"] };

function gitResult(root, ...args) {
  return spawnSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"),
    "-c", "core.hooksPath=.git/empty-hooks", "-c", "user.name=CodeMind test", "-c", "user.email=fixture@example.invalid", ...args],
  { cwd: root, windowsHide: true, encoding: "utf8" });
}
function git(root, ...args) {
  const command = gitResult(root, ...args);
  assert.equal(command.status, 0, command.stderr);
}
function initializeGit(root) {
  git(root, "init", "--quiet", "-b", "base");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--no-gpg-sign", "-m", "Starter");
}

test("SQLite durability and concurrent process writers preserve every entry and isolate projects", async (t) => {
  const root = fixture(t, files);
  const other = fixture(t, files);
  const ready = new ProjectStore(root);
  const identity = ready.projectId;
  ready.close();
  const source = 'import { ProjectStore } from ' + JSON.stringify(storeEntry) + ';' +
    'const store=new ProjectStore(process.argv[1]); try { for(let i=0;i<12;i++) store.insert("memory",{title:process.argv[2]+i}); } finally { store.close(); }';
  const writers = ["alpha","beta"].map((word) => spawn(process.execPath, ["--input-type=module", "-e", source, root, word],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] }));
  const statuses = await Promise.all(writers.map(async (child) => {
    let error = "";
    child.stderr.on("data", (chunk) => { error += chunk; });
    return { exit: (await once(child, "close"))[0], error };
  }));
  for (const result of statuses) assert.equal(result.exit, 0, result.error);
  const reopened = new ProjectStore(root);
  const distinct = new ProjectStore(other);
  try {
    assert.equal(reopened.projectId, identity);
    assert.notEqual(distinct.projectId, identity);
    assert.equal(reopened.list("memory", { limit: 30 }).total, 24);
    assert.equal(new Set(reopened.list("memory",{limit:30}).items.map(({ title }) => title)).size, 24);
    assert.equal(distinct.list("memory").total, 0);
  } finally { reopened.close(); distinct.close(); }
});

test("context ranks compiler evidence, applies exact budgets, and rejects stale or sensitive requests", (t) => {
  const root = fixture(t, files);
  const ws = new Workspace(root);
  const local = new Collaboration(ws);
  try {
    const rule = local.recordMemory({ kind: "rule", title: "Stable units", body: "Keep the public unit and verify it.", files: ["src/math.ts"] }, actor);
    assert.equal(rule.source, "user-definition");
    const output = relevantContext(local, { symbol: "scale", file: "src/math.ts", includeCode: true, depth: 3, maxBytes: 2600 }, ["test/view.test.mjs"]);
    assert.ok(output.items.some((item) => item.name === "src/view.ts" && item.evidence === "compiler"));
    assert.ok(output.items.some((item) => item.name === "Stable units"));
    assert.ok(!output.items.some((item) => item.name === "src/other.ts"));
    assert.equal(output.bytes, Buffer.byteLength(JSON.stringify(output)));
    assert.ok(output.bytes <= 2600);
    const small = relevantContext(local, { symbol: "scale", file: "src/math.ts", includeCode: true, maxBytes: 1024, limit: 1 });
    assert.ok(small.nextOffset !== null);
    const next = relevantContext(local, { symbol: "scale", file: "src/math.ts", maxBytes: 1024, offset: small.nextOffset, expectedFingerprint: small.index.fingerprint });
    assert.ok(next.items.every(({ name }) => name !== small.items[0].name));
    assert.throws(() => relevantContext(local, { file: ".env" }), /non-sensitive/);
    writeSource(root, "src/math.ts", "export function scale(value: number) { return value * 3; }");
    assert.throws(() => relevantContext(local, { file: "src/math.ts", expectedFingerprint: output.index.fingerprint }), /index changed/i);
    assert.equal(local.memory({ kind: "rule" }).items[0].freshness.state, "review");
  } finally { local.close(); ws.close(); }
});

test("task completion attaches actual Guardian evidence and warns about overlaps or changed baselines", async (t) => {
  const root = fixture(t, files);
  initializeGit(root);
  const workspace = new Workspace(root);
  const local = new Collaboration(workspace);
  try {
    let first = local.start(start, actor);
    const second = local.start({ ...start, title: "Competing change", owner: "antigravity" }, actor);
    assert.ok(first.baseline.commit);
    assert.equal(local.conflicts({ taskId: first.id }).overlap[0].taskId, second.id);
    first = local.progress({ id: first.id, revision: first.revision, status: "in_progress", remaining: [] }, actor);
    assert.throws(() => local.progress({ id: first.id, revision: 1, note: "Outdated revision" }, actor), /changed/);
    first = local.finish({ id: first.id, revision: first.revision }, actor);
    assert.equal(first.status, "awaiting_verification");
    assert.equal(first.verification, null);
    captureBaseline(workspace);
    writeSource(root, "src/math.ts", "export function scale(value: number) { return value * 3; }");
    assert.equal(local.task(first.id).changes.files[0].path, "src/math.ts");
    assert.equal(local.conflicts({ taskId: first.id }).actualGitConflicts.length, 0);
    const report = await verify(workspace, ["test/view.test.mjs"], true);
    assert.equal(report.tests?.passed, true, report.tests?.output);
    first = local.finish({ id: first.id, revision: first.revision }, actor);
    assert.equal(first.status, "completed");
    assert.equal(first.verificationCurrent, true);
    assert.equal(local.tasks({ status: "active" }).total, 1);
    const storedTest = local.recordMemory({ kind: "test", title: "Scale verification", body: "Guardian output is attached.",
      files: ["src/math.ts"], attachGuardian: true }, actor);
    assert.equal(storedTest.verification.testExitCode, 0);
    assert.equal(local.memory({ kind: "test" }).items[0].verificationCurrent, true);
    writeSource(root, "test/view.test.mjs", "// The approved test changed without touching the TypeScript index.");
    assert.equal(local.task(first.id).task.verificationCurrent, false);
    assert.equal(local.memory({ kind: "test" }).items[0].verificationCurrent, false);
    writeSource(root, "src/math.ts", "export function scale(value: number) { return value * 4; }");
    assert.equal(local.task(first.id).task.verificationCurrent, false);
    git(root, "switch", "-c", "changed");
    assert.equal(local.conflicts({ taskId: second.id }).baselineChanged, true);
    git(root, "add", "--", "src/math.ts");
    git(root, "commit", "--quiet", "--no-gpg-sign", "-m", "Change scale on first branch");
    git(root, "switch", "base");
    writeSource(root, "src/math.ts", "export function scale(value: number) { return value * 5; }");
    git(root, "add", "--", "src/math.ts");
    git(root, "commit", "--quiet", "--no-gpg-sign", "-m", "Change scale on second branch");
    const merge = gitResult(root, "merge", "--no-edit", "--no-gpg-sign", "changed");
    assert.equal(merge.status, 1, merge.stderr);
    assert.deepEqual(local.conflicts({ taskId: second.id }).actualGitConflicts, ["src/math.ts"]);
  } finally { local.close(); workspace.close(); }
});

test("MCP processes exchange persistent task packets while readonly and mismatched clients cannot write or accept", async (t) => {
  const root = fixture(t, files);
  initializeGit(root);
  const connect = async (name, write) => {
    const client = new Client({ name, version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, root, ...(write ? ["--allow-writes"] : [])] }));
    return client;
  };
  const sent = await connect("codex-fixture-sender", true);
  const received = await connect("claude-code-fixture-recipient", true);
  const read = await connect("read-only-fixture", false);
  const tool = (client, name, args = {}) => client.callTool({ name, arguments: args });
  const call = async (client, name, args = {}) => {
    const result = await tool(client, name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  };
  try {
    const tools = (await read.listTools()).tools;
    assert.ok(tools.length >= 21);
    assert.ok(tools.every(({ annotations, outputSchema }) => annotations.readOnlyHint && outputSchema.type === "object"));
    assert.equal((await call(read, "search_symbols", { query: "localFixtureOnly" })).total, 0);
    const mutations = (await sent.listTools()).tools.filter(({ annotations }) => !annotations.readOnlyHint);
    assert.deepEqual(mutations.map(({ name }) => name).sort(), [
      "accept_handoff", "create_handoff", "finish_task", "record_contract_statement", "record_project_decision", "record_task_progress", "start_task",
      "submit_review", "submit_review_response",
    ]);
    const decision = await call(sent, "record_project_decision", { kind: "decision", title: "Use thin wrapper", body: "This is an agent proposal." });
    assert.equal(decision.source, "agent-report");
    assert.ok((await tool(sent, "record_project_decision", { kind: "rule", title: "Forbidden elevation", body: "User rule" })).isError);
    assert.ok((await tool(sent, "record_project_decision", { kind: "decision", title: "Rejected", body: "password: SyntheticValue8912" })).isError);
    assert.equal((await call(read, "get_project_rules")).items.length, 0);
    assert.equal((await call(received, "search_project_memory", { query: "thin wrapper" })).items[0].id, decision.id);
    assert.equal((await call(read, "get_project_memory", { kind: "decision" })).items[0].verification, null);
    const task = await call(sent, "start_task", start);
    const progress = await call(sent, "record_task_progress", {
      id: task.id, revision: task.revision, status: "in_progress", completed: ["Update the caller"],
    });
    const packet = await call(sent, "create_handoff", { taskId: task.id, revision: progress.revision, to: "claude-code" });
    assert.ok(Number.isInteger(packet.stamp.indexRevision));
    assert.equal((await call(read, "get_handoff_context", { id: packet.id })).handoff.remaining[0], "Verify behavior");
    assert.equal((await call(read, "get_workspace_status")).writeTools, false);
    assert.ok((await tool(sent, "accept_handoff", { id: packet.id, revision: packet.revision })).isError);
    writeSource(root, "src/math.ts", "export function scale(value: number) { return value * 3; }");
    const picked = await call(received, "get_handoff_context", { id: packet.id });
    assert.equal(picked.freshness.state, "review");
    const accepted = await call(received, "accept_handoff", { id: packet.id, revision: packet.revision });
    assert.equal(accepted.task.owner, "claude-code");
    assert.equal(accepted.handoff.acceptedBy.channel, "mcp");
    assert.ok((await tool(received, "accept_handoff", { id: packet.id, revision: packet.revision })).isError);
    const [details, changes, conflicts, active] = await Promise.all([
      call(read, "get_task_context", { id: task.id }), call(received, "get_change_context", { taskId: task.id }),
      call(sent, "check_task_conflicts", { taskId: task.id }), call(read, "get_active_tasks"),
    ]);
    assert.equal(details.task.completed[0], "Update the caller");
    assert.equal(changes.taskChanges.files[0].path, "src/math.ts");
    assert.equal(conflicts.workingChangesAtRisk[0].path, "src/math.ts");
    assert.equal(active.items[0].id, task.id);
    const finish = await call(received, "finish_task", { id: task.id, revision: accepted.task.revision });
    assert.equal(finish.status, "awaiting_verification");
    assert.ok((await tool(received, "finish_task", { id: task.id, revision: accepted.task.revision })).isError);
    const context = await call(read, "get_relevant_context", { taskId: task.id, maxBytes: 1400, limit: 3 });
    assert.ok(context.bytes <= 1400);
    assert.ok(agentActivity(root).calls.some(({ tool, status }) => tool === "accept_handoff" && status === "error"));
    assert.ok(agentActivity(root).calls.some(({ tool, contextBytes }) => tool === "get_relevant_context" && contextBytes > 0));
  } finally { await Promise.all([sent.close(), received.close(), read.close()]); }
});

test("all agent registration formats preview, back up, preserve other entries, and remove only managed entries", (t) => {
  const root = fixture(t, files);
  const ws = new Workspace(root);
  const local = new Collaboration(ws);
  const documents = [
    ["codex", ".codex/config.toml", '[mcp_servers.other]\ncommand = "node"\nargs = []\n'],
    ["claude-code", ".mcp.json", '{"mcpServers":{"other":{"command":"node","args":[]}}}\n'],
    ["antigravity", ".agents/mcp_config.json", '{"mcpServers":{"other":{"command":"node","args":[]}}}\n'],
  ];
  try {
    for (const [agent, name, original] of documents) {
      writeSource(root, name, original);
      const input = { agent, action: "register", writes: true };
      const plan = previewRegistration(root, server, input);
      assert.equal(readFileSync(join(root, name), "utf8"), original);
      assert.throws(() => applyRegistration(local, root, server, { ...input, expectation: "0".repeat(64) }), /changed since preview/);
      const result = applyRegistration(local, root, server, { ...input, expectation: plan.expectation });
      assert.equal(readFileSync(join(root, ".codemind", result.backup), "utf8"), original);
      assert.match(readFileSync(join(root, name), "utf8"), /--allow-writes/);
      assert.throws(() => previewRegistration(root, server, input), /already exists/);
      const removal = { agent, action: "remove" };
      applyRegistration(local, root, server, { ...removal, expectation: previewRegistration(root, server, removal).expectation });
      const after = readFileSync(join(root, name), "utf8");
      assert.ok(after.includes("other"));
      assert.ok(!after.includes("codemind"));
    }
    const secretConfig = '{"mcpServers":{"other":{"env":{"GEMINI_API_KEY":"example-value-unused"}}}}';
    writeSource(root, ".mcp.json", secretConfig);
    assert.throws(() => previewRegistration(root, server, { agent: "claude-code", action: "register" }), /credentials/);
    assert.equal(readFileSync(join(root, ".mcp.json"), "utf8"), secretConfig);
  } finally { local.close(); ws.close(); }
});
