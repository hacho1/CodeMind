import type { Contracts } from "./contracts.ts";
import type { ContractEvidence, Requirement, RequirementStatus } from "./contract-schema.ts";
import { fileHash, missingCoverage } from "./contract-snapshot.ts";
import { protectionRequirementId, scopeRequirementId } from "./contract-validation.ts";
import { canonical, ignoredPath } from "./project-paths.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash } from "./relations.ts";

export type VerificationInputs = ReturnType<Contracts["verificationInputs"]>;
export type GapStatus = "open" | "verification-required" | "manual-review-required" | "inconclusive" | "failed" |
  "stale" | "resolved" | "accepted-exception" | "not-applicable";
export type GapPriority = "blocking" | "needs-verification" | "manual-review" | "informational" | "accepted-exception";
export type GapAction = "validate" | "run-approved-test" | "inspect-scope" | "inspect-code" | "manual-review" |
  "review-evidence" | "request-test" | "request-review";
export type GapKind = "verification-missing" | "evidence-missing" | "verification-failed" | "analysis-scope" |
  "manual-review" | "evidence-stale" | "test-not-run" | "test-failed" | "test-timed-out" | "test-result-missing" |
  "test-file-changed" | "test-file-deleted" | "test-result-unrelated" | "test-cases-unconfirmed" |
  "runtime-relation" | "api-coverage" | "body-coverage" | "caller-coverage" | "removed-symbol" | "new-dependency" |
  "review-unsupported" | "review-disputed" | "review-test-requested" |
  "reviewer-missing" | "reviewer-timed-out" | "review-unchecked" | "review-stale" | "review-judgment";
export type SnapshotStamp = {
  projectId: string; contractId: string; contractRevision: number; baselineId: string; reportId: string | null;
  fingerprint: string | null; scope: string;
};
export type Gap = {
  id: string; requirementId: string | null; arenaId?: string; findingId?: string; participantId?: string;
  kind: GapKind; status: GapStatus; priority: GapPriority; basis: "observed" | "candidate" | "agent-claim";
  required: boolean; title: string; reason: string; paths: string[]; symbol?: string; line?: number;
  evidenceIds: string[]; next: GapAction; canRunApprovedTest?: boolean;
};
export type CoverageRow = {
  id: string; title: string; description?: string; required: boolean; implicit: boolean; check: Requirement["check"]["kind"] | "boundary";
  status: RequirementStatus; recordedStatus: RequirementStatus | null; paths: string[]; evidenceIds: string[];
  evidence: { changes: string[]; analysis: string[]; tests: string[]; review: string[] }; summary: string;
  next: GapAction | null; acceptedException: boolean;
};
export type GapInput = Omit<Gap, "id" | "required" | "priority" | "basis" | "requirementId"> & {
  key: string; requirementId?: string; required?: boolean; priority?: GapPriority; basis?: Gap["basis"];
};

export const safePath = (path: string) => Boolean(path && path.length <= 380 && !/[\\:\x00-\x1f]/.test(path) &&
  path.split("/").every((part) => part && part !== "." && part !== "..") && !ignoredPath(path) && !containsSecret(path));
const pathsOf = (paths: string[]) => [...new Set(paths.filter(safePath))];
const symbolFile = (id: string) => id.slice("symbol:".length, id.lastIndexOf("#"));

export function makeGap(stamp: SnapshotStamp, { key, required = false, requirementId, priority, basis = "observed", ...gap }: GapInput): Gap {
  const id = contentHash(JSON.stringify([stamp.projectId, stamp.contractId, stamp.contractRevision, key])).slice(0, 32);
  return { id, requirementId: requirementId ?? null, required, basis,
    priority: priority ?? (required ? "blocking" : gap.status === "manual-review-required" ? "manual-review" : "needs-verification"),
    ...gap, paths: pathsOf(gap.paths) };
}

function targetPaths(check: Requirement["check"], input: VerificationInputs): string[] {
  if (check.kind === "tests") return check.files;
  if (check.kind === "file" || check.kind === "diagnostics") return "path" in check ? [check.path] : check.file ? [check.file] : [];
  if (check.kind === "api") return check.symbols.length ? check.symbols.map(symbolFile) :
    input.base.symbols.items.filter(({ exported }) => exported).map(({ file }) => file);
  return [];
}

const includesPaths = (actual: string[], expected: string[]) =>
  actual.length === expected.length && new Set(actual.map(canonical)).size === expected.length &&
    expected.every((path) => actual.some((result) => canonical(path) === canonical(result)));

const evidenceKinds: Record<CoverageRow["check"], ContractEvidence["kind"][]> = {
  boundary: ["file-hash", "git-diff", "api-signature", "symbol-reference"],
  file: ["file-hash"], api: ["api-signature"], diagnostics: ["compiler-diagnostic"], architecture: ["architecture-violation"],
  tests: ["test-execution"], manual: ["user-review"],
};

function testGap(input: VerificationInputs, check: Extract<Requirement["check"], { kind: "tests" }>, items: ContractEvidence[],
  knownCurrent: boolean) {
  const current = input.observation?.manifest;
  const before = input.base.manifest;
  const canRun = Boolean(current && ["active", "revision-requested"].includes(input.row.status) && current !== null && !input.busy &&
    input.observation?.index.snapshot.branch === input.base.git.branch &&
    check.files.every((file) => input.approved.some((approved) => canonical(approved) === canonical(file)) &&
      !missingCoverage(before, file) && !missingCoverage(current, file) &&
      fileHash(before, file) && fileHash(before, file) === fileHash(current, file)));
  const action = canRun ? "run-approved-test" as const : "request-test" as const;
  const result = (kind: GapKind, status: GapStatus, title: string, reason: string, next: GapAction = action,
    paths = check.files) => ({ kind, status, title, reason, next, paths, canRunApprovedTest: canRun });
  if (current && !input.busy) {
    const changed = check.files.filter((file) => !missingCoverage(before, file) && !missingCoverage(current, file) &&
      fileHash(before, file) && fileHash(before, file) !== fileHash(current, file));
    const deleted = changed.filter((file) => !fileHash(current, file));
    if (deleted.length) return result("test-file-deleted", "verification-required", "Approved test file removed",
      "The approved test group has missing files compared with the approval baseline.", "request-test", changed);
    if (changed.length) return result("test-file-changed", "verification-required", "Approved test file changed",
      "Review and approve the changed test files in a new contract revision before running them.", "request-test", changed);
  }
  if (!knownCurrent) return null;
  const records = items.filter(({ kind, origin }) => kind === "test-execution" && origin === "observed");
  const matched = records.filter(({ paths }) => includesPaths(paths, check.files));
  if (records.length && !matched.length) return result("test-result-unrelated", "verification-required", "Test record belongs to a different group",
    "The recorded files do not match this approved test group.");
  const details = matched.length === 1 ? matched[0].details : undefined;
  if (!details) {
    return input.report ? result("test-result-missing", "verification-required", "Test result missing",
      "There is no matching execution record for this approved group.") :
      result("test-not-run", "verification-required", "Approved test not run",
        "There is no recorded test execution for this requirement on the current snapshot.");
  }
  if (details.timedOut === true || details.reasonCode === "budget-expired") return result("test-timed-out", "inconclusive", "Test execution timed out",
    "The approved group did not complete within the execution budget.");
  if (details.unchangedAfterExecution === false) return result("evidence-stale", "stale", "Test inputs changed during execution",
    "The result belongs to the earlier test inputs.");
  if (details.executed === false) {
    if (details.reasonCode === "not-started") return result("test-result-missing", "inconclusive", "Test runner produced no result",
      "The approved process could not be started or its result could not be collected.");
    return result("test-not-run", "verification-required", "Approved test not run",
      typeof details.reason === "string" ? details.reason : "This approved test group was not executed.");
  }
  if (details.executed !== true || !Number.isInteger(details.exitCode) || details.unchangedAfterExecution !== true)
    return result("test-result-missing", "inconclusive", "Test execution result incomplete", "No complete result for unchanged test inputs was recorded.");
  if (details.exitCode !== 0) return result("test-failed", "failed", "Approved test failed", "The approved runner returned a non-zero exit code.");
  const cases = Array.isArray(details.cases) ? details.cases as { file: string; counts?: { passed?: number } }[] : [];
  if (details.runnerCompleted !== true || !includesPaths(cases.map(({ file }) => file), check.files) ||
    cases.some(({ counts }) => !Number.isSafeInteger(counts?.passed) || (counts?.passed ?? 0) < 1)) {
    return result("test-cases-unconfirmed", "inconclusive", "Passing test cases unconfirmed",
      "A zero exit code alone does not establish a passing test case in every approved file.");
  }
  return null;
}

export function requirementCoverage(input: VerificationInputs, stamp: SnapshotStamp) {
  const { report, row, spec, observation, base, fresh, busy } = input;
  const reportMatches = report && report.projectId === stamp.projectId && report.contractId === row.id &&
    report.contractRevision === stamp.contractRevision && report.baselineId === stamp.baselineId;
  const validEvidence = reportMatches ? report.evidence.filter((item) =>
    item.projectId === stamp.projectId && item.contractId === row.id && item.taskId === row.taskId &&
    item.contractRevision === stamp.contractRevision && item.baselineId === stamp.baselineId && item.fingerprint === report.fingerprint) : [];
  const byId = new Map(validEvidence.map((item) => [item.id, item]));
  const gaps: Gap[] = [];
  const boundaryRows = [
    { id: scopeRequirementId, title: "Allowed change scope" },
    { id: protectionRequirementId, title: "Protected boundaries" },
  ].map((item) => ({ ...item, required: true, check: { kind: "boundary" as const }, description: undefined }));
  const rows: CoverageRow[] = [...spec.requirements, ...boundaryRows].map((requirement) => {
    const { id, title, required, description, check } = requirement;
    const recorded = reportMatches ? report.results.find((item) => item.id === id && item.required === required) : undefined;
    const items = (recorded?.evidenceIds ?? []).flatMap((key) => {
      const item = byId.get(key);
      return item?.requirementId === id ? [item] : [];
    });
    const implicit = check.kind === "boundary";
    const target = check.kind === "boundary" ? [] : targetPaths(check, input);
    const paths = pathsOf([...target, ...items.flatMap((item) => item.paths)]).slice(0, 24);
    const evidenceIds = items.map((item) => item.id);
    const proof = id === protectionRequirementId && spec.protected.length === 0 && recorded?.status === "passed" ||
      items.some((item) => item.status === recorded?.status && evidenceKinds[check.kind].includes(item.kind) &&
        item.origin === (check.kind === "manual" ? "user-judgment" : "observed"));
    const needsCurrent = Boolean(busy || !observation || report && !fresh);
    const incompatibleBranch = Boolean(observation && observation.index.snapshot.branch !== base.git.branch);
    const knownCurrent = !needsCurrent && !incompatibleBranch;
    let status: RequirementStatus = recorded?.status ?? "unverified";
    let issue: Pick<Gap, "kind" | "status" | "title" | "reason" | "next" | "canRunApprovedTest"> & { paths?: string[] } | null = null;
    const set = (kind: GapKind, nextStatus: GapStatus, label: string, reason: string, next: GapAction) =>
      ({ kind, status: nextStatus, title: label, reason, next });
    if (check.kind === "tests") issue = testGap(input, check, items, knownCurrent);
    const scopeHoles = observation && target.filter((path) => missingCoverage(base.manifest, path) || missingCoverage(observation.manifest, path) ||
      check.kind !== "tests" && /\.[cm]?[jt]sx?$/i.test(path) && Boolean(observation.index.project.layout.scope.config) &&
      Boolean(fileHash(observation.manifest, path)) && !Object.hasOwn(observation.index.snapshot.files, path));
    if (scopeHoles?.length && !issue) {
      issue = { ...set("analysis-scope", "inconclusive", "Requirement outside verified scope",
        "The approval or current analysis does not cover all target paths.", "inspect-scope"), paths: scopeHoles };
    }
    if (!issue && (needsCurrent || incompatibleBranch || input.previous)) {
      issue = set("evidence-stale", "stale", "Current evidence unavailable",
        busy ? "Contract verification is still running." : row.scope !== input.scope ? "Open the analysis scope approved for this contract." :
          input.previous ? "The previous report belongs to an earlier contract revision." : incompatibleBranch ?
            "The project is on a different branch from approval." : !observation ? "A stable source observation could not be made." :
              "The report does not match the current source or approval baseline.", "validate");
    }
    if (!issue && check.kind === "manual" && status !== "passed" && status !== "failed") {
      issue = set("manual-review", "manual-review-required", "Manual review required",
        "The requirement calls for an explicit local user judgment.", report ? "manual-review" : "validate");
    }
    if (!issue && status === "failed" && proof) {
      issue = set("verification-failed", "failed", "Verification failed", recorded!.summary, "review-evidence");
    }
    if (!issue && !(proof && (status === "passed" || status === "not-applicable"))) {
      issue = set(recorded ? "evidence-missing" : "verification-missing", status === "inconclusive" ? "inconclusive" : "verification-required",
        "Verification evidence missing", recorded && status !== "passed" && status !== "failed" ? recorded.summary :
          "No current, directly linked observation establishes the result.", "validate");
    }
    if (issue) {
      status = issue.status === "manual-review-required" ? "manual-review" : issue.status === "verification-required" ||
        issue.status === "open" ? "unverified" : issue.status as RequirementStatus;
      if (needsCurrent || incompatibleBranch) status = "stale";
      gaps.push(makeGap(stamp, { ...issue, key: "requirement:" + id, requirementId: id, required,
        paths: issue.paths ?? paths, evidenceIds }));
    }
    const categorize = (kinds: ContractEvidence["kind"][]) => items.filter(({ kind }) => kinds.includes(kind)).map((item) => item.id);
    return { id, title, description, required, implicit, check: check.kind, status, recordedStatus: recorded?.status ?? null, paths,
      evidenceIds, evidence: { changes: categorize(["git-diff", "file-hash"]), analysis: categorize(["api-signature", "symbol-reference",
        "architecture-violation", "compiler-diagnostic", "analysis-limitation"]), tests: categorize(["test-execution"]), review: categorize(["user-review"]) },
      summary: issue?.reason ?? recorded?.summary ?? "", next: issue?.next ?? null, acceptedException: false };
  });
  return { rows, gaps, evidence: validEvidence };
}
