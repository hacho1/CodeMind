import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectImpact } from "../src/queries.ts";
import { checkProject } from "../src/project.ts";
import { Collaboration } from "../src/collaboration.ts";
import { relevantContext } from "../src/context.ts";
import { Workspace } from "../src/workspace.ts";
import { contextCases, expandFixture } from "./context-suite.mjs";

const parent = fileURLToPath(new URL("../.codemind-bench/", import.meta.url));
await mkdir(parent, { recursive: true });
const root = await mkdtemp(join(parent, "context-analysis-"));
await cp(fileURLToPath(new URL("./fixture/", import.meta.url)), root, { recursive: true });
await expandFixture(root);
const workspace = new Workspace(root);
const service = new Collaboration(workspace);
const rssBefore = process.memoryUsage().rss;
try {
  const begin = performance.now();
  const index = workspace.refresh();
  const indexMs = Math.round(performance.now() - begin);
  const rows = [];
  for (const task of contextCases) {
    const expected = new Set(task.dependents.map(([, file]) => file));
    const started = performance.now();
    const impact = inspectImpact(index, { symbol: task.symbol, file: task.file, depth: 3, limit: 40 });
    const impactMs = Math.round(performance.now() - started);
    const candidates = [...new Set([...impact.direct, ...impact.indirect].map(({ file }) => file))].filter((file) => file !== task.file);
    const found = candidates.filter((file) => expected.has(file));
    const contextStart = performance.now();
    const context = relevantContext(service, {
      symbol: task.symbol, file: task.file, depth: 3, includeCode: true, maxBytes: 8500, limit: 24,
    });
    const contextMs = Math.round(performance.now() - contextStart);
    const contextFiles = context.items.filter(({ kind }) => kind === "source").map(({ name }) => name);
    rows.push({
      task: task.id, expected: expected.size, predicted: candidates.length, truePositive: found.length,
      missed: [...expected].filter((file) => !candidates.includes(file)), extra: candidates.filter((file) => !expected.has(file)),
      impactMs, contextMs, contextBytes: context.bytes, contextFound: contextFiles.filter((file) => expected.has(file)).length,
      fileCount: index.project.sources.size, rssMiB: Math.round(process.memoryUsage().rss / 2**20),
    });
  }
  const checks = checkProject(index.project);
  const smoke = spawnSync(process.execPath, ["--test", "test/smoke.test.mjs"], { cwd: root, encoding: "utf8", windowsHide: true });
  const report = { indexMs, rssBeforeMiB: Math.round(rssBefore / 2**20), rows, compilerErrors: checks.errorCount, smokeExit: smoke.status };
  await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
  console.log("Context analysis report " + join(root, "report.json"));
  if (!checks.passed || smoke.status !== 0) process.exitCode = 1;
} finally {
  service.close();
  workspace.close();
}
