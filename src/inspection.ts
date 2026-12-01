import { inspectArchitecture } from "./architecture.ts";
import type { Collaboration } from "./collaboration.ts";
import { gitContext } from "./git-context.ts";
import { baseline, reviewedPaths, testEvidenceCurrent, type verify } from "./guardian.ts";
import { endpoints, fileId, findCycles } from "./relations.ts";
import { page, publicSymbol, type Page } from "./queries.ts";
import { readState } from "./state.ts";
import { compactChanges, compareSnapshots, type Workspace } from "./workspace.ts";

export function architectureReport(workspace: Workspace, bounds: Page = {}) {
  const index = workspace.refresh();
  const saved = baseline(workspace.root, workspace.scopeKey);
  const touched = saved ? compareSnapshots(saved.snapshot, index.snapshot).files.flatMap(({ path, from }) => from ? [from, path] : [path]) : [];
  const result = inspectArchitecture(index, saved?.snapshot, reviewedPaths(index, saved ?? undefined, touched));
  return {
    index: { revision: workspace.status.revision, fingerprint: index.snapshot.fingerprint, state: workspace.status.state },
    configuration: { path: result.settings.path, state: result.settings.state, error: result.settings.error, rules: result.settings.rules.length },
    compared: result.compared, policyChanged: result.policyChanged, externalHistory: result.externalHistory,
    diagram: result.diagram,
    violations: page(result.violations, bounds), added: page(result.added, bounds), existing: page(result.existing, bounds),
    resolved: page(result.resolved, bounds), exemptions: result.exemptions, exemptionCount: result.exemptionCount,
    unresolved: result.unresolved, unresolvedCount: result.unresolvedCount,
  };
}

export function changeRisks(workspace: Workspace, bounds: Page = {}, collaboration?: Collaboration) {
  const index = workspace.refresh();
  const saved = baseline(workspace.root, workspace.scopeKey);
  const recent = workspace.changes.at(-1);
  const before = saved?.snapshot ?? recent?.before;
  const changes = before && compareSnapshots(before, index.snapshot);
  const paths = changes?.files.flatMap(({ path, from }) => from ? [from, path] : [path]) ?? [];
  const git = gitContext(index);
  const touched = reviewedPaths(index, saved ?? undefined, paths, git);
  const touchedFiles = new Set(touched);
  const policy = inspectArchitecture(index, before, touched);
  const old = new Map(before?.symbols.map((symbol) => [symbol.id, symbol]));
  const current = new Map(index.graph.symbols.map((symbol) => [symbol.id, symbol]));
  const publicChanges = [...old.values()].flatMap((symbol) => {
    if (!symbol.exported) return [];
    const next = current.get(symbol.id);
    const change = !next || !next.exported ? "removed" :
      symbol.signature && next.signature && symbol.signature !== next.signature ? "signature" : "";
    return change ? [{ change, ...publicSymbol(next ?? symbol) }] : [];
  });
  for (const symbol of current.values()) {
    if (before && symbol.exported && !old.get(symbol.id)?.exported) publicChanges.push({ change: "added", ...publicSymbol(symbol) });
  }
  const fanIn = endpoints(index.graph.local).in;
  const referenced = [...touchedFiles].map((file) => {
    const callers = [...new Set(fanIn.get(fileId(file))?.map((edge) => edge.file) ?? [])];
    return { file, total: callers.length, examples: callers.slice(0, 6) };
  }).filter(({ total }) => total >= 4).sort((a, b) => b.total - a.total);
  const priorCycles = new Set(findCycles((before?.relations ?? []).filter(({ from, to }) => from.startsWith("file:") && to.startsWith("file:"))).map((cycle) => cycle.join("|")));
  const addedCycles = before ? index.graph.cycles.filter((cycle) => !priorCycles.has(cycle.join("|"))) : [];
  const report = readState<Awaited<ReturnType<typeof verify>>>(workspace.root, "validation.json", workspace.scopeKey);
  const currentReport = report?.current && report.fingerprint === index.snapshot.fingerprint &&
    (!report.tests?.fingerprints || testEvidenceCurrent(workspace.root, report.tests.fingerprints));
  const view = { index, git, revision: workspace.status.revision };
  const memory = collaboration?.memory({ limit: 30 }, view).items ?? [];
  const tasks = collaboration?.tasks({ status: "active", limit: 30 }, view).items ?? [];
  const records = [...memory.map((record) => ({ ...record, kind: "memory" })), ...tasks.map((record) => ({ ...record, kind: "task" }))]
    .filter(({ freshness, files }) => freshness?.state === "review" && (!files.length || files.some((file) => touchedFiles.has(file))))
    .map(({ kind, id, title, freshness }) => ({ kind, id, title, files: freshness!.changed }));
  return {
    index: { revision: workspace.status.revision, fingerprint: index.snapshot.fingerprint, state: workspace.status.state },
    basis: saved ? "guardian-baseline" : recent ? "live-batch" : "current-git", files: page(touched, bounds),
    publicChanges: page(publicChanges, bounds),
    removedSymbols: page((changes?.symbols.removed ?? []).map(publicSymbol), bounds),
    changedRelations: changes ? compactChanges(changes, bounds.offset, bounds.limit).relations : null,
    referenced: page(referenced, bounds), newCycles: page(addedCycles.map((cycle) => ({ total: cycle.length, files: cycle.slice(0, 25) })), bounds),
    architecture: { state: policy.settings.state, compared: policy.compared, issues: page(before ? policy.added : policy.violations, bounds) },
    recordsToReview: page(records, bounds),
    validation: report ? { current: !!currentReport, typeErrors: report.compiler.errorCount, testExit: report.tests?.exitCode ?? null,
      testsRun: !!report.tests, at: report.at } : null,
    unverified: [
      ...(!currentReport ? ["The current sources have no matching Guardian verification."] : []),
      ...(!report?.tests ? ["Approved tests have not been executed for this report."] : []),
      ...(!before ? ["Save a baseline to compare symbols and relationships."] : []),
      "Runtime behavior outside executed tests.",
    ],
  };
}
