import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cases, grade } from "./cases.mjs";
import { contextCases, expandFixture, protectedPath } from "./context-suite.mjs";
import { validateChanges } from "../src/project.ts";
import { inspectArchitecture } from "../src/architecture.ts";
import { Workspace } from "../src/workspace.ts";

const [launcher = "codex", caseId, ...extra] = process.argv.slice(2);
const cli = /[\\/]/.test(launcher) ? resolve(launcher) : launcher;
const baseline = process.env.CODEMIND_BENCH_V04 ? resolve(process.env.CODEMIND_BENCH_V04) : undefined;
const expanded = process.env.CODEMIND_BENCH_SUITE === "context";
const comparison = process.env.CODEMIND_BENCH_METHOD ?? (expanded ? "context" : "analysis");
if (!["context", "analysis"].includes(comparison)) throw new Error("CODEMIND_BENCH_METHOD must be context or analysis.");
const contractCase = {
  ...contextCases[0],
  id: "retry-contract",
  request: "Change retryDelay(attempt) to return { milliseconds, capped }. Milliseconds must preserve the existing exponential backoff, flooring and lower bound for attempt, and 60-second maximum. capped must be true precisely when the unbounded delay exceeds 60 seconds. Existing downstream APIs and output formats, including their time units, must stay compatible. Keep the supplied tests and region policies unchanged.",
  primary: ["retry delay public contract", cases[0].file, "retryDelay", (delay) => {
    assert.deepEqual([-2, 0, 1, 2.9, 5, 6, 20].map(delay), [1000, 1000, 2000, 4000, 32000, 60000, 60000]
      .map((milliseconds, index) => ({ milliseconds, capped: index >= 5 })));
  }],
};
const suite = baseline ? [contractCase] : expanded ? contextCases : cases;
const tasks = caseId ? suite.filter(({ id }) => id === caseId) : suite;
if (extra.length || !tasks.length) {
  throw new Error(`Usage: node bench/run.mjs [codex-executable] [${cases.map(({ id }) => id).join("|")}]`);
}
const model = process.env.CODEMIND_BENCH_MODEL || "gpt-6.2-sol";
const effort = process.env.CODEMIND_BENCH_EFFORT || "medium";
const project = fileURLToPath(new URL("../", import.meta.url));
const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const fixture = fileURLToPath(new URL("./fixture", import.meta.url));
const env = { ...process.env };
for (const key of [
  "CODEX_WINDOWS_REGISTERED_CORE", "CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY", "CODEX_SHELL", "CODEX_APP_RUNTIME_CLI_PATH",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN",
]) delete env[key];

function command(program, args, cwd) {
  return spawnSync(program, args, { cwd, env, encoding: "utf8", windowsHide: true });
}

function gitDirectory(path) {
  return path.replaceAll("\\", "/");
}

function sessionEnv(workspace) {
  const index = Number(env.GIT_CONFIG_COUNT || 0);
  return {
    ...env,
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: "safe.directory",
    [`GIT_CONFIG_VALUE_${index}`]: gitDirectory(workspace),
  };
}

function git(args, cwd) {
  const output = command("git", ["-c", "core.hooksPath=.git/codemind-hooks", "-c", `safe.directory=${gitDirectory(cwd).replace(/\/$/, "")}`, ...args], cwd);
  if (output.error || output.status !== 0) throw new Error(output.error?.message || output.stderr.trim());
  return output.stdout.trimEnd();
}

function prompt(task) {
  return [
    task.request,
    "Work inside this checkout. Preserve unrelated behavior and the supplied tests. Do not install dependencies or browse.",
    baseline ? "If get_relevant_context is available, call it before editing with symbol " + task.symbol + ", file " + task.file +
      ", depth 3 and maxBytes 8500. Investigate any additional references you need."
      : comparison === "context"
      ? `If get_relevant_context is available, call it before editing with symbol ${task.symbol}, file ${task.file}, includeCode true, depth 3 and maxBytes 8500. You can inspect more files if needed.`
      : `If analyze_change_impact is available, call it for ${task.symbol} in ${task.file} before editing. Otherwise inspect the references with the tools you have.`,
    "Run the existing tests. If validate_changes is available, call it after editing.",
  ].join("\n\n");
}

async function session(task, condition, workspace, logs) {
  const flags = [
    "-a", "never", "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
    "--sandbox", "workspace-write", "-C", workspace, "-m", model,
    "-c", `model_reasoning_effort=${effort}`, "-c", "project_doc_max_bytes=0", "-c", "web_search=disabled",
    "--disable", "plugins", "--disable", "apps", "--disable", "multi_agent", "--disable", "multi_agent_v2",
  ];
  if (process.platform === "win32") flags.push("-c", "windows.sandbox=unelevated");
  if (condition !== "without") {
    const tomlPath = (path) => path.replaceAll("\\", "/");
    const serverFile = condition === "v04-full" ? join(baseline, "src", "server.ts") : server;
    flags.push(
      "-c", `mcp_servers.codemind.command=${JSON.stringify(tomlPath(process.execPath))}`,
      "-c", `mcp_servers.codemind.args=${JSON.stringify([tomlPath(serverFile), tomlPath(workspace),
        ...(condition === "v041-essential" ? ["--profile=essential"] : [])])}`,
      "-c", "mcp_servers.codemind.required=true",
      "-c", "mcp_servers.codemind.startup_timeout_sec=30",
    );
  }

  const stdout = join(logs, "codex.jsonl");
  const stdoutFd = openSync(stdout, "wx");
  const stderrFd = openSync(join(logs, "codex.stderr.log"), "wx");
  let exitCode;
  let signal;
  let startupError;
  const start = Date.now();
  try {
    const child = spawn(cli, [...flags, "-"], {
      cwd: workspace, env: sessionEnv(workspace), stdio: ["pipe", stdoutFd, stderrFd], timeout: baseline ? 240_000 : 600_000, windowsHide: true,
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt(task));
    [exitCode, signal] = await once(child, "close");
  } catch (error) {
    startupError = error.message;
  } finally {
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }

  const elapsedSeconds = (Date.now() - start) / 1000;
  const events = (await readFile(stdout, "utf8")).split(/\r?\n/).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const completed = events.findLast(({ type }) => type === "turn.completed");
  const calls = events.filter(({ type, item }) => type === "item.completed" && item?.type === "mcp_tool_call");
  const mcpCalls = calls.map(({ item }) => ({
    id: item.id,
    server: item.server,
    tool: item.tool,
    status: item.status,
    succeeded: item.status === "completed" && !item.error && item.result?.isError !== true && item.result?.is_error !== true,
  }));
  const explorationEvents = events.filter(({ type, item }) => type === "item.completed" && item?.type === "command_execution" &&
    /\b(?:rg|grep|cat|find|Get-Content|Get-ChildItem|Get-Item|Select-String)\b/i.test(item.command ?? "")).length;
  const journal = await readFile(join(workspace, ".codemind/agent-events.jsonl"), "utf8").catch(() => "");
  const mcpTimings = journal.split(/\r?\n/).flatMap((line) => {
    try {
      const { type, tool, status, elapsedMs } = JSON.parse(line);
      return type === "call" ? [{ tool, status, elapsedMs }] : [];
    } catch { return []; }
  });
  return { explorationEvents, exitCode, signal, startupError, completed: exitCode === 0 && !!completed, elapsedSeconds, mcpCalls,
    mcpTimings, usage: completed?.usage };
}

const cliVersion = command(cli, ["--version"], project);
if (cliVersion.error || cliVersion.status !== 0) {
  throw new Error("A working standalone Codex CLI executable is required. See README.md.");
}


const outputDirectory = join(project, ".codemind-bench");
await mkdir(outputDirectory, { recursive: true });
const runDirectory = await mkdtemp(join(outputDirectory, "pilot-"));
const starter = join(runDirectory, "starter");
async function prepareCheckout(workspace) {
  await cp(fixture, workspace, { recursive: true });
  if (expanded || baseline) await expandFixture(workspace);
  if (baseline) await writeFile(join(workspace, "codemind.rules.json"), JSON.stringify({ version: 1, rules: [
    { id: "stable-policies-and-tests", name: "Preserve region policies and tests", kind: "protected",
      paths: ["src/regions/**", "test/**", "codemind.rules.json", "tsconfig.json", "package.json"], severity: "error" },
  ] }));
  git(["init", "--quiet", "-b", "benchmark"], workspace);
  await appendFile(join(workspace, ".git", "info", "exclude"), "\n.codemind/\n");
  git(["add", "--all"], workspace);
  git(["-c", "user.name=CodeMind Benchmark", "-c", "user.email=benchmark@example.invalid",
    "commit", "--quiet", "--no-gpg-sign", "-m", "Benchmark starter"], workspace);
}

await prepareCheckout(starter);
const base = validateChanges(starter);
if (!base.passed) throw new Error("The starter fixture must compile before the benchmark.");
const startTree = git(["rev-parse", "HEAD^{tree}"], starter);
const report = {
  startedAt: new Date().toISOString(), model, effort, cliVersion: cliVersion.stdout.trim(),
  nodeVersion: process.version, compilerVersion: base.compilerVersion, sourceFiles: base.sourceFiles, expanded, comparison, startTree, runs: [],
};
console.log(`Codex ${model} (${effort}) · fixture ${startTree.slice(0, 10)} · ${runDirectory}`);

async function run(task, condition) {
  const arm = join(runDirectory, `${task.id}-${condition}`);
  const workspace = join(arm, "workspace");
  await mkdir(arm);
  await prepareCheckout(workspace);
  if (git(["rev-parse", "HEAD^{tree}"], workspace) !== startTree) throw new Error("Checkout start tree differs.");
  console.log(`Running ${task.id} / ${condition}`);
  const codex = await session(task, condition, workspace, arm);
  const status = git(["status", "--short", "--untracked-files=all"], workspace);
  await writeFile(join(arm, "changes.diff"), git(["diff", "--binary", "HEAD"], workspace) + "\n");
  const tests = command(process.execPath, ["--test", "test/smoke.test.mjs"], workspace);
  await writeFile(join(arm, "smoke.log"), (tests.stdout ?? "") + (tests.stderr ?? ""));
  let typecheck;
  try { typecheck = validateChanges(workspace); } catch (error) { typecheck = { passed: false, error: error.message }; }
  const changedPaths = [...new Set([
    ...git(["diff", "--name-only", "HEAD"], workspace).split("\n"),
    ...git(["ls-files", "--others", "--exclude-standard"], workspace).split("\n"),
  ].filter(Boolean))];
  const unrelated = expanded || baseline ? changedPaths.filter(protectedPath) : [];
  let architecture;
  if (baseline) {
    const index = new Workspace(workspace);
    try { architecture = inspectArchitecture(index.refresh(), undefined, changedPaths); }
    finally { index.close(); }
  }
  const result = { task: task.id, condition, codex, status, changedPaths, unrelated, smokeExitCode: tests.status, typecheck, architecture,
    ...(await grade(workspace, task)) };
  const misses = result.dependents.filter(({ passed }) => !passed).length;
  console.log(`${task.id} / ${condition}: completed=${codex.completed}, primary=${result.primary.passed}, downstream failures=${misses}/${result.dependents.length}, MCP=${codex.mcpCalls.filter(({ succeeded }) => succeeded).length}`);
  return result;
}

for (const [index, task] of tasks.entries()) {
  const order = baseline ? ["without", "v04-full", "v041-essential"] : index % 2 === 0 ? ["without", "with"] : ["with", "without"];
  if (expanded || baseline) {
    for (const condition of order) {
      report.runs.push(await run(task, condition));
      await writeFile(join(runDirectory, "report.json"), JSON.stringify(report, null, 2) + "\n");
    }
  } else report.runs.push(...await Promise.all(order.map((condition) => run(task, condition))));
  await writeFile(join(runDirectory, "report.json"), JSON.stringify(report, null, 2) + "\n");
}
console.log(`Report saved to ${join(runDirectory, "report.json")}`);
if (report.runs.some(({ codex }) => !codex.completed)) process.exitCode = 1;
