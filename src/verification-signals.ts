import { inspectArchitecture } from "./architecture.ts";
import type { Arena } from "./arena.ts";
import { changedContractFiles } from "./contract-snapshot.ts";
import type { CoverageRow, Gap, SnapshotStamp, VerificationInputs } from "./verification-coverage.ts";
import { makeGap, safePath } from "./verification-coverage.ts";
import { containsSecret } from "./redaction.ts";

const edgeKey = ({ file, to, kind }: { file: string; to: string; kind: string }) => JSON.stringify([file, to, kind]);
const signalLimit = 64;

export function changeSignals(input: VerificationInputs, stamp: SnapshotStamp, coverage: CoverageRow[]) {
  const { observation, base, spec, busy } = input;
  const gaps: Gap[] = [];
  if (!observation || busy || observation.index.snapshot.branch !== base.git.branch) {
    return { gaps, changes: [], changeCount: null, omitted: 0, architecture: null, architectureIds: [] };
  }
  const { graph } = observation.index;
  const changes = changedContractFiles(base.manifest, observation.manifest).filter(({ path, from }) => safePath(path) && (!from || safePath(from)));
  const paths = new Set(changes.flatMap(({ path, from }) => from ? [path, from] : [path]));
  const relevant = new Set(paths);
  const previous = base.impact;
  const priorSymbols = previous?.symbols ?? base.symbols.items;
  const currentById = new Map(graph.symbols.map((symbol) => [symbol.id, symbol]));
  const before = new Map(priorSymbols.map((symbol) => [symbol.id, symbol]));
  const changedIds = new Set<string>();
  const protectedIds = new Set(spec.protected.filter(({ kind }) => kind === "symbol").map(({ value }) => value));
  const shapeChecks = spec.requirements.filter(({ id, check }) => check.kind === "api" &&
    coverage.some((item) => item.id === id && item.status === "passed"));
  const shapesChecked = (id: string) => shapeChecks.some(({ check }) => check.kind === "api" && (!check.symbols.length || check.symbols.includes(id)));
  for (const old of priorSymbols) {
    if (!paths.has(old.file) || !safePath(old.file) || containsSecret(old.id)) continue;
    const current = currentById.get(old.id);
    if (current?.hash === old.hash) continue;
    changedIds.add(old.id);
    if (!current || current.signature !== old.signature) {
      if (!old.exported || shapesChecked(old.id)) continue;
      const gap = makeGap(stamp, { key: "api:" + old.id, kind: !current ? "removed-symbol" : "api-coverage", status: "verification-required",
        basis: "candidate", title: current ? "Changed public API needs verification" : "Previously indexed public declaration is absent",
        reason: current ? "Compare the declaration and verify its consumers and runtime compatibility." :
          "Check former consumers. Analysis scope and rename or deletion can affect this observation.",
        paths: [old.file], symbol: old.id, line: current?.line, evidenceIds: [], next: "inspect-code" });
      gaps.push(gap);
    } else if (current.signature && /Function|Method/.test(current.kind) && (old.exported || protectedIds.has(old.id))) {
      gaps.push(makeGap(stamp, { key: "body:" + old.id, kind: "body-coverage", status: "inconclusive", basis: "candidate",
        title: "Changed function with the same signature", reason: "The declaration content changed. No function-level execution coverage was collected.",
        paths: [current.file], line: current.line, symbol: old.id, evidenceIds: [], next: "request-test" }));
    }
  }
  if (previous && !previous.symbolsLimited) {
    for (const symbol of graph.symbols) {
      if (!symbol.exported || !paths.has(symbol.file) || before.has(symbol.id) || !safePath(symbol.file) || containsSecret(symbol.id) ||
        shapesChecked(symbol.id)) continue;
      changedIds.add(symbol.id);
      gaps.push(makeGap(stamp, { key: "api:" + symbol.id, kind: "api-coverage", status: "verification-required", basis: "candidate",
        title: "New public declaration needs verification", reason: "Verify the added API and its behavior in the intended execution paths.",
        paths: [symbol.file], line: symbol.line, symbol: symbol.id, evidenceIds: [], next: "inspect-code" }));
    }
  }
  const callers = new Set<string>();
  const previousEdges = previous && !previous.modulesLimited ? new Set(previous.modules.map(edgeKey)) : null;
  for (const edge of graph.local) {
    if (!safePath(edge.file)) continue;
    if (edge.kind === "calls" && changedIds.has(edge.to)) {
      const key = edge.to + "@" + edge.file;
      if (callers.has(key)) continue;
      callers.add(key);
      relevant.add(edge.file);
      const target = currentById.get(edge.to)?.file ?? before.get(edge.to)?.file;
      gaps.push(makeGap(stamp, { key: "caller:" + key, kind: "caller-coverage", status: "inconclusive", basis: "candidate",
        title: "Caller behavior without execution coverage", reason: "The compiler observes a call to a changed declaration in this file.",
        paths: target ? [edge.file, target] : [edge.file], line: edge.line, symbol: edge.to, evidenceIds: [], next: "inspect-code" }));
    }
    if (!previousEdges || !paths.has(edge.file) || !/^(?:import|dynamic-import|re-export)$/.test(edge.kind) ||
      !edge.to.startsWith("file:") || previousEdges.has(edgeKey(edge))) continue;
    const target = edge.to.slice("file:".length);
    if (!safePath(target)) continue;
    relevant.add(target);
    gaps.push(makeGap(stamp, { key: "module:" + edgeKey(edge), kind: "new-dependency", status: "open", basis: "candidate",
      title: "New resolved dependency", reason: "The compiler observed this new local module relation. Inspect the affected behavior and scope.",
      paths: [edge.file, target], line: edge.line, evidenceIds: [], next: "inspect-code" }));
  }
  const observedRuntime = graph.uncertain.filter(({ file, evidence }) => safePath(file) && !containsSecret(evidence))
    .sort((a, b) => Number(relevant.has(b.file)) - Number(relevant.has(a.file)));
  for (const relation of observedRuntime) {
    gaps.push(makeGap(stamp, { key: ["runtime", relation.file, relation.line, relation.column, relation.kind].join(":"),
      kind: "runtime-relation", status: "inconclusive", priority: relevant.has(relation.file) ? "needs-verification" : "informational",
      title: "Unresolved runtime or module relation", reason: relation.evidence, paths: [relation.file], line: relation.line,
      evidenceIds: [], next: "inspect-code" }));
  }
  const { settings, violations, unresolvedCount } = inspectArchitecture(observation.index);
  const visible = violations.filter(({ location }) => safePath(location.file));
  const evidenceByFinding = new Map(input.fresh ? input.report?.evidence.filter(({ kind, findingId, projectId, fingerprint }) =>
    kind === "architecture-violation" && !!findingId && projectId === stamp.projectId && fingerprint === stamp.fingerprint)
    .map((item) => [item.findingId, item.id]) : []);
  const architecture = {
    state: settings.state, policyHash: settings.hash, unresolvedCount, violationCount: visible.length,
    violations: visible.slice(0, 32).map(({ id, ruleId, location }) => ({
      id, ruleId, location, evidenceId: evidenceByFinding.get(id) ?? null,
    })),
  };
  const ordered = [...gaps.filter(({ priority }) => priority !== "informational"), ...gaps.filter(({ priority }) => priority === "informational")];
  return { gaps: [...new Map(ordered.map((gap) => [gap.id, gap])).values()].slice(0, signalLimit), changes: changes.slice(0, 200),
    changeCount: changes.length, omitted: Math.max(0, ordered.length - signalLimit), architecture,
    architectureIds: visible.map(({ id }) => id) };
}

export type ReviewInput = ReturnType<Arena["verificationReview"]>;
export function reviewSignals(review: ReviewInput, stamp: SnapshotStamp, knownCurrent: boolean, coverage: CoverageRow[]) {
  const { id, revealed, findings, responses } = review;
  const gaps: Gap[] = [];
  const reviewsFresh = knownCurrent && stamp.fingerprint === review.stamp.fingerprint && stamp.baselineId === review.stamp.baselineId &&
    stamp.scope === review.stamp.scope;
  const add = (gap: Omit<Parameters<typeof makeGap>[1], "arenaId" | "key"> & { key: string }) => {
    gaps.push(makeGap(stamp, { ...gap, key: id + ":" + gap.key, arenaId: id }));
  };
  if (!reviewsFresh) {
    add({ key: "snapshot", kind: "review-stale", status: "stale", title: "Review belongs to a different source snapshot",
      reason: "Use a new review of the current source to refresh the assessment.", evidenceIds: [], paths: [], next: "request-review" });
    return { gaps, omitted: 0, findings: [] };
  }
  if (review.phase !== "cancelled") for (const participant of review.participants) {
    if (participant.role !== "reviewer" || !participant.required || participant.submittedAt) continue;
    const timedOut = participant.status === "timed-out" || participant.status === "waiting-expired";
    add({ key: "reviewer:" + participant.id, participantId: participant.id, kind: timedOut ? "reviewer-timed-out" : "reviewer-missing", status: "verification-required",
      title: timedOut ? "Required reviewer timed out" : "Required reviewer report missing",
      reason: "The selected Arena session has a required reviewer without a submitted report.", paths: [], evidenceIds: [], next: "request-review" });
  }
  if (!revealed) return { gaps, omitted: 0, findings: [] };
  const observed = new Map(review.evidence.filter((item) => item.projectId === stamp.projectId && item.contractId === stamp.contractId &&
    item.contractRevision === stamp.contractRevision && item.baselineId === stamp.baselineId && item.fingerprint === stamp.fingerprint)
    .map((item) => [item.id, item]));
  for (const finding of findings) {
    const requirement = coverage.find(({ id }) => id === finding.requirementId);
    if (!requirement) continue;
    requirement.evidence.review.push(finding.id);
    const evidenceIds = finding.evidence.observedIds.filter((id) => observed.get(id)?.requirementId === requirement.id);
    const shared = { findingId: finding.id, requirementId: requirement.id, paths: finding.location ? [finding.location.file] : [],
      symbol: finding.symbol, line: finding.location?.line, evidenceIds, basis: "agent-claim" as const };
    const done = ["contradicted", "resolved"].includes(finding.evidence.status);
    if (!done && !finding.withdrawn && !["confirmed", "supported"].includes(finding.evidence.status)) {
      const mismatch = finding.evidenceIds.some((id) => observed.has(id) && observed.get(id)?.requirementId !== requirement.id);
      add({ ...shared, key: "claim:" + finding.id, kind: "review-unsupported", status: "inconclusive", title: "Reviewer claim lacks direct evidence",
        reason: mismatch ? "A cited observation belongs to another requirement." : finding.evidence.reason, next: "review-evidence" });
    }
    if (!done && !finding.withdrawn && finding.agreement === "disputed") {
      add({ ...shared, key: "dispute:" + finding.id, kind: "review-disputed", status: "manual-review-required",
        title: "Unresolved reviewer disagreement", reason: "Review the responses and evidence for this Finding.", next: "review-evidence" });
    }
    if (!done && !finding.withdrawn && (finding.verificationRequest || responses.some(({ findingId, stance }) => findingId === finding.id && stance === "request-test"))) {
      add({ ...shared, key: "requested:" + finding.id, kind: "review-test-requested", status: "verification-required",
        title: "Additional review test unconfirmed", reason: "No recorded test is linked to the requested verification scope.", next: "request-test" });
    }
    if (!done && !finding.withdrawn && review.phase === "awaiting-user-decision") {
      add({ ...shared, key: "judgment:" + finding.id, kind: "review-judgment", status: "manual-review-required",
        title: "Finding awaiting user decision", reason: "Review the published Finding and its evidence before deciding.", next: "review-evidence" });
    }
  }
  for (const note of review.unchecked) {
    add({ key: "unchecked:" + note.participantId + ":" + note.index, kind: "review-unchecked", basis: "agent-claim", status: "open",
      title: "Reviewer-declared unchecked area", reason: "A published review records a scope it could not check.",
      paths: [], evidenceIds: [], next: "request-review" });
  }
  return { gaps: gaps.slice(0, signalLimit), omitted: Math.max(0, gaps.length - signalLimit), findings: findings.map(({ id, title, requirementId,
    type, severity, evidence, agreement, location, author, withdrawn }) => ({ id, title, requirementId, type, severity, status: evidence.status,
    evidenceIds: evidence.observedIds, agreement, location, origin: author.origin, withdrawn })) };
}
