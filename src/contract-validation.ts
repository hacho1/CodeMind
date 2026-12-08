import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { inspectArchitecture } from "./architecture.ts";
import type { ContractEvidence, ContractResult, ContractSpec, ContractSpecInput, ContractTarget, Requirement, RequirementStatus } from "./contract-schema.ts";
import {
  changedContractFiles, contractSymbols, fileHash, globPath, matchesPath, missingCoverage, outsideAllowedSymbols, packagePaths, physicalPath,
  type ContractObservation, type FileManifest,
} from "./contract-snapshot.ts";
import { changesSince, gitContext } from "./git-context.ts";
import { compareDiagnostics, runApprovedTests, testEvidenceCurrent, testPolicy } from "./guardian.ts";
import { checkProject } from "./project.ts";
import { canonical, ignoredPath } from "./project-paths.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash, type SymbolNode } from "./relations.ts";
import type { Workspace } from "./workspace.ts";

export type ContractBaseline = Omit<ReturnType<typeof baselineEvidence>, "impact"> & {
  impact?: ReturnType<typeof impactBaseline>;
};
type Architecture = ReturnType<typeof architectureFacts>;
type Diagnostic = ReturnType<typeof diagnostics>[number];
type Edit = ReturnType<typeof changedContractFiles>[number];
type TargetEdit = Edit & { grade: "allowed" | "outside" | "protected" | "inconclusive"; reason: string };
export const scopeRequirementId = "00000000-0000-4000-8000-000000000001";
export const protectionRequirementId = "00000000-0000-4000-8000-000000000002";
const evidenceLimit = 12;

function diagnostics(observation: ContractObservation) {
  return checkProject(observation.index.project, Infinity).diagnostics.filter(({ location }) =>
    !location || !containsSecret(location.file) && !ignoredPath(location.file)).map(({ message, ...entry }) =>
    ({ ...entry, message: contentHash(message) }));
}

function architectureFacts(observation: ContractObservation, touched: string[] = []) {
  const { settings, violations, unresolvedCount } = inspectArchitecture(observation.index, undefined, touched);
  return {
    hash: settings.hash, state: settings.state, activeRules: settings.rules.filter(({ enabled }) => enabled).map(({ id }) => id),
    violations: violations.filter(({ location, target }) => !containsSecret(location.file) && !containsSecret(target ?? "")).map((finding) => ({
      id: finding.id, ruleId: finding.ruleId, kind: finding.kind, location: finding.location, target: finding.target,
    })),
    unresolved: unresolvedCount, cycles: observation.index.graph.cycles.map((group) => [...group].sort().join("|")),
  };
}

const stampSymbol = ({ id, file, line, column, hash, signature, exported, kind }: SymbolNode) =>
  ({ id, file, line, column, hash, signature, exported, kind });

function impactBaseline(observation: ContractObservation) {
  const { symbols, local } = observation.index.graph;
  const selected = symbols.filter(({ exported, kind, file }) => (exported || kind === "FunctionDeclaration" || kind === "MethodDeclaration") &&
    !ignoredPath(file) && !containsSecret(file));
  const modules = local.filter(({ kind, file, to }) => /^(?:import|dynamic-import|re-export)$/.test(kind) &&
    !ignoredPath(file) && !containsSecret(file + to));
  return { symbols: selected.slice(0, 8_000).map(stampSymbol), symbolsLimited: selected.length > 8_000,
    modules: modules.slice(0, 24_000).map(({ file, to, kind }) => ({ file, to, kind })), modulesLimited: modules.length > 24_000 };
}

export function baselineEvidence(observation: ContractObservation, spec: ContractSpec) {
  return {
    at: new Date().toISOString(), scope: observation.scope, fingerprint: observation.fingerprint,
    indexFingerprint: observation.index.snapshot.fingerprint, git: gitContext(observation.index),
    manifest: observation.manifest, packages: packagePaths(observation.index, observation.manifest), symbols: contractSymbols(observation.index, spec),
    outside: outsideAllowedSymbols(observation.index, spec), diagnostics: diagnostics(observation), architecture: architectureFacts(observation),
    impact: impactBaseline(observation),
  };
}

const isSource = (path: string) => /\.(?:[cm]?[jt]sx?)$/i.test(path);
const coveredByAnalysis = (observation: ContractObservation, path: string) => !observation.index.project.layout.scope.config ||
  !isSource(path) || Object.hasOwn(observation.index.snapshot.files, path);

export function prepareContract(workspace: Workspace, input: ContractSpecInput, observation: ContractObservation, approved: string[]) {
  const { root } = workspace;
  const symbols = new Set(observation.index.graph.symbols.map(({ id }) => id));
  const packages = packagePaths(observation.index, observation.manifest);
  const checkSymbol = (id: string) => {
    if (!symbols.has(id)) throw new Error("Unknown indexed symbol: " + id);
    physicalPath(root, id.slice("symbol:".length, id.lastIndexOf("#")));
    return id;
  };
  const normalize = <T extends ContractTarget>(target: T): T => {
    if (target.kind === "symbol") return { ...target, value: checkSymbol(target.value) };
    if (target.kind === "package") {
      if (!Object.hasOwn(packages.names, target.value)) throw new Error("Choose a uniquely named indexed package.");
      return target;
    }
    return { ...target, value: target.kind === "glob" ? globPath(root, target.value) : physicalPath(root, target.value) };
  };
  const scope = { ...input.scope, targets: input.scope.targets.map(normalize) };
  const protectedTargets = input.protected.map(normalize);
  const warnings: string[] = [];
  for (const target of protectedTargets) {
    if (target.kind === "file" || target.kind === "directory") {
      const stat = lstatSync(join(root, target.value), { throwIfNoEntry: false });
      if (!stat || (target.kind === "file" ? !stat.isFile() : !stat.isDirectory())) {
        throw new Error("Protected target does not exist with the selected type: " + target.value);
      }
      if (missingCoverage(observation.manifest, target.value) ||
        target.kind === "file" && !coveredByAnalysis(observation, target.value)) warnings.push("Protection has incomplete coverage: " + target.value);
    }
    if (target.kind !== "symbol" && scope.targets.some((allowed) =>
      allowed.kind === "file" && matchesPath(target, allowed.value, packages) ||
      allowed.kind === target.kind && allowed.value === target.value)) {
      warnings.push("Protection takes priority over a matching allowed target: " + target.value);
    }
  }
  const requirements = input.requirements.map(({ id, check, ...fields }): Requirement => {
    if (id === scopeRequirementId || id === protectionRequirementId) throw new Error("Requirement ID is already reserved by the contract.");
    if (check.kind === "file") check = { ...check, path: physicalPath(root, check.path) };
    if (check.kind === "diagnostics" && check.file) check = { ...check, file: physicalPath(root, check.file) };
    if (check.kind === "api") check = { ...check, symbols: [...new Set(check.symbols.map(checkSymbol))] };
    if (check.kind === "tests") {
      const files = testPolicy(root, check.files.map((file) => physicalPath(root, file)));
      if (files.some((file) => !approved.some((allowed) => canonical(allowed) === canonical(file)))) {
        throw new Error("Select test files authorized in the workspace analysis settings.");
      }
      check = { ...check, files };
    }
    return { ...fields, id: id ?? randomUUID(), check };
  });
  const hasArchitecture = requirements.some(({ check }) => check.kind === "architecture" && check.rule !== "no-new-cycles");
  if (hasArchitecture && architectureFacts(observation).state !== "valid") warnings.push("Architecture criteria need an active, valid rule file.");
  return { spec: { ...input, scope, protected: protectedTargets, requirements } satisfies ContractSpec, warnings };
}

function pathGaps(baseline: FileManifest, current: FileManifest, path: string) {
  return missingCoverage(baseline, path) || missingCoverage(current, path);
}

function scopeAssessment(spec: ContractSpec, baseline: ContractBaseline, now: ContractObservation) {
  const changes = changedContractFiles(baseline.manifest, now.manifest);
  const currentOutside = outsideAllowedSymbols(now.index, spec);
  const symbolFiles = new Set([...Object.keys(baseline.outside), ...Object.keys(currentOutside)]);
  const relevantFiles = new Set(Object.keys(now.index.snapshot.files));
  const selectedScope = Boolean(now.index.project.layout.scope.config);
  const currentPackages = packagePaths(now.index, now.manifest);
  const results: TargetEdit[] = changes.map((edit) => {
    const paths = edit.from ? [edit.from, edit.path] : [edit.path];
    if (paths.some((path) => spec.protected.some((target) => target.kind !== "symbol" && matchesPath(target, path, baseline.packages)) &&
      !pathGaps(baseline.manifest, now.manifest, path))) return { ...edit, grade: "protected", reason: "A protected path changed." };
    if (paths.some((path) => pathGaps(baseline.manifest, now.manifest, path))) {
      return { ...edit, grade: "inconclusive", reason: "A change endpoint was outside file coverage." };
    }
    if (spec.scope.mode === "unrestricted" || paths.every((path) => spec.scope.targets.some((target) =>
      matchesPath(target, path, baseline.packages) &&
      (target.kind !== "package" || !fileHash(now.manifest, path) || matchesPath(target, path, currentPackages))))) {
      return { ...edit, grade: "allowed", reason: "Change fits the authorized paths." };
    }
    if (paths.length === 1 && symbolFiles.has(edit.path)) {
      const old = baseline.outside[edit.path], next = currentOutside[edit.path];
      if (!old || !next) return { ...edit, grade: "inconclusive", reason: "An authorized symbol could not be matched on both sides." };
      if (old === next) return { ...edit, grade: "allowed", reason: "Source outside the authorized declarations kept its hash." };
    }
    if (selectedScope && paths.every((path) => isSource(path) && !relevantFiles.has(path))) {
      return { ...edit, grade: "outside", reason: "The file hash changed outside the authorized scope. Compiler coverage is separate." };
    }
    return { ...edit, grade: "outside", reason: "Change falls outside the authorized paths or declarations." };
  });
  return results;
}

const fact = (kind: ContractEvidence["kind"], summary: string, detail: Partial<ContractEvidence> = {}) => ({ kind, summary, ...detail });
type Fact = ReturnType<typeof fact>;
type Verdict = { status: RequirementStatus; summary: string; facts?: Fact[] };
const passed = (summary: string, facts?: Fact[]): Verdict => ({ status: "passed", summary, facts });
const failed = (summary: string, facts?: Fact[]): Verdict => ({ status: "failed", summary, facts });
const unverified = (summary: string, paths: string[] = []): Verdict => ({ status: "unverified", summary,
  facts: [fact("analysis-limitation", summary, { paths, limitations: [summary] })] });

function symbolCheck(id: string, mode: "content" | "signature" | "public-api", baseline: ContractBaseline, now: ContractObservation,
  current: ReturnType<typeof contractSymbols>): Verdict {
  const old = baseline.symbols.items.find((entry) => entry.id === id);
  const next = current.items.find((entry) => entry.id === id);
  if (!old) return unverified("The declaration was not captured at approval.");
  const detail = { paths: [old.file], symbol: id, line: next?.line ?? old.line, column: next?.column ?? old.column };
  const kind = mode === "content" ? "symbol-reference" : "api-signature";
  if (pathGaps(baseline.manifest, now.manifest, old.file) ||
    fileHash(now.manifest, old.file) && !Object.hasOwn(now.index.snapshot.files, old.file)) {
    return unverified("The declaration's file was outside the verified scope.", [old.file]);
  }
  if (!next) return failed("The declaration was removed or renamed.", [fact(kind, "Baseline declaration is absent.", detail)]);
  if (mode === "public-api" && !old.exported) return unverified("The baseline declaration was not a public export.", [old.file]);
  if (mode !== "content" && (!old.signature || !next.signature)) return unverified("A comparable declaration signature is unavailable.", [old.file]);
  const before = mode === "content" ? old.hash : old.signature;
  const after = mode === "content" ? next.hash : next.signature;
  const evidence = fact(kind, "Compared compiler declaration hashes.", { ...detail,
    details: { before, after, beforeExported: old.exported, afterExported: next.exported } });
  return before !== after || mode === "public-api" && !next.exported ?
    failed("The protected declaration changed.", [evidence]) : passed("Declaration evidence matches the baseline.", [evidence]);
}

function protection(spec: ContractSpec, baseline: ContractBaseline, now: ContractObservation, changes: TargetEdit[],
  current: ReturnType<typeof contractSymbols>): Verdict {
  const offenders = changes.filter(({ grade }) => grade === "protected");
  const facts: Fact[] = offenders.slice(0, evidenceLimit).map(({ path, from, kind }) => fact("file-hash", "Protected path changed.", {
    paths: from ? [from, path] : [path], details: { kind, before: fileHash(baseline.manifest, from ?? path), after: fileHash(now.manifest, path) },
  }));
  const checks = spec.protected.flatMap((target) => {
    if (target.kind === "symbol") return [symbolCheck(target.value, target.check, baseline, now, current)];
    if (target.kind === "file") {
      const path = target.value;
      if (pathGaps(baseline.manifest, now.manifest, path) || fileHash(now.manifest, path) && !coveredByAnalysis(now, path)) {
        return [unverified("Protected file is outside verified coverage.", [path])];
      }
      const before = fileHash(baseline.manifest, path), after = fileHash(now.manifest, path);
      if (!before) return [unverified("Protected file had no baseline hash.", [path])];
      const detail = fact("file-hash", "Compared protected file hashes.", { paths: [path], details: { before, after } });
      return [before === after ? passed("Hash is unchanged.", [detail]) : failed("Protected file hash changed.", [detail])];
    }
    const manifests = [baseline.manifest, now.manifest];
    const known = new Set(Object.keys(baseline.manifest.files).filter((path) => matchesPath(target, path, baseline.packages)));
    if (!known.size || manifests.some((manifest) => manifest.limited || manifest.holeCount > manifest.holes.length ||
      manifest.holes.some(({ path }) => matchesPath(target, path, baseline.packages) ||
        target.kind === "glob" || canonical(target.value).startsWith(canonical(path) + "/")))) {
      return [unverified("Coverage is incomplete for a protected path group.")];
    }
    return [passed("Protected group was compared against file hashes.", [fact("file-hash", "Protected group comparison.", {
      details: { baselineFiles: known.size },
    })])];
  });
  facts.push(...checks.flatMap((check) => check.facts ?? []));
  if (offenders.length || checks.some(({ status }) => status === "failed")) return failed("Protected content changed.", facts);
  if (checks.some(({ status }) => status !== "passed")) return { status: "unverified", summary: "Some protected targets lack current evidence.", facts };
  return passed(spec.protected.length ? "Protected targets match observed baseline evidence." : "The contract defines no protected targets.", facts);
}

type TestObservation = Awaited<ReturnType<typeof runApprovedTests>>;
type Run = { files: string[]; result: TestObservation | null; reason?: string;
  reasonCode?: "not-requested" | "budget-expired" | "not-approved" | "test-changed" | "not-started" };

export async function executeContractTests(workspace: Workspace, spec: ContractSpec, baseline: ContractBaseline, now: ContractObservation,
  requested: boolean, approved: string[], signal: AbortSignal) {
  const runs = new Map<string, Run>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(92_000)]);
  for (const { check } of spec.requirements) {
    if (check.kind !== "tests") continue;
    const files = [...check.files].sort();
    const key = JSON.stringify(files);
    if (runs.has(key)) continue;
    const run: Run = { files, result: null };
    runs.set(key, run);
    if (!requested) {
      run.reasonCode = "not-requested";
      run.reason = "The user has not approved execution for this run.";
      continue;
    }
    if (deadline.aborted) {
      run.reasonCode = "budget-expired";
      run.reason = "The execution budget expired before this test group.";
      continue;
    }
    if (files.some((file) => !approved.some((allowed) => canonical(allowed) === canonical(file)))) {
      run.reason = "This test group is outside the dashboard execution policy.";
      run.reasonCode = "not-approved";
      continue;
    }
    const moved = files.some((file) => {
      const before = fileHash(baseline.manifest, file);
      return !before || before !== fileHash(now.manifest, file) || pathGaps(baseline.manifest, now.manifest, file);
    });
    if (moved) {
      run.reasonCode = "test-changed";
      run.reason = "An approved test changed, disappeared, or lost file coverage after approval.";
      continue;
    }
    try {
      for (const file of files) physicalPath(workspace.root, file);
      const hashes = Object.fromEntries(files.map((file) => [file, fileHash(baseline.manifest, file)!]));
      run.result = await runApprovedTests(workspace.root, files, deadline, hashes);
    } catch {
      run.reason = "An approved test could not be opened or started.";
      run.reasonCode = "not-started";
    }
  }
  return runs;
}

function diagnosticFacts(entries: Diagnostic[], comparison: string) {
  return entries.slice(0, evidenceLimit).map(({ code, category, location }) => fact("compiler-diagnostic", "TS" + code + " · " + comparison, {
    paths: location ? [location.file] : [], line: location?.line, column: location?.column, details: { code, category, comparison },
  }));
}

function architectureCheck(check: Extract<Requirement["check"], { kind: "architecture" }>, old: Architecture, next: Architecture): Verdict {
  if (check.rule === "no-new-cycles") {
    const added = next.cycles.filter((cycle) => !old.cycles.includes(cycle));
    if (added.length) return failed(added.length + " new compiler-resolved module cycle(s).", added.slice(0, evidenceLimit)
      .map((cycle) => fact("architecture-violation", "Compiler-resolved static cycle.", { paths: cycle.split("|").slice(0, 24) })));
    return passed("No new compiler-resolved static module cycle.", [fact("architecture-violation", "Compared resolved static cycles.",
      { details: { before: old.cycles.length, after: next.cycles.length }, limitations: ["Dynamic and unresolved module paths are outside this check."] })]);
  }
  if (old.state !== "valid" || next.state !== "valid" || !next.activeRules.length) return unverified("An active Architecture Guardian policy is required.");
  if (old.hash !== next.hash) return { status: "inconclusive", summary: "Architecture policy changed after approval.",
    facts: [fact("analysis-limitation", "Policy hashes differ.", { paths: ["codemind.rules.json"], details: { before: old.hash, after: next.hash } })] };
  if (check.ruleId && !next.activeRules.includes(check.ruleId)) return unverified("The specified architecture rule is not active.");
  const select = (finding: Architecture["violations"][number]) =>
    (!check.ruleId || finding.ruleId === check.ruleId) && (!check.violationId || finding.id === check.violationId);
  const previous = old.violations.filter(select);
  const current = next.violations.filter(select);
  const oldIds = new Set(previous.map(({ id }) => id));
  const newIds = new Set(current.map(({ id }) => id));
  const evidence = (findings: typeof current, state: string) => findings.slice(0, evidenceLimit).map(({ location, target, ruleId, id }) =>
    fact("architecture-violation", state, { paths: [location.file, ...(target && !target.startsWith("package:") ? [target] : [])],
      line: location.line, column: location.column, ruleId, findingId: id, details: { guardianFindingId: id, target } }));
  if (check.rule === "resolved") {
    if (!previous.length) return unverified("The specified violation was not observed at approval.");
    if (current.length) return failed("The targeted rule still has violations.", evidence(current, "Current Architecture Guardian violation."));
    if (next.unresolved) return unverified("Relevant module resolution is incomplete.");
    return passed("The baseline violation was resolved.", evidence(previous, "Resolved Architecture Guardian violation."));
  }
  const added = current.filter(({ id }) => !oldIds.has(id));
  if (added.length) return failed(added.length + " new architecture violation(s).", evidence(added, "New Architecture Guardian violation."));
  if (next.unresolved) return unverified("Relevant module resolution is incomplete.");
  return passed("No new violation under the approved architecture policy.", [
    fact("architecture-violation", "Compared Architecture Guardian findings.", {
      details: { existing: current.length, resolved: previous.filter(({ id }) => !newIds.has(id)).length, policyHash: next.hash },
    }),
  ]);
}

function testVerdict(check: Extract<Requirement["check"], { kind: "tests" }>, runs: Map<string, Run>, root: string): Verdict {
  const run = runs.get(JSON.stringify([...check.files].sort()));
  const tests = run?.result;
  const paths = run?.files ?? check.files;
  if (!tests) return { status: "unverified", summary: run?.reason ?? "No test execution was recorded.", facts: [
    fact("test-execution", "Tests did not run.", {
      paths, details: { executed: false, reason: run?.reason, reasonCode: run?.reasonCode, command: ["node", "--test", ...paths] },
    }),
  ] };
  const unchangedAfterExecution = testEvidenceCurrent(root, tests.fingerprints);
  const observation = fact("test-execution", "Node test runner result.", { paths, details: {
    executed: tests.exitCode !== null || tests.timedOut, command: ["node", "--test", ...paths], exitCode: tests.exitCode,
    timedOut: tests.timedOut, unchangedAfterExecution, testHashes: tests.fingerprints,
    runnerCompleted: tests.runnerCompleted, cases: tests.cases,
  } });
  if (tests.timedOut || tests.exitCode === null) return { status: "inconclusive", summary: "The test run did not finish successfully.", facts: [observation] };
  if (!unchangedAfterExecution) return { status: "stale", summary: "Test source changed during execution.", facts: [observation] };
  if (tests.exitCode === 0 && (!tests.runnerCompleted || tests.cases.length !== paths.length || tests.cases.some(({ counts }) => !counts.passed))) {
    return { status: "unverified", summary: "The runner did not confirm a passing test case in every approved file.", facts: [observation] };
  }
  return tests.passed ? passed("Approved tests passed.", [observation]) : failed("Approved tests returned a non-zero exit code.", [observation]);
}

export type EvidenceStamp = Pick<ContractEvidence, "projectId" | "contractId" | "contractRevision" | "taskId" | "baselineId" | "fingerprint">;
export function evidenceItem(stamp: EvidenceStamp, requirementId: string, status: RequirementStatus, entry: Fact,
  origin: ContractEvidence["origin"] = "observed"): ContractEvidence {
  const { kind, summary, paths = [], ...other } = entry;
  return { kind, summary, paths, ...other, ...stamp, id: randomUUID(), requirementId, status, origin, at: new Date().toISOString(), method: entry.method ?? kind };
}

export function reportOutcome(results: ContractResult[], stale: boolean) {
  if (stale || results.some(({ required, status }) => required && status === "stale")) return "stale" as const;
  if (results.some(({ required, status }) => required && status === "failed")) return "violated" as const;
  return results.every(({ required, status }) => !required || status === "passed") ? "verified" as const : "review-required" as const;
}

export function evaluateContract(spec: ContractSpec, baseline: ContractBaseline, now: ContractObservation,
  stamp: EvidenceStamp, runs: Map<string, Run>) {
  const results: ContractResult[] = [];
  const evidence: ContractEvidence[] = [];
  function record(id: string, title: string, required: boolean, verdict: Verdict) {
    const items = (verdict.facts ?? []).slice(0, evidenceLimit).map((entry) => evidenceItem(stamp, id, verdict.status, entry));
    evidence.push(...items);
    results.push({ id, title, required, status: verdict.status, evidenceIds: items.map((item) => item.id), summary: verdict.summary });
  }
  const changes = scopeAssessment(spec, baseline, now);
  const outside = changes.filter(({ grade }) => grade === "outside");
  const uncertain = changes.filter(({ grade }) => grade === "inconclusive");
  const paths = changes.flatMap(({ path, from }) => from ? [from, path] : [path]);
  const git = gitContext(now.index);
  const branchChanged = baseline.git.branch !== git.branch;
  const gitChanges = changesSince(now.index, baseline.git, git);
  const gitFact = fact("git-diff", "Git compared with the approved worktree state.", { paths: gitChanges.files.slice(0, 20).map(({ path }) => path),
    details: { baseCommit: gitChanges.baseCommit, currentCommit: gitChanges.currentCommit, preexistingCount: gitChanges.preexisting.length,
      observations: gitChanges.files.slice(0, 20).map(({ path, former, status }) => ({ path, former, status })), uncertain: gitChanges.uncertain },
    limitations: ["Worktree hashes govern scope. Staging and historical commit entries can differ from the current worktree."] });
  const worktree = fact("file-hash", "Compared project file bytes against approval.", {
    details: { changed: changes.length, before: baseline.manifest.hash, after: now.manifest.hash }, method: "SHA-256 file manifest",
  });
  const limitation = baseline.manifest.limited || now.manifest.limited || baseline.manifest.holeCount || now.manifest.holeCount ||
    baseline.manifest.sensitive !== now.manifest.sensitive;
  const scope = outside.length ? failed(outside.length + " change(s) outside the authorized scope.", [...outside.slice(0, 9).map(({ path, from, kind }) =>
    fact("file-hash", "Outside authorized scope.", { paths: from ? [from, path] : [path], details: { kind } })), worktree, gitFact]) :
    spec.scope.mode !== "unrestricted" && (uncertain.length || limitation) ?
      { ...unverified("Scope includes unverified change endpoints or coverage gaps.", uncertain.slice(0, 12).map(({ path }) => path)),
        facts: [worktree, gitFact, fact("analysis-limitation", "File coverage has gaps.",
          { paths: now.manifest.holes.slice(0, 12).map(({ path }) => path), details: { holeCount: now.manifest.holeCount, clipped: now.manifest.limited } })] } :
      passed(spec.scope.mode === "unrestricted" ? "The user approved unrestricted change scope." : changes.some(({ grade }) => grade === "protected") ?
        "Protected changes are reported in the boundary check." : "Observed changes fit the approved scope.", [worktree, gitFact]);
  record(scopeRequirementId, "Allowed change scope", true, scope);
  const currentSymbols = contractSymbols(now.index, spec);
  record(protectionRequirementId, "Protected boundaries", true, protection(spec, baseline, now, changes, currentSymbols));
  const currentDiagnostics = spec.requirements.some(({ check }) => check.kind === "diagnostics") ? diagnostics(now) : [];
  const delta = compareDiagnostics(baseline.diagnostics, currentDiagnostics);
  const architecture = spec.requirements.some(({ check }) => check.kind === "architecture") ? architectureFacts(now, paths) : baseline.architecture;
  for (const { id, title, required, check } of spec.requirements) {
    let verdict: Verdict;
    switch (check.kind) {
      case "file": {
        if (pathGaps(baseline.manifest, now.manifest, check.path) ||
          fileHash(now.manifest, check.path) && !coveredByAnalysis(now, check.path)) {
          verdict = unverified("The file is outside verified coverage.", [check.path]);
          break;
        }
        const before = fileHash(baseline.manifest, check.path), after = fileHash(now.manifest, check.path);
        if (check.rule === "unchanged" && !before) { verdict = unverified("No baseline file hash.", [check.path]); break; }
        const success = check.rule === "unchanged" ? before === after : check.rule === "exists" ? !!after : !after;
        const facts = [fact("file-hash", "Checked file presence and hash.", { paths: [check.path], details: { before, after, rule: check.rule } })];
        verdict = success ? passed("File criterion is satisfied.", facts) : failed("File criterion was violated.", facts);
        break;
      }
      case "api": {
        const ids = check.symbols.length ? check.symbols : baseline.symbols.items.filter(({ exported }) => exported).map(({ id }) => id);
        const checked = ids.map((id) => symbolCheck(id, check.rule, baseline, now, currentSymbols));
        const known = new Set(ids);
        const added = check.symbols.length ? [] : currentSymbols.items.filter(({ exported, id }) => exported && !known.has(id));
        const facts = [...checked.flatMap(({ facts }) => facts ?? []).filter(({ summary }) =>
          summary !== "Compared compiler declaration hashes.").slice(0, evidenceLimit),
          ...added.slice(0, 6).map(({ id, file, line }) => fact("api-signature", "New indexed public declaration.", { paths: [file], symbol: id, line }))];
        if (added.length || checked.some(({ status }) => status === "failed")) verdict = failed("The approved declaration surface changed.",
          facts.length ? facts : checked.filter(({ status }) => status === "failed").flatMap(({ facts }) => facts ?? []));
        else if (!ids.length || baseline.symbols.limited || currentSymbols.limited || checked.some(({ status }) => status !== "passed")) {
          verdict = unverified("Some declaration comparisons lack evidence.");
        } else verdict = passed("Indexed declaration signatures match.", [fact("api-signature", "Compared TypeScript declaration signatures.",
          { details: { compared: ids.length }, limitations: ["Static declarations do not prove runtime compatibility."] }),
          ...checked.flatMap(({ facts }) => facts ?? []).slice(0, 6)]);
        break;
      }
      case "diagnostics": {
        const selected = (diagnostic: Diagnostic) => diagnostic.category === "error" &&
          (!check.code || check.code === diagnostic.code) && (!check.file || canonical(diagnostic.location?.file ?? "") === canonical(check.file));
        if (check.file && (!coveredByAnalysis(now, check.file) || pathGaps(baseline.manifest, now.manifest, check.file))) {
          verdict = unverified("The diagnostic target is outside the verified compiler scope.", [check.file]);
          break;
        }
        const introduced = delta.introduced.filter(selected);
        const existing = delta.existing.filter(selected);
        const resolved = delta.resolved.filter(selected);
        const counts = fact("compiler-diagnostic", "Compared CodeMind's bundled TypeScript diagnostics.",
          { details: { introduced: introduced.length, existing: existing.length, resolved: resolved.length },
            limitations: ["This check uses CodeMind's configured compiler analysis. The project's own build was not run."] });
        if (check.rule === "resolved" && !baseline.diagnostics.some(selected)) verdict = unverified("The required diagnostic did not exist at approval.");
        else if (introduced.length || check.rule === "resolved" && existing.length) verdict = failed("TypeScript diagnostics violate the criterion.",
          [...diagnosticFacts(introduced, "Introduced"), ...diagnosticFacts(existing, "Existing"), counts]);
        else verdict = passed(check.rule === "resolved" ? "The selected diagnostic was resolved." : "No new TypeScript errors in the checked scope.",
          [...diagnosticFacts(resolved, "Resolved"), counts]);
        break;
      }
      case "architecture": verdict = architectureCheck(check, baseline.architecture, architecture); break;
      case "tests": verdict = testVerdict(check, runs, now.index.project.root); break;
      case "manual": verdict = { status: "manual-review", summary: "A user judgment is required for this criterion." }; break;
    }
    record(id, title, required, verdict);
  }
  return { results, evidence, changedTotal: changes.length, changes: changes.slice(0, 200), branchChanged,
    git: { available: git.available, branch: git.branch, commit: git.commit, preexistingCount: baseline.git.files.length },
    coverage: { files: Object.keys(now.manifest.files).length, gaps: now.manifest.holes, gapCount: now.manifest.holeCount,
      limitReached: now.manifest.limited, excludedSensitive: now.manifest.sensitive } };
}
