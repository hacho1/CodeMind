import type { Collaboration } from "./collaboration.ts";
import type { Contracts } from "./contracts.ts";
import { contextInput, relevantContext } from "./context.ts";
import { fileHash, missingCoverage, physicalPath } from "./contract-snapshot.ts";
import { changeExcerpt, gitContext } from "./git-context.ts";
import { canonical, resolveProjectFile } from "./project-paths.ts";
import { inspectImpact } from "./queries.ts";
import { containsSecret } from "./redaction.ts";

type Capture = ReturnType<Contracts["reviewSnapshot"]>;
const safeJson = (value: unknown) => !containsSecret(JSON.stringify(value));

export function freezeReviewPacket(capture: Capture, collaboration: Collaboration, shareSource: boolean) {
  const { stamp, report, spec, observation, base } = capture;
  const { index } = observation;
  const root = index.project.root;
  const observed = report.evidence.filter((item) => item.projectId === stamp.projectId && item.contractId === stamp.contractId &&
    item.contractRevision === stamp.contractRevision && item.baselineId === stamp.baselineId && item.fingerprint === stamp.fingerprint && safeJson(item));
  const paths = [...new Set(report.changes.map(({ path }) => path))];
  const indexedTargets = paths.filter((path) => !!index.snapshot.files[path] && !!resolveProjectFile(root, path)).slice(0, 10);
  const declarations = index.graph.symbols.filter(({ file, exported }) => exported && indexedTargets.includes(file)).slice(0, 6);
  const git = gitContext(index);
  const context = relevantContext(collaboration, contextInput.parse({ files: indexedTargets, symbols: declarations.map(({ id }) => id),
    level: shareSource ? "source" : "evidence", includeMemory: false, includeTests: true, maxBytes: 19_000, maxFiles: 14, maxSymbols: 6, depth: 2, limit: 22,
    expectedFingerprint: index.snapshot.fingerprint }), [], { index, git, revision: 0 });
  const relations = context.items.filter(safeJson).map(({ snippet, snippetStart, ...item }) => ({ ...item,
    ...(shareSource && snippet ? { snippet, snippetStart } : {}) }));
  const diffs = shareSource && git.available ? paths.slice(0, 8).flatMap((file) => {
    const path = physicalPath(root, file);
    const baseCommit = base.git.commit ?? "HEAD";
    const excerpt = changeExcerpt(root, path, baseCommit);
    return excerpt ? [{ file: path, base: baseCommit, excerpt }] : [];
  }) : [];
  const impact = declarations.length ? (() => {
    const target = declarations[0];
    const ranking = inspectImpact(index, { symbol: target.name, file: target.file, line: target.line, limit: 8, depth: 1 }).ranking;
    return ranking?.priority.slice(0, 8).filter(safeJson).map(({ file, evidence }) => ({ file, reasons: evidence.slice(0, 3).map(({ reason }) => reason) })) ?? [];
  })() : [];
  const locations = Object.fromEntries(Object.entries(index.snapshot.files).map(([file, value]) => [canonical(file), value.text.split(/\r?\n/).length]));
  const unchanged = Object.keys(base.manifest.files).filter((file) => fileHash(base.manifest, file) === fileHash(observation.manifest, file) &&
    !missingCoverage(base.manifest, file) && !missingCoverage(observation.manifest, file)).map(canonical);
  const limitations = ["Observations are pinned to the selected contract report. Advice and prose from agents remain claims.",
    "Static graph and tests cover the reported analysis scope and executions only.",
    ...(!shareSource ? ["Source and Git excerpts were excluded by the desktop user."] : ["Bounded Git excerpts use the baseline commit and can include changes that were already in the worktree before approval."]),
    ...(context.nextOffset !== null || context.excluded.limited ? ["Related code was truncated by the Context Optimizer. Use the actual changed paths for a full local review."] : []),
    ...(report.changedTotal > report.changes.length ? ["The contract report lists only the first 200 changes."] : [])];
  return {
    stamp, title: spec.title, request: spec.request, goal: spec.goal, shareSource, scope: spec.scope, protections: spec.protected,
    requirements: report.results, outcome: report.outcome, observed, changes: report.changes, changedTotal: report.changedTotal,
    coverage: report.coverage, indexFingerprint: report.indexFingerprint, relations, impact, diffs, limitations,
    locations, unchanged, knownSymbols: index.graph.symbols.filter(({ file }) => indexedTargets.includes(file)).slice(0, 350).map(({ id }) => id),
  };
}

export type FrozenReviewPacket = ReturnType<typeof freezeReviewPacket>;
export const packetLimits = { summary: 19_000, evidence: 18_000, source: 17_000 } as const;

export function boundedPage<T>(items: T[], offset: number, limit: number, budget = 18_000) {
  const selected: T[] = [];
  let used = 2;
  for (const item of items.slice(offset, offset + limit)) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (selected.length && used + size > budget) break;
    selected.push(item);
    used += size;
  }
  return { items: selected, total: items.length, offset, nextOffset: offset + selected.length < items.length ? offset + selected.length : null };
}

export function packetPage(packet: FrozenReviewPacket, level: keyof typeof packetLimits, offset: number, limit: number) {
  if (level === "source" && !packet.shareSource) throw new Error("Source sharing was not authorized for this review.");
  const { stamp, title, request, goal, scope, protections, requirements, outcome, coverage, shareSource, limitations, changedTotal } = packet;
  const items = level === "summary" ? [
    ...requirements.map((requirement) => ({ kind: "requirement", ...requirement })),
    ...packet.changes.map((change) => ({ kind: "change", change })),
  ] : level === "evidence" ? [
    ...packet.observed.map((evidence) => ({ kind: "evidence", evidence })),
    ...packet.impact.map((impact) => ({ kind: "impact", impact })),
    ...packet.relations.map(({ snippet: _snippet, snippetStart: _line, ...context }) => ({ kind: "context", context })),
  ] : [
    ...packet.diffs.map((diff) => ({ kind: "git-excerpt", diff })),
    ...packet.relations.filter(({ snippet }) => snippet).map((context) => ({ kind: "context", context })),
  ];
  return { stamp, level, shareSource, limits: { changedTotal, offset, availableLevels: shareSource ? ["summary", "evidence", "source"] : ["summary", "evidence"] },
    ...(level === "summary" ? { title, request, goal, scope, protections, outcome,
      coverage: { ...coverage, gaps: coverage.gaps.slice(0, 6) } } : {}), limitations,
    page: boundedPage<(typeof items)[number]>(items, offset, limit, packetLimits[level]) };
}
