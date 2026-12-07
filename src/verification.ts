import { z } from "zod";
import type { Arena } from "./arena.ts";
import { arenaAccess } from "./arena-schema.ts";
import type { Actor } from "./collaboration.ts";
import type { Contracts } from "./contracts.ts";
import type { ContractEvidence } from "./contract-schema.ts";
import { cleanText } from "./project-store.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash } from "./relations.ts";
import { requirementCoverage, safePath, type Gap, type GapPriority, type SnapshotStamp, type VerificationInputs } from "./verification-coverage.ts";
import { changeSignals, reviewSignals, type ReviewInput } from "./verification-signals.ts";
import { verificationOverview } from "./verification-overview.ts";
import type { IndexState } from "./workspace.ts";

const gapId = z.string().regex(/^[a-f0-9]{32}$/);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const verificationSelect = z.strictObject({ id: z.uuid(), revision: z.number().int().positive(), arenaId: z.uuid().optional() });
export const verificationDecision = verificationSelect.extend({
  gapId, fingerprint, reportId: z.uuid().nullable(), action: z.enum(["accept-exception", "hold"]),
  note: z.string().trim().min(1).max(600),
});
export const verificationQuery = z.strictObject({
  id: z.uuid().optional(), revision: z.number().int().positive().optional(),
  section: z.enum(["summary", "gaps", "coverage", "detail"]).default("summary"),
  gapId: gapId.optional(), offset: z.number().int().min(0).max(2000).default(0), limit: z.number().int().min(1).max(8).default(5),
  arena: arenaAccess.optional(),
});

type Select = z.output<typeof verificationSelect>;
type DecisionInput = z.output<typeof verificationDecision>;
type UserDecision = { action: DecisionInput["action"]; note: string; at: string; origin: "user-judgment" };
type TrackedGap = Gap & {
  firstSeenAt: string; lastSeenAt: string; stamp: SnapshotStamp;
  resolution: { reportId: string; evidenceIds: string[]; participantId?: string } | null;
  userDecision: UserDecision | null; technicalStatus: Gap["status"];
};
type State = { stamp: SnapshotStamp; gaps: TrackedGap[] };
type Event = {
  viewKey: string; stamp: SnapshotStamp; kind: "observed" | "resolved" | "accept-exception" | "hold"; gapId: string;
  requirementId: string | null; status: Gap["status"]; evidenceIds: string[]; note?: string;
};
const priorityOrder: GapPriority[] = ["blocking", "needs-verification", "manual-review", "informational", "accepted-exception"];
const emptySignals = () => ({ gaps: [], changes: [], changeCount: null, omitted: 0, architecture: null, architectureIds: [] });
const emptyReview = () => ({ gaps: [], omitted: 0, findings: [] });
const maxStateGaps = 260;

function stampOf(input: VerificationInputs): SnapshotStamp {
  return { projectId: input.row.projectId, contractId: input.row.id, contractRevision: input.row.contractRevision,
    reportId: input.report?.id ?? null, baselineId: input.base.id, fingerprint: input.observation?.fingerprint ?? null, scope: input.scope };
}

const sameStamp = (left: SnapshotStamp, right: SnapshotStamp) => left.projectId === right.projectId && left.contractId === right.contractId &&
  left.contractRevision === right.contractRevision && left.reportId === right.reportId && left.baselineId === right.baselineId &&
  left.fingerprint === right.fingerprint && left.scope === right.scope;
const viewKey = (stamp: SnapshotStamp, arenaId?: string) =>
  contentHash(JSON.stringify([stamp.projectId, stamp.contractId, stamp.contractRevision, arenaId ?? null]));
const compactText = (value: string, limit = 220) => containsSecret(value) ? "[credential omitted]" :
  value.replace(/(?:\b[A-Za-z]:[\\/]|\\\\[^\\\s]+[\\/]|(?:^|\s)\/(?:home|Users|private|tmp|var)\/)[^\r\n"'<>|]+/gm, "[local path omitted]").slice(0, limit);
const sortGaps = <T extends Gap>(gaps: T[]) => gaps.sort((a, b) =>
  priorityOrder.indexOf(a.priority) - priorityOrder.indexOf(b.priority) ||
  Number(b.status === "failed") - Number(a.status === "failed") || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));

function projectedEvidence({ id, requirementId, status, origin, kind, at, summary, paths, line, column, symbol, method, details, limitations,
  ruleId, findingId, fingerprint, baselineId }: ContractEvidence) {
  // Export and MCP share an allowlist. Test output, absolute command paths and source text stay in their original local views.
  const scalar = (key: string) => {
    const value = details?.[key];
    return typeof value === "number" || typeof value === "boolean" ? value : undefined;
  };
  const cases = Array.isArray(details?.cases) ? (details.cases as { file: string; counts: Record<string, number> }[]).slice(0, 12)
    .filter(({ file }) => safePath(file)).map(({ file, counts }) => ({ file,
      counts: Object.fromEntries(Object.entries(counts ?? {}).filter(([key, value]) =>
        /^(tests|passed|failed|skipped|todo|cancelled)$/.test(key) && Number.isSafeInteger(value))) })) : undefined;
  return { id, requirementId, status, origin, kind, at, summary: origin === "user-judgment" ? "Local user judgment recorded." : compactText(summary),
    paths: paths.filter(safePath).slice(0, 24), line, column, symbol: symbol && !containsSecret(symbol) ? symbol : undefined,
    method: compactText(method, 120), ruleId, findingId, fingerprint, baselineId, limitations: limitations?.slice(0, 5).map((item) => compactText(item)),
    ...(kind === "test-execution" ? { files: paths.filter(safePath), runner: "node:test", executed: scalar("executed"), exitCode: scalar("exitCode"),
      timedOut: scalar("timedOut"), unchangedAfterExecution: scalar("unchangedAfterExecution"), runnerCompleted: scalar("runnerCompleted"), cases } : {}),
    ...(kind === "compiler-diagnostic" ? { code: scalar("code"), introduced: scalar("introduced"), existing: scalar("existing"),
      resolved: scalar("resolved") } : {}) };
}

function compose(input: VerificationInputs, review: ReviewInput | null, signals: boolean) {
  const stamp = stampOf(input);
  const coverage = requirementCoverage(input, stamp);
  const checked = signals ? changeSignals(input, stamp, coverage.rows) : emptySignals();
  const arena = review ? reviewSignals(review, stamp, Boolean(input.observation && !input.busy), coverage.rows) : emptyReview();
  const stale = input.busy || !input.observation || Boolean(input.report && !input.fresh) ||
    input.observation.index.snapshot.branch !== input.base.git.branch;
  const reportId = input.report?.id;
  const accepted = input.row.accepted;
  const contractException = !stale && accepted?.exception && accepted.reportId === reportId;
  if (contractException) for (const row of coverage.rows) if (row.status !== "passed" && row.required) row.acceptedException = true;
  const confirmed = coverage.rows.filter(({ required, implicit, status }) => required && !implicit && status === "passed").length;
  const required = coverage.rows.filter(({ required, implicit }) => required && !implicit);
  const status = stale ? "stale" : required.length === 0 ? "no-required-requirements" :
    coverage.rows.every(({ required, status }) => !required || status === "passed" || status === "not-applicable") ? "verified" : "incomplete";
  const gaps = sortGaps([...coverage.gaps, ...checked.gaps, ...arena.gaps]);
  const scannedAt = new Date().toISOString();
  const manifest = input.observation?.manifest;
  const valid = new Set(coverage.evidence.map(({ id }) => id));
  const observedEvidence = new Map(coverage.evidence.map((item) => [item.id, item]));
  for (const gap of gaps) for (const id of gap.evidenceIds) {
    if (valid.has(id)) continue;
    const item = review?.evidence.find((entry) => entry.id === id && entry.projectId === stamp.projectId &&
      entry.contractId === stamp.contractId && entry.contractRevision === stamp.contractRevision && entry.baselineId === stamp.baselineId &&
      entry.fingerprint === stamp.fingerprint && entry.requirementId === gap.requirementId);
    if (item) observedEvidence.set(id, item);
  }
  const evidence = [...observedEvidence.values()].map(projectedEvidence);
  const reportChanges = input.fresh ? input.report?.changes : null;
  const awaitingDecision = status === "verified" && (!accepted || accepted.reportId !== reportId);
  const overview = verificationOverview(coverage.rows, gaps, coverage.evidence, reportChanges ?? [], checked.architectureIds, status, awaitingDecision);
  return {
    stamp, status, scannedAt, fresh: input.fresh, busy: input.busy, version: input.row.revision,
    reportFingerprint: input.report?.fingerprint ?? input.previous?.fingerprint ?? null,
    previousReportId: input.previous?.id ?? null, contract: { title: input.spec.title, request: input.spec.request, goal: input.spec.goal,
      status: input.row.status, scope: input.spec.scope, protected: input.spec.protected, branch: input.base.git.branch,
      commit: input.base.git.commit, decision: input.row.accepted },
    coverage: coverage.rows,
    counts: { required: required.length, verified: confirmed, optional: coverage.rows.filter(({ required, implicit }) => !required && !implicit).length,
      failed: required.filter(({ status }) => status === "failed").length, stale: required.filter(({ status }) => status === "stale").length,
      manual: required.filter(({ status }) => status === "manual-review").length, notApplicable: required.filter(({ status }) => status === "not-applicable").length,
      unverified: required.filter(({ status }) => status === "unverified" || status === "inconclusive").length },
    gaps, evidence, overview,
    changes: checked.changes.map((change) => ({ ...change,
      classification: reportChanges?.find(({ path, from }) => path === change.path && from === change.from)?.grade ?? null })),
    changeCount: checked.changeCount, omitted: checked.omitted + arena.omitted, architecture: checked.architecture,
    analysis: { paths: manifest?.holes.filter(({ path }) => safePath(path)) ?? [], holes: manifest?.holeCount ?? null,
      sensitiveCount: manifest?.sensitive ?? null, limited: manifest?.limited ?? null, currentScope: input.scope, approvedScope: input.row.scope,
      limitations: ["Coverage refers to declared contract requirements.",
        "A test result describes the approved files and recorded test cases. Function coverage and unseen runtime relationships are unknown.",
        ...(input.base.impact ? [] : ["This approval predates dependency capture. Some change-related candidates are unavailable."]),
        ...(input.base.impact?.symbolsLimited || input.base.impact?.modulesLimited ? ["The approval reached its symbol or module evidence limit."] : [])] },
    arena: review ? { id: review.id, revealed: review.revealed, findings: arena.findings,
      checkedParticipants: review.participants.filter(({ role, submittedAt }) => role === "reviewer" && submittedAt).map(({ id }) => id),
      decisions: review.revealed ? review.decisions.map(({ action, note, createdAt }) => ({ action, note, createdAt })) : [] } : null,
  };
}
type Scan = ReturnType<typeof compose>;

export class Verification {
  readonly #contracts: Contracts;
  readonly #arena: Arena;

  constructor(contracts: Contracts, arena: Arena) {
    this.#contracts = contracts;
    this.#arena = arena;
  }

  companionStatus(id: string, revision: number, index: IndexState) {
    const input = this.#contracts.verificationInputs(id, revision, index);
    const stamp = stampOf(input);
    const current = Boolean(input.observation && this.#contracts.verificationStillCurrent(input, index));
    if (!current) return { stamp: { ...stamp, fingerprint: null }, running: input.busy, stale: true,
      failed: 0, boundaryFailed: false, missingTests: 0, manual: 0, verified: false, accepted: false, exception: false };
    // A matching failure remains visible while another verification runs.
    const { rows, gaps } = requirementCoverage({ ...input, busy: false, fresh: input.sourceMatches }, stamp);
    const required = rows.filter((row) => row.required);
    const accepted = input.sourceMatches && input.row.accepted?.reportId === stamp.reportId ? input.row.accepted : null;
    const prior = input.sourceMatches ? this.#contracts.store.verificationState<State>(viewKey(stamp)) : null;
    const gapException = prior && sameStamp(prior.stamp, stamp) && prior.gaps.some((gap) =>
      gap.status === "accepted-exception" && gap.required && sameStamp(gap.stamp, stamp));
    return { stamp, running: input.busy,
      stale: Boolean(input.previous || input.report && !input.sourceMatches || input.observation?.index.snapshot.branch !== input.base.git.branch),
      failed: required.filter((row) => row.status === "failed").length,
      boundaryFailed: required.some((row) => row.implicit && row.status === "failed"),
      missingTests: gaps.filter((gap) => gap.kind === "test-not-run" && gap.required).length,
      manual: required.filter((row) => row.status === "manual-review").length,
      verified: input.fresh && required.some((row) => !row.implicit) && required.every((row) => row.status === "passed" || row.status === "not-applicable"),
      accepted: Boolean(accepted && !accepted.exception), exception: Boolean(accepted?.exception || gapException) };
  }

  #scan(selection: Omit<Select, "revision"> & { revision?: number }, signals: boolean,
    access?: { input: z.output<typeof arenaAccess>; actor: Actor }) {
    const input = this.#contracts.verificationInputs(selection.id, selection.revision);
    const review = selection.arenaId ? this.#arena.verificationReview(selection.arenaId, access) : null;
    if (review && (review.stamp.projectId !== input.row.projectId || review.stamp.contractId !== input.row.id ||
      review.stamp.contractRevision !== input.row.contractRevision)) throw new Error("Arena belongs to another contract or revision.");
    const scan = compose(input, review, signals);
    if (input.observation && !this.#contracts.verificationStillCurrent(input)) {
      return compose({ ...input, observation: null, fresh: false }, null, false);
    }
    return scan;
  }

  #persist(scan: Scan, selection: Select, decision?: DecisionInput) {
    const store = this.#contracts.store;
    const key = viewKey(scan.stamp, selection.arenaId);
    return store.transaction(() => {
      const row = store.get<unknown>("contract", scan.stamp.contractId);
      if (row.revision !== scan.version) throw new Error("Contract changed during inspection. Refresh verification.");
      const prior = store.verificationState<State>(key);
      const previous = new Map(prior?.gaps.map((gap) => [gap.id, gap]) ?? []);
      const at = scan.scannedAt;
      const events: Event[] = [];
      const record = (gap: TrackedGap, kind: Event["kind"], note?: string) => {
        events.push({ viewKey: key, stamp: scan.stamp, gapId: gap.id, requirementId: gap.requirementId, kind,
          status: gap.status, evidenceIds: gap.resolution?.evidenceIds ?? gap.evidenceIds, note });
      };
      const current = new Map<string, TrackedGap>();
      for (const gap of scan.gaps) {
        const old = previous.get(gap.id);
        const sameInput = old && sameStamp(old.stamp, scan.stamp);
        const judge = sameInput ? old.userDecision : null;
        const contractException = scan.coverage.some(({ id, acceptedException }) => id === gap.requirementId && acceptedException) && !gap.arenaId;
        const exception = Boolean(judge?.action === "accept-exception" || contractException);
        const stable = sameInput && old.technicalStatus === gap.status && old.kind === gap.kind && old.basis === gap.basis &&
          old.reason === gap.reason && old.findingId === gap.findingId && old.canRunApprovedTest === gap.canRunApprovedTest &&
          JSON.stringify(old.evidenceIds) === JSON.stringify(gap.evidenceIds) && (old.status === "accepted-exception") === exception;
        const state: TrackedGap = { ...gap, firstSeenAt: old?.firstSeenAt ?? at, lastSeenAt: stable ? old.lastSeenAt : at, stamp: scan.stamp,
          resolution: null, userDecision: judge, technicalStatus: gap.status, status: exception ? "accepted-exception" : gap.status,
          priority: exception ? "accepted-exception" : gap.priority };
        current.set(gap.id, state);
        if (!stable) record(state, "observed");
      }
      for (const old of previous.values()) {
        if (current.has(old.id)) continue;
        const condition = scan.coverage.find(({ id }) => id === old.requirementId);
        const submitted = old.participantId && scan.arena?.id === old.arenaId && sameStamp(old.stamp, scan.stamp) &&
          scan.arena?.checkedParticipants.includes(old.participantId);
        const evidenceIds = !old.arenaId && condition?.status === "passed" && scan.fresh ? condition.evidenceIds : [];
        if (scan.stamp.reportId && (evidenceIds.length || submitted)) {
          const resolved = { ...old, evidenceIds, status: "resolved" as const, technicalStatus: "resolved" as const,
            lastSeenAt: at, stamp: scan.stamp, resolution: { reportId: scan.stamp.reportId, evidenceIds,
              ...(submitted ? { participantId: old.participantId } : {}) },
            userDecision: null };
          current.set(old.id, old.status === "resolved" && sameStamp(old.stamp, scan.stamp) ? old : resolved);
          if (old.status !== "resolved") record(resolved, "resolved");
        } else {
          current.set(old.id, old.status === "resolved" || sameStamp(old.stamp, scan.stamp) ? old :
            { ...old, status: "stale", technicalStatus: "stale", priority: old.required ? "blocking" : "informational" });
        }
      }
      if (decision) {
        const gap = current.get(decision.gapId);
        if (scan.busy || !scan.stamp.fingerprint || !gap || !scan.gaps.some(({ id }) => id === gap.id) ||
          scan.stamp.fingerprint !== decision.fingerprint || scan.stamp.reportId !== decision.reportId || !sameStamp(scan.stamp, gap.stamp)) {
          throw new Error("Refresh this open verification gap before recording a decision.");
        }
        gap.userDecision = { action: decision.action, note: cleanText(decision.note), at, origin: "user-judgment" };
        if (decision.action === "accept-exception") { gap.status = "accepted-exception"; gap.priority = "accepted-exception"; }
        record(gap, decision.action, gap.userDecision.note);
      }
      const present = new Set(scan.gaps.map(({ id }) => id));
      const all = [...current.values()];
      const state = { stamp: scan.stamp, gaps: [...all.filter(({ id }) => present.has(id)),
        ...all.filter(({ id }) => !present.has(id)).reverse()].slice(0, maxStateGaps) };
      // A pending execution can make a current check look stale temporarily. Keep its last
      // observed reason until the new report can resolve it against actual evidence.
      if (!scan.busy) {
        if (!prior) store.insert("verification-state", state, key);
        else if (events.length || JSON.stringify(prior.gaps) !== JSON.stringify(state.gaps)) {
          store.update("verification-state", { ...prior, ...state }, prior.revision);
        }
        for (const event of events) store.insert("verification-event", event);
      }
      return { ...scan, gaps: sortGaps(state.gaps), history: store.verificationEvents<Event>(key), historicalOmitted: all.length - state.gaps.length };
    });
  }

  dashboard(selection: Select) {
    return this.#persist(this.#scan(selection, true), selection);
  }

  decide(input: DecisionInput) {
    const selection = { id: input.id, revision: input.revision, arenaId: input.arenaId };
    return this.#persist(this.#scan(selection, true), selection, input);
  }

  read(input: z.output<typeof verificationQuery>, profile: "essential" | "collaboration" | "full", actor: Actor) {
    if (input.arena && profile === "essential") throw new Error("Arena verification requires an invited collaboration connection.");
    const chosen = input.id ? { id: input.id, revision: input.revision } :
      this.#contracts.list({ activeOnly: true, limit: 1 }).items[0];
    if (!chosen) return { available: false, reason: "No active approved contract." };
    const selected = { id: chosen.id, revision: chosen.revision, arenaId: input.arena?.id };
    const scan = this.#scan(selected, input.section === "gaps" || input.section === "detail", input.arena && { input: input.arena, actor });
    const { stamp, counts, status, fresh, analysis } = scan;
    const response = { available: true, stamp, counts, status, fresh, analysis: { ...analysis, paths: analysis.paths.slice(0, 4) },
      ...(scan.arena ? { arena: { id: scan.arena.id, revealed: scan.arena.revealed } } : {}) };
    const brief = (gap: Gap) => ({ id: gap.id, kind: gap.kind, status: gap.status, priority: gap.priority, basis: gap.basis, required: gap.required,
      requirementId: gap.requirementId, findingId: gap.findingId, title: gap.title, reason: compactText(gap.reason, 150),
      paths: gap.paths.slice(0, 2), line: gap.line, next: gap.next, evidenceIds: gap.evidenceIds.slice(0, 6) });
    if (input.section === "summary") {
      const outstanding = scan.gaps.filter(({ required }) => required);
      return { ...response, outstanding: outstanding.slice(0, 4).map(brief), outstandingCount: outstanding.length };
    }
    if (input.section === "detail") {
      const gap = scan.gaps.find(({ id }) => id === input.gapId);
      if (!gap) throw new Error("Choose an available verification gap for this snapshot.");
      return { ...response, gap: brief(gap), evidence: scan.evidence.filter(({ id }) => gap.evidenceIds.includes(id)).slice(0, 3)
        .map(({ id, kind, origin, status, summary, paths, line, exitCode, timedOut }) =>
          ({ id, kind, origin, status, summary, paths: paths.slice(0, 2), line, exitCode, timedOut })) };
    }
    const items = input.section === "gaps" ? scan.gaps.map(brief) : scan.coverage.map(({ id, title, required, implicit,
      status, recordedStatus, check, next, paths, evidenceIds, acceptedException }) => ({ id, title: compactText(title, 120), required, implicit,
      status, recordedStatus, check, next, paths: paths.slice(0, 2), evidenceIds: evidenceIds.slice(0, 6), acceptedException }));
    let end = Math.min(input.offset + input.limit, items.length);
    while (end > input.offset + 1 && Buffer.byteLength(JSON.stringify(items.slice(input.offset, end))) > 8_000) end--;
    return { ...response, omitted: scan.omitted, page: { total: items.length, offset: input.offset,
      items: items.slice(input.offset, end), nextOffset: end < items.length ? end : null } };
  }
}

export function verificationReport(view: ReturnType<Verification["dashboard"]>, includeNotes: boolean) {
  const { stamp, coverage, counts, status, fresh, analysis, changes, architecture, gaps, evidence, arena, history, contract } = view;
  const safe = (text: string) => compactText(text, 1800);
  const safeDecision = <T extends { note?: string }>(decision: T | null) =>
    decision && ({ ...decision, note: includeNotes && decision.note ? safe(decision.note) : undefined });
  const items = gaps.map((gap) => ({ ...gap, reason: safe(gap.reason), userDecision: safeDecision(gap.userDecision) }));
  const report = { schema: 1, stamp, reportFingerprint: view.reportFingerprint, status, fresh, counts,
    contract: { title: safe(contract.title), request: includeNotes ? safe(contract.request) : undefined, goal: includeNotes ? safe(contract.goal) : undefined,
      state: contract.status, decision: safeDecision(contract.decision), scope: contract.scope, protections: contract.protected },
    coverage: coverage.map(({ description, title, summary, ...row }) => ({ ...row, title: safe(title), summary: safe(summary),
      description: includeNotes && description ? safe(description) : undefined })),
    changes, architecture, evidence, gaps: items, analysis,
    arena: arena && { id: arena.id, revealed: arena.revealed, findings: arena.findings.map((finding) => ({ ...finding, title: includeNotes ? safe(finding.title) : undefined })),
      decisions: arena.decisions.map(safeDecision) },
    history: history.map(({ note, ...event }) => ({ ...event, note: includeNotes && note ? safe(note) : undefined })),
    omitted: { signals: view.omitted, history: view.historicalOmitted },
  };
  const line = (text: string) => text.replace(/[\\`*_{}\[\]<>#!|]/g, "\\$&").replace(/[\r\n]+/g, " ");
  const heading = ["# Unified verification", "", line(report.contract.title), "", "Contract " + stamp.contractId + " · revision " + stamp.contractRevision,
    "Source " + (stamp.fingerprint ?? "unavailable"), "Report " + (stamp.reportId ?? "unavailable"), "Status " + status,
    includeNotes ? line(report.contract.request ?? "") : ""];
  const markdown = [...heading, "", "## Requirements", "", ...report.coverage.map(({ title, id, status, evidenceIds }) =>
    "- " + line(title) + " · " + id + " · " + status + (evidenceIds.length ? " · " + evidenceIds.join(", ") : "")),
    "", "## Changes", "", ...changes.map(({ path, from, kind, classification }) =>
      "- " + line(from ? from + " → " + path : path) + " · " + kind + (classification ? " · " + classification : "")),
    "", "## Verification gaps", "", ...items.map(({ title, status, reason, next, userDecision }) =>
      "- " + line(title) + " · " + status + " · " + line(reason) + " · " + next + (userDecision?.note ? " · " + line(userDecision.note) : "")),
    "", "## Evidence", "", ...evidence.map(({ id, kind, status, summary }) => "- " + id + " · " + kind + " · " + status + " · " + line(summary)),
    "", "## Architecture Guardian", "", ...(architecture?.violations.map(({ id, location, ruleId }) =>
      "- " + id + " · " + line(ruleId + " · " + location.file + ":" + location.line)) ?? []),
    "", "## Published Arena findings", "", ...(report.arena?.findings.map(({ id, title, status, agreement }) =>
      "- " + id + " · " + status + " · " + agreement + (title ? " · " + line(title) : "")) ?? []),
    "", "## Analysis limits", "", ...analysis.limitations.map((item) => "- " + line(item)),
    "", "## User judgment", "", ...(report.contract.decision ? ["- " + (report.contract.decision.exception ? "Accepted with exceptions" : "Accepted") +
      (report.contract.decision.note ? " · " + line(report.contract.decision.note) : "")] : []),
    ...report.history.filter(({ kind }) => kind === "accept-exception" || kind === "hold").map(({ kind, gapId, note }) =>
      "- " + gapId + " · " + kind + (note ? " · " + line(note) : ""))].join("\n") + "\n";
  return { report, markdown };
}
