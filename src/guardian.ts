import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import { checkProject, resolveProjectFile } from "./project.ts";
import { contentHash, endpoints, fileId, traceRelations } from "./relations.ts";
import { inspectArchitecture } from "./architecture.ts";
import { changesSince, gitContext, type GitContext } from "./git-context.ts";
import { containsSecret } from "./redaction.ts";
import { canonical } from "./project-paths.ts";
import { readState, saveState } from "./state.ts";
import { compactChanges, compareSnapshots, type IndexState, type Snapshot, type Workspace } from "./workspace.ts";

type CompilerResult = ReturnType<typeof checkProject>;
type Diagnostic = CompilerResult["diagnostics"][number];
type Baseline = { format: 1; snapshot: Snapshot; compiler: CompilerResult; git?: GitContext };
type TestCounts = { tests: number; passed: number; failed: number; skipped: number; todo: number; cancelled: number };
type TestRun = {
  command: string[];
  exitCode: number | null;
  timedOut: boolean;
  passed: boolean;
  output: string;
  outputClipped: boolean;
  fingerprints: Record<string, string>;
  runnerCompleted: boolean;
  cases: { file: string; counts: TestCounts }[];
};
const testExtension = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

export function testPolicy(root: string, files: string[]) {
  if (files.length > 12) throw new Error("Choose up to 12 test files.");
  return [...new Set(files)].map((file) => {
    const resolved = testExtension.test(file) && resolveProjectFile(root, file);
    if (!resolved) throw new Error("Invalid project-relative test file: " + file);
    return relative(root, resolved).replaceAll("\\", "/");
  });
}

export function relatedTests(index: IndexState, files: string[], approved: string[]) {
  const candidates = new Set([
    ...approved,
    ...index.project.sourceNames.filter((file) => testExtension.test(file)),
  ]);
  const affected = new Set(files);
  for (const file of files) {
    for (const { id } of traceRelations(index.graph.local, fileId(file), "in", 5)) affected.add(id.slice(5));
  }
  const bySource = endpoints(index.graph.local).out;
  return [...candidates].map((file) => {
    const dependencies = new Set((bySource.get(fileId(file)) ?? []).map(({ to }) => to.slice(5)));
    const path = approved.includes(file) && index.project.read(file) === undefined ? resolveProjectFile(index.project.root, file) : undefined;
    if (path) {
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
        const specifier = statement.moduleSpecifier.text;
        const candidate = specifier.startsWith(".") ? resolve(dirname(path), specifier) : undefined;
        const projectFile = candidate && index.project.sourcePath(candidate);
        if (projectFile) dependencies.add(projectFile);
      }
    }
    const evidence = [...dependencies].filter((dependency) => affected.has(dependency));
    if (affected.has(file)) evidence.unshift(file);
    return { file, approved: approved.includes(file), related: evidence.length > 0, evidence };
  }).sort((a, b) => Number(b.related) - Number(a.related) || a.file.localeCompare(b.file));
}

const diagnosticKey = (entry: Diagnostic) => JSON.stringify([entry.location?.file, entry.code, entry.category, entry.message]);

export function compareDiagnostics(before: Diagnostic[], after: Diagnostic[]) {
  const previous = new Map<string, Diagnostic[]>();
  for (const diagnostic of before) {
    const key = diagnosticKey(diagnostic);
    const entries = previous.get(key) ?? [];
    entries.push(diagnostic);
    previous.set(key, entries);
  }
  const introduced: Diagnostic[] = [];
  const existing: Diagnostic[] = [];
  for (const diagnostic of after) {
    const matches = previous.get(diagnosticKey(diagnostic));
    if (matches?.length) {
      matches.pop();
      existing.push(diagnostic);
    } else introduced.push(diagnostic);
  }
  return { introduced, existing, resolved: [...previous.values()].flat() };
}

export async function runApprovedTests(root: string, files: string[], signal?: AbortSignal,
  contractHashes?: Record<string, string>): Promise<TestRun> {
  const paths = files.map((file) => {
    const path = resolveProjectFile(root, file);
    if (!path) throw new Error("Approved test file disappeared: " + file);
    return path;
  });
  const fingerprints = Object.fromEntries(paths.map((path, index) => {
    const bytes = readFileSync(path);
    if (contractHashes && contractHashes[files[index]] !== createHash("sha256").update(bytes).digest("hex")) {
      throw new Error("An approved test changed before execution.");
    }
    return [files[index], contentHash(bytes.toString("utf8"))];
  }));
  const command = [process.execPath, "--test", ...files];
  const timeoutMs = 90_000;
  const env = contractHashes ? Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:path|systemroot|systemdrive|windir|userprofile|localappdata|appdata|home|temp|tmp|pathext|programfiles(?:\(x86\))?|comspec)$/i.test(key)))
    : { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    const reporter = import.meta.url.endsWith(".ts") ? "./approved-test-reporter.ts" : "./approved-test-reporter.js";
    const args = contractHashes ? ["--test", "--test-reporter=spec",
      "--test-reporter=" + new URL(reporter, import.meta.url).href,
      "--test-reporter-destination=stdout", "--test-reporter-destination=stdout", ...paths] : ["--test", ...paths];
    const child = spawn(process.execPath, args, {
      cwd: root, env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "pipe"], signal,
    });
    let output = "";
    let outputClipped = false;
    let timedOut = false;
    const append = (chunk: string) => {
      outputClipped ||= output.length + chunk.length > 28_000;
      output = (output + chunk).slice(-28_000);
    };
    child.stdout?.setEncoding("utf8").on("data", append);
    child.stderr?.setEncoding("utf8").on("data", append);
    const metadata = child.stdio[3];
    let summaries = "";
    let summariesClipped = false;
    if (metadata && "setEncoding" in metadata) metadata.setEncoding("utf8").on("data", (chunk: string) => {
      summariesClipped ||= summaries.length + chunk.length > 32_000;
      if (!summariesClipped) summaries += chunk;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      child.stdout?.destroy();
      child.stderr?.destroy();
      metadata?.destroy();
    }, timeoutMs);
    child.on("error", (error) => append(error.message + "\n"));
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      const sanitized = output.split(/\r?\n/).map((line) => containsSecret(line) ? "[credential omitted]" : line).join("\n");
      const cases: TestRun["cases"] = [];
      let runnerCompleted = false;
      if (!summariesClipped) {
        try {
          const rows = summaries.trim().split("\n").filter(Boolean).map((row) =>
            JSON.parse(row) as { file?: string; counts: TestCounts; success: boolean });
          const summary = rows.at(-1);
          runnerCompleted = typeof summary?.success === "boolean" && summary.file === undefined;
          for (const [i, path] of paths.entries()) {
            const matching = rows.filter(({ file }) => file && canonical(file) === canonical(path));
            if (matching.length === 1 && matching[0].counts) cases.push({ file: files[i], counts: matching[0].counts });
          }
        } catch { runnerCompleted = false; }
      }
      resolve({ command, exitCode, timedOut, passed: exitCode === 0 && !timedOut, output: sanitized, outputClipped,
        fingerprints, runnerCompleted, cases });
    });
  });
}

export function testEvidenceCurrent(root: string, fingerprints: Record<string, string>) {
  return Object.entries(fingerprints).every(([file, hash]) => {
    const path = resolveProjectFile(root, file);
    try { return !!path && contentHash(readFileSync(path, "utf8")) === hash; }
    catch { return false; }
  });
}

export function baseline(root: string, scope?: string) {
  const saved = readState<Baseline>(root, "baseline.json", scope);
  if (saved && (saved.format !== 1 || !saved.snapshot?.files || !Array.isArray(saved.compiler?.diagnostics))) {
    throw new Error("CodeMind cannot read this baseline format.");
  }
  return saved;
}

export function captureBaseline(workspace: Workspace) {
  const current = workspace.refresh();
  const saved: Baseline = {
    format: 1,
    snapshot: { ...current.snapshot, capturedAt: new Date().toISOString() },
    compiler: checkProject(current.project, Infinity),
    git: gitContext(current),
  };
  saveState(workspace.root, "baseline.json", saved, workspace.scopeKey);
  return { capturedAt: saved.snapshot.capturedAt, files: Object.keys(saved.snapshot.files).length, errors: saved.compiler.errorCount };
}

export function reviewedPaths(index: IndexState, saved?: Baseline, files: string[] = [], now = gitContext(index)) {
  const changes = saved?.git ? changesSince(index, saved.git, now).files : now.files;
  return [...new Set([...files, ...changes.flatMap(({ path, former }) => former ? [path, former] : [path])])];
}

export function snapshotDiff(before: Snapshot, after: Snapshot, file: string, former?: string) {
  const oldText = Object.hasOwn(before.files, former ?? file) ? before.files[former ?? file].text : "";
  const newText = Object.hasOwn(after.files, file) ? after.files[file].text : "";
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);
  let first = 0;
  while (first < oldLines.length && first < newLines.length && oldLines[first] === newLines[first]) first += 1;
  let last = 0;
  while (last < oldLines.length - first && last < newLines.length - first &&
    oldLines[oldLines.length - 1 - last] === newLines[newLines.length - 1 - last]) last += 1;
  const start = Math.max(0, first - 3);
  const oldEnd = Math.min(oldLines.length, oldLines.length - last + 3);
  const newEnd = Math.min(newLines.length, newLines.length - last + 3);
  const clip = (lines: string[], end: number) => lines.slice(start, Math.min(end, start + 100)).map((line) => line.slice(0, 400));
  return {
    startLine: start + 1, before: clip(oldLines, oldEnd), after: clip(newLines, newEnd),
    changedFrom: first + 1,
    oldChangedTo: oldLines.length - last,
    newChangedTo: newLines.length - last,
    clipped: oldEnd - start > 100 || newEnd - start > 100,
  };
}

export async function verify(workspace: Workspace, approved: string[], runTests: boolean, signal?: AbortSignal) {
  const saved = baseline(workspace.root, workspace.scopeKey);
  if (!saved) throw new Error("Save a baseline before comparing changes.");
  if (runTests && !approved.length) throw new Error("Launch with approved --test files to run tests.");
  const current = workspace.refresh();
  const revision = workspace.status.revision;
  const changes = compareSnapshots(saved.snapshot, current.snapshot);
  const check = checkProject(current.project, Infinity);
  const diagnostics = compareDiagnostics(saved.compiler.diagnostics, check.diagnostics);
  const touched = new Set(changes.files.flatMap(({ path, from }) => from ? [path, from] : [path]));
  const affected = new Map<string, string[]>();
  const edges = [...saved.snapshot.relations, ...current.graph.local].filter(({ from, to }) => from.startsWith("file:") && to.startsWith("file:"));
  for (const file of touched) {
    for (const { id, chain } of traceRelations(edges, fileId(file), "in", 4)) {
      const dependent = id.slice(5);
      if (!touched.has(dependent) && !affected.has(dependent)) affected.set(dependent, chain.map(({ file }) => file).concat(file));
    }
  }
  const related = relatedTests(current, [...touched], approved);
  const policy = inspectArchitecture(current, saved.snapshot, reviewedPaths(current, saved, [...touched]));
  const tests = runTests ? await runApprovedTests(workspace.root, approved, signal) : null;
  let currentResult = true;
  try {
    workspace.refresh();
    currentResult = workspace.status.revision === revision && (!tests || testEvidenceCurrent(workspace.root, tests.fingerprints));
  } catch {
    currentResult = false;
  }
  const needsFix = [...new Set(diagnostics.introduced.flatMap(({ category, location }) => category === "error" && location ? [location.file] : []))];
  const report = {
    at: new Date().toISOString(), baselineAt: saved.snapshot.capturedAt, revision, current: currentResult,
    fingerprint: current.snapshot.fingerprint, changes: compactChanges(changes),
    compiler: { ...check, diagnostics: check.diagnostics.slice(0, 40) },
    diagnostics: Object.fromEntries(Object.entries(diagnostics).map(([kind, entries]) => [kind, { total: entries.length, items: entries.slice(0, 40) }])),
    needsFix,
    typecheckCleanChanges: [...touched].filter((file) => current.snapshot.files[file] && !needsFix.includes(file)),
    review: [...affected].slice(0, 40).map(([file, chain]) => ({ file, chain })),
    relatedTests: related.slice(0, 40), tests,
    architecture: {
      state: policy.settings.state, policyChanged: policy.policyChanged, total: policy.violations.length,
      added: { total: policy.added.length, items: policy.added.slice(0, 40) },
      existing: { total: policy.existing.length, items: policy.existing.slice(0, 40) },
      resolved: { total: policy.resolved.length, items: policy.resolved.slice(0, 40) },
      exemptions: policy.exemptionCount, unresolved: policy.unresolvedCount,
    },
    unverified: [
      "Runtime behavior outside executed tests",
      "Dynamic dependencies and paths outside the indexed tsconfig",
      ...(tests ? [] : ["Project tests were not run"]),
      ...(policy.settings.state === "invalid" ? ["Architecture rules failed validation"] : []),
      ...(currentResult ? [] : ["Files changed during verification"]),
    ],
  };
  saveState(workspace.root, "validation.json", report, workspace.scopeKey);
  return report;
}
