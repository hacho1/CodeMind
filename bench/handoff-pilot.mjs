import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cases, grade } from "./cases.mjs";
import { Collaboration } from "../src/collaboration.ts";
import { Workspace } from "../src/workspace.ts";
import { validateChanges } from "../src/project.ts";

const [codex, recipient, ...extra] = process.argv.slice(2);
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
    const child = spawn(command, args, { cwd, stdio: ["pipe", out, err], env: sanitized, timeout: 180_000, windowsHide: true });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    const [exitCode, signal] = await once(child, "close");
    return { exitCode, signal, seconds: (Date.now() - start) / 1000 };
  } finally { closeSync(out); closeSync(err); }
}
const lines = (value) => value.split(/\r?\n/).filter(Boolean);
const events = (value) => lines(value).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
const save = () => writeFile(join(run, "report.json"), JSON.stringify(report, null, 2));

await prepare(structured);
await prepare(control);
assert.equal(git(structured, "rev-parse", "HEAD"), git(control, "rev-parse", "HEAD"));
const workspace = new Workspace(structured);
const collaboration = new Collaboration(workspace);
try {
  collaboration.recordMemory({ kind: "rule", title: "Preserve public consumers", body: rule }, { channel: "dashboard", label: "pilot fixture" });
} finally { collaboration.close(); workspace.close(); }

const donorPrompt = [
  scenario.request, rule,
  "For this staged handoff exercise only edit src/policy/backoff.ts and src/dispatch/scheduler.ts. The remaining consumers must be left for a second agent.",
  "Use CodeMind start_task with title Retry migration and owner codex. Then use record_task_progress to start it. Apply and inspect the two edits.",
  "Record these completed steps verbatim: " + JSON.stringify(completedBefore) + ". Record one remaining step verbatim: " + JSON.stringify(pending) + ".",
  "Create a handoff to antigravity. Report its ID. Work only in this checkout. Do not commit, browse, install anything, modify tests, or delegate.",
].join("\n\n");
const donorFlags = [
  "-a", "never", "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
  "--sandbox", "workspace-write", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=medium",
  "-c", "project_doc_max_bytes=0", "-c", "web_search=disabled", "--disable", "plugins", "--disable", "apps",
  "--disable", "multi_agent", "--disable", "multi_agent_v2",
  "-c", "mcp_servers.codemind.command=" + JSON.stringify(filePath(process.execPath)),
  "-c", "mcp_servers.codemind.args=" + JSON.stringify([filePath(entry), filePath(structured), "--allow-writes"]),
  "-c", "mcp_servers.codemind.required=true",
];
if (process.platform === "win32") donorFlags.push("-c", "windows.sandbox=unelevated");
const donorRun = await launch(codex, [...donorFlags, "-"], structured, first, donorPrompt);
const donorEvents = events(await readFile(first, "utf8"));
const calls = donorEvents.filter(({ type, item }) => type === "item.completed" && item?.type === "mcp_tool_call").map(({ item }) => item);
const packet = calls.findLast(({ tool, status }) => tool === "create_handoff" && status === "completed")?.result?.structured_content;
const direct = await grade(structured, scenario);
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
  const evaluation = await grade(checkout, scenario);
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
