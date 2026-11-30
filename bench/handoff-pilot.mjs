import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cases, grade } from "./cases.mjs";
import { Collaboration } from "../src/collaboration.ts";
import { Workspace } from "../src/workspace.ts";
import { validateChanges } from "../src/project.ts";
import { captureBaseline, verify } from "../src/guardian.ts";

const [launcher, recipient, ...extra] = process.argv.slice(2);
if (launcher === "--grade") {
  console.log(JSON.stringify(await grade(resolve(recipient), cases[0])));
  process.exit();
}
const codex = /[\\/]/.test(launcher ?? "") ? resolve(launcher) : launcher;
const independentCodex = recipient === "codex";
if (!codex || extra.length) throw new Error("Usage: node bench/handoff-pilot.mjs <codex-executable> [agy-executable]");
const root = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const fixture = fileURLToPath(new URL("./fixture", import.meta.url));
const scenario = cases[0];
const completedBefore = ["Migrated retryDelay to milliseconds", "Updated scheduler to use milliseconds"];
const pending = "Preserve seconds-facing consumer outputs and run the existing tests";
const rule = "Keep the public outputs of all consumers stable and leave the supplied tests unchanged.";
const donorFiles = ["src/policy/backoff.ts", "src/dispatch/scheduler.ts"];
const env = { ...process.env };
for (const key of ["CODEX_WINDOWS_REGISTERED_CORE", "CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY", "CODEX_SHELL",
  "CODEX_APP_RUNTIME_CLI_PATH", "GOOGLE_GEMINI_BASE_URL", "NODE_TEST_CONTEXT"]) delete env[key];

const output = join(root, ".codemind-bench");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "handoff-pilot-"));
const structured = join(run, "structured");
const control = join(run, "control");
const first = join(run, "codex.jsonl");
const filePath = (path) => path.replaceAll("\\", "/");
const report = { startedAt: new Date().toISOString(), scenario: scenario.id, donor: null, arms: [] };

function git(cwd, ...args) {
  const execution = spawnSync("git", ["-c", "safe.directory=" + filePath(cwd), "-c", "core.hooksPath=.git/empty-hooks",
    "-c", "user.name=CodeMind Pilot", "-c", "user.email=pilot@example.invalid", ...args], {
    cwd, encoding: "utf8", windowsHide: true,
    env: { ...env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" },
  });
  assert.equal(execution.status, 0, execution.stderr);
  return execution.stdout;
}

async function prepare(cwd) {
  await cp(fixture, cwd, { recursive: true });
  if (independentCodex) await writeFile(join(cwd, "codemind.rules.json"), JSON.stringify({
    version: 1, rules: [{ id: "keep-tests", name: "Preserve the supplied tests", kind: "protected", paths: ["test/**"], severity: "error" }],
  }));
  git(cwd, "init", "--quiet", "-b", "handoff");
  await appendFile(join(cwd, ".git", "info", "exclude"), "\n.codemind/\n.agents/mcp_config.json\n");
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--no-gpg-sign", "-m", "Handoff pilot starter");
}

async function launch(command, args, cwd, stdout, input, credentials = false) {
  const out = openSync(stdout, "wx");
  const err = openSync(stdout + ".stderr", "wx");
  const sanitized = { ...env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.directory", GIT_CONFIG_VALUE_0: filePath(cwd) };
  if (!credentials) for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) delete sanitized[key];
  try {
    const start = Date.now();
    const child = spawn(command, args, { cwd, stdio: ["pipe", out, err], env: sanitized,
      timeout: independentCodex ? 240_000 : 180_000, windowsHide: true });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    const [exitCode, signal] = await once(child, "close");
    return { exitCode, signal, seconds: (Date.now() - start) / 1000 };
  } finally { closeSync(out); closeSync(err); }
}
const lines = (value) => value.split(/\r?\n/).filter(Boolean);
const events = (value) => lines(value).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
const scope = (checkout, writes = false) => [
  "-c", "mcp_servers.codemind.command=" + JSON.stringify(filePath(process.execPath)),
  "-c", "mcp_servers.codemind.args=" + JSON.stringify([filePath(entry), filePath(checkout), ...(writes ? ["--allow-writes"] : []),
    ...(independentCodex ? ["--profile=collaboration"] : [])]),
  "-c", "mcp_servers.codemind.required=true",
];
const codexCalls = (log) => log.filter(({ type, item }) => type === "item.completed" && item?.type === "mcp_tool_call").map(({ item }) => item);
const save = () => writeFile(join(run, "report.json"), JSON.stringify(report, null, 2));

function gradeFresh(checkout) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--grade", checkout], {
    cwd: checkout, encoding: "utf8", windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

await prepare(structured);
await prepare(control);
assert.equal(git(structured, "rev-parse", "HEAD"), git(control, "rev-parse", "HEAD"));
const workspace = new Workspace(structured);
const collaboration = new Collaboration(workspace);
try {
  if (independentCodex) {
    captureBaseline(workspace);
    await verify(workspace, ["test/smoke.test.mjs"], true);
  }
  collaboration.recordMemory({ kind: "rule", title: "Preserve public consumers", body: rule }, { channel: "dashboard", label: "pilot fixture" });
} finally { collaboration.close(); workspace.close(); }

const donorPrompt = [
  scenario.request, rule,
  "For this staged handoff exercise only edit src/policy/backoff.ts and src/dispatch/scheduler.ts. The remaining consumers must be left for a second agent.",
  'Use CodeMind start_task with title Retry migration, owner codex and files ["src/policy/backoff.ts","src/dispatch/scheduler.ts"]. Then use record_task_progress to start it. Apply and inspect the two edits.',
  "Record these completed steps verbatim: " + JSON.stringify(completedBefore) + ". Record one remaining step verbatim: " + JSON.stringify(pending) + ".",
  (independentCodex
    ? "Run node --test test/smoke.test.mjs and record the observed exit and failures as a progress note. Create a handoff to codex using sameAgent true."
    : "Create a handoff to antigravity.") +
    " Report its ID. Work only in this checkout. Do not commit, browse, install anything, modify tests, or delegate.",
].join("\n\n");
const donorFlags = [
  "-a", "never", "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
  "--sandbox", "workspace-write", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=medium",
  "-c", "project_doc_max_bytes=0", "-c", "web_search=disabled", "--disable", "plugins", "--disable", "apps",
  "--disable", "multi_agent", "--disable", "multi_agent_v2",
];
if (process.platform === "win32") donorFlags.push("-c", "windows.sandbox=unelevated");
const donorRun = await launch(codex, [...donorFlags, ...scope(structured, true), "-"], structured, first, donorPrompt);
const donorEvents = events(await readFile(first, "utf8"));
const calls = codexCalls(donorEvents);
const packet = calls.findLast(({ tool, status }) => tool === "create_handoff" && status === "completed")?.result?.structured_content;
const direct = gradeFresh(structured);
const edited = lines(git(structured, "diff", "--name-only", "HEAD")).sort();
report.donor = { ...donorRun, toolNames: calls.map(({ tool, status }) => ({ tool, status })),
  edited, grade: direct, packetId: packet?.id ?? null, tokenUsage: donorEvents.findLast(({type})=>type==="turn.completed")?.usage };
await save();
console.log("Handoff report " + join(run, "report.json"));
assert.equal(donorRun.exitCode, 0);
assert.ok(packet?.id);
assert.deepEqual(edited, [...donorFiles].sort());
assert.ok(direct.primary.passed && direct.dependents.find(({ id }) => id === "scheduler timestamp").passed);
assert.deepEqual(packet.completed, completedBefore);
assert.deepEqual(packet.remaining, [pending]);
for (const file of donorFiles) await cp(join(structured, file), join(control, file));
assert.equal(git(structured, "diff", "HEAD"), git(control, "diff", "HEAD"));
if (!recipient) {
  console.log("Codex wrote a real handoff packet. No recipient process was selected.");
  process.exit(0);
}

if (independentCodex) {
  await writeFile(join(run, "initial.diff"), git(structured, "diff", "HEAD"));
  const producerDiffs = donorFiles.map((path) => git(structured, "diff", "HEAD", "--", path));
  const incoming = "Work only in the checkout. Continue the remaining work using the Git diff. Preserve the two already-correct edits. " +
    "Run the existing tests. Do not edit tests, commit, install dependencies, or browse.";
  for (const [condition, checkout] of [["summary", control], ["structured", structured]]) {
    const state = new Workspace(checkout);
    const local = new Collaboration(state);
    try {
      if (condition === "summary") {
        // Both arms get identical source, rules and pending work. The baseline
        // here starts after the donor edits, so protected files are equivalent.
        captureBaseline(state);
      }
      const notes = condition === "structured"
        ? "Read get_handoff_context for " + packet.id + " and accept_handoff with its current revision before editing. Read the project's recorded rules. Record which checks ran and clear remaining work only after the code changes and checks are complete. Request finish_task."
        : ["# Handoff", rule, "Completed: " + completedBefore.join("; "), "Remaining: " + pending,
          "Next: " + packet.next, "Producer targets: " + donorFiles.join(", ")].join("\n");
      const destination = join(run, "codex-" + condition + ".jsonl");
      const result = await launch(codex, [...donorFlags, ...(condition === "structured" ? scope(checkout, true) : []), "-"],
        checkout, destination, [scenario.request, rule, incoming, notes].join("\n\n"));
      const log = events(await readFile(destination, "utf8"));
      const model = log.findLast(({ type }) => type === "turn.completed");
      const id = log.find(({ type }) => type === "thread.started")?.thread_id;
      const calls = codexCalls(log).map(({ tool, status, error }) => ({ tool, status, error: !!error }));
      const exploration = log.filter(({ type, item }) => type === "item.completed" && item?.type === "command_execution" &&
        /\b(?:rg|grep|cat|find|Get-Content|Get-ChildItem|Get-Item|Select-String)\b/i.test(item.command ?? "")).length;
      const validation = await verify(state, ["test/smoke.test.mjs"], true);
      const evaluation = gradeFresh(checkout);
      const pendingChecks = new Set(direct.dependents.filter(({ passed }) => !passed).map(({ id }) => id));
      const remaining = evaluation.dependents.filter(({ id, passed }) => pendingChecks.has(id) && passed).length;
      let handoff;
      let finalized;
      if (condition === "structured") {
        handoff = local.handoff(packet.id).handoff;
        const { task } = local.task(handoff.taskId);
        if (handoff.status === "accepted" && evaluation.primary.passed && evaluation.dependents.every(({ passed }) => passed) &&
          validation.tests?.passed && validation.architecture.added.total === 0 && task.remaining.length === 0 && task.status !== "completed") {
          finalized = local.finish({ id: task.id, revision: task.revision }, { channel: "dashboard", label: "pilot Guardian evaluator" }).status;
        } else finalized = task.status;
      }
      const diff = git(checkout, "diff", "HEAD");
      const producerChanges = donorFiles.filter((path, index) => git(checkout, "diff", "HEAD", "--", path) !== producerDiffs[index]);
      await writeFile(join(run, condition + ".diff"), diff);
      const journal = events(await readFile(join(checkout, ".codemind/agent-events.jsonl"), "utf8").catch(() => ""));
      const callTimes = journal.filter(({ type, session }) => type === "call" && session === handoff?.acceptedBy?.session)
        .map(({ tool, status, elapsedMs }) => ({ tool, status, elapsedMs }));
      report.arms.push({ condition, ...result, independentThread: !!id && id !== donorEvents.find(({ type }) => type === "thread.started")?.thread_id,
        calls, callTimes, exploration, usage: model?.usage ?? null, completed: !!model,
        accepted: handoff?.status === "accepted", separateMcpSession: !!handoff?.acceptedBy?.session && handoff.author?.session !== handoff.acceptedBy.session,
        finalized, remainingContracts: { passed: remaining, total: pendingChecks.size }, producerChanges,
        tests: validation.tests?.exitCode, diagnostics: validation.diagnostics, architecture: validation.architecture, grade: evaluation,
      });
      await save();
    } finally { local.close(); state.close(); }
  }
  process.exitCode = report.arms.some(({ exitCode, remainingContracts }) => exitCode !== 0 || remainingContracts.passed !== remainingContracts.total) ? 1 : 0;
  process.exit();
}

const agyConfig = join(structured, ".agents");
await mkdir(agyConfig);
await writeFile(join(agyConfig, "mcp_config.json"), JSON.stringify({ mcpServers: {
  codemind: { command: process.execPath, args: [entry, structured, "--allow-writes"] },
} }));
const settings = join(run, "agy-settings.json");
await writeFile(settings, JSON.stringify({ modelProvider: "gemini" }));
const common = [
  scenario.request, rule,
  "Continue only the outstanding work. Work in this checkout. Do not browse, install, commit, delegate, or change the supplied tests.",
  'In your final response report an object with completedBefore and remainingBefore arrays containing the steps you received verbatim.',
].join("\n\n");
const requireSchema = JSON.stringify({ type: "object", properties: {
  completedBefore: { type: "array", items: { type: "string" } },
  remainingBefore: { type: "array", items: { type: "string" } },
}, required: ["completedBefore", "remainingBefore"] });
function reported(output) {
  try {
    for (const value of [output, output.result, output.response, output.output, output.structured_output]) {
      if (!value) continue;
      try {
        const v = typeof value === "string" ? JSON.parse(value.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")) : value;
        if (Array.isArray(v.completedBefore) && Array.isArray(v.remainingBefore)) return v;
      } catch {}
    }
  } catch {}
  return null;
}
for (const [condition, checkout] of [["summary", control], ["structured", structured]]) {
  const before = await Promise.all(donorFiles.map((path) => readFile(join(checkout, path), "utf8")));
  const incoming = condition === "structured"
    ? "Use CodeMind get_handoff_context and accept_handoff for packet " + packet.id + " before continuing."
    : "Read the Git diff. Completed work: " + JSON.stringify(completedBefore) + ". Remaining work: " + JSON.stringify([pending]) + ". Handoff notes: " + packet.next;
  const path = join(run, "agy-" + condition + ".json");
  const args = ["--settings", settings, "--sandbox", "--mode", "accept-edits", "--effort", "medium",
    "--disable-slash-commands", "--print-timeout", "150s", "--output-format", "json", "--json-schema", requireSchema,
    "--log-file", join(run, "agy-" + condition + ".log")];
  if (process.env.CODEMIND_AGY_MODEL) args.push("--model", process.env.CODEMIND_AGY_MODEL);
  const result = await launch(recipient, [...args, "--print", common + "\n\n" + incoming], checkout, path, "", true);
  const text = await readFile(path, "utf8");
  let response = {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) response = parsed;
  } catch {}
  const statements = reported(response);
  const exact = (actual, expected) => actual.length === expected.length && [...new Set(actual)].length === actual.length &&
    expected.every((step) => actual.includes(step));
  const changed = await Promise.all(donorFiles.map((file) => readFile(join(checkout, file), "utf8")));
  const evaluation = gradeFresh(checkout);
  const pendingChecks = new Set(direct.dependents.filter(({ passed }) => !passed).map(({ id }) => id));
  const remainingPassed = evaluation.dependents.filter(({ id, passed }) => pendingChecks.has(id) && passed).length;
  const tests = spawnSync(process.execPath, ["--test", "test/smoke.test.mjs"], { cwd: checkout, windowsHide: true });
  const type = validateChanges(checkout);
  let transferred = false;
  if (condition === "structured") {
    const state = new Workspace(checkout);
    const local = new Collaboration(state);
    try { transferred = local.handoff(packet.id).handoff.acceptedBy?.channel === "mcp"; }
    finally { local.close(); state.close(); }
  }
  report.arms.push({
    condition, ...result, transferred, usage: response.usage ?? null, report: statements,
    understanding: statements && { completed: exact(statements.completedBefore, completedBefore), remaining: exact(statements.remainingBefore, [pending]) },
    remainingContracts: { passed: remainingPassed, total: pendingChecks.size },
    repeats: changed.filter((value, i) => value !== before[i]).length,
    ruleViolations: lines(git(checkout, "diff", "--name-only", "HEAD")).filter((file) => file.startsWith("test/")),
    diagnosticCount: type.errorCount, testExit: tests.status, grade: evaluation,
    failure: /RESOURCE_EXHAUSTED|quota exceeded|429/i.test(response.error ?? "") ? "provider-quota" :
      /UNAVAILABLE|503/i.test(response.error ?? "") ? "provider-unavailable" :
      result.exitCode !== 0 ? "recipient-failed" : condition === "structured" && !transferred ? "handoff-not-accepted" : null,
  });
  await save();
}
if (report.arms.some(({ failure }) => failure)) process.exitCode = 1;
