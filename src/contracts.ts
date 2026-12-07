import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { Actor } from "./collaboration.ts";
import { contractSpec, type contractDecision, type contractDetail, type contractReview, type contractStatement, type contractVersion,
  type ContractEvidence, type ContractResult, type ContractSpec } from "./contract-schema.ts";
import { matchesPath, missingCoverage, observeContract, packagePaths, physicalPath, type ContractObservation } from "./contract-snapshot.ts";
import { baselineEvidence, evaluateContract, evidenceItem, executeContractTests, prepareContract, protectionRequirementId, reportOutcome,
  scopeRequirementId, type ContractBaseline, type EvidenceStamp } from "./contract-validation.ts";
import type { ProjectStore, Stored } from "./project-store.ts";
import { containsSecret } from "./redaction.ts";
import { verifiedFileDiff } from "./verification-diff.ts";
import type { IndexState, Workspace } from "./workspace.ts";

type Workflow = "draft" | "approved" | "active" | "pending-verification" | "accepted" | "revision-requested" | "cancelled";
type Head = {
  title: string; assignee: ContractSpec["assignee"]; taskId: string | null; status: Workflow; contractRevision: number;
  definitionId: string; scope: string; baselineId: string | null; reportId: string | null;
  approvedBy: string | null; approvedAt: string | null; accepted: { at: string; reportId: string; exception: boolean; note?: string } | null;
  lease: { id: string; until: number } | null;
};
type Contract = Stored<Head>;
type Version = z.output<typeof contractVersion>;
type Definition = { contractId: string; number: number; spec: ContractSpec; scope: string };
type Basis = ContractBaseline & { contractId: string; contractRevision: number };
type Validation = ReturnType<typeof evaluateContract> & {
  contractId: string; contractRevision: number; baselineId: string; fingerprint: string | null;
  indexFingerprint: string | null; scope: string; stale: boolean; outcome: ReturnType<typeof reportOutcome>;
};
type Report = Stored<Validation>;
export type ArenaContractStamp = { projectId: string; contractId: string; contractRevision: number; reportId: string;
  taskId: string | null; baselineId: string; fingerprint: string; scope: string; branch: string | null; commit: string | null };
const user: Actor = { channel: "dashboard", label: "local-user" };
const active: Workflow[] = ["active", "pending-verification", "revision-requested"];

const page = <T>(items: T[], offset: number, limit: number) => ({
  total: items.length, offset, limit, nextOffset: offset + limit < items.length ? offset + limit : null, items: items.slice(offset, offset + limit),
});

export class Contracts {
  readonly #workspace: Workspace;
  readonly #getStore: () => ProjectStore;
  readonly #approved: string[];

  constructor(workspace: Workspace, getStore: () => ProjectStore, approved: string[] = []) {
    this.#workspace = workspace;
    this.#getStore = getStore;
    this.#approved = approved;
  }
  get store() { return this.#getStore(); }
  get scope() { return this.#workspace.scopeKey ?? "default"; }

  list({ taskId = "", offset = 0, limit = 12, activeOnly = false } = {}) {
    const rows = this.store.contracts<Head>(taskId, activeOnly, offset, limit);
    return { ...rows, items: rows.items.map((row) => {
      const { spec } = this.#definition(row);
      return { id: row.id, title: row.title, status: row.status, revision: row.contractRevision, version: row.revision,
        assignee: row.assignee, taskId: row.taskId, scopeMatches: row.scope === this.scope, updatedAt: row.updatedAt,
        ...(activeOnly ? { goal: spec.goal, scope: spec.scope, protected: spec.protected,
          requirements: spec.requirements.map(({ id, title, required }) => ({ id, title, required })) } : {}) };
    }) };
  }
  #row(id: string) { return this.store.get<Head>("contract", id); }
  #definition(row: Contract) {
    const result = this.store.get<Definition>("contract-revision", row.definitionId);
    if (result.contractId !== row.id || result.number !== row.contractRevision) throw new Error("Contract revision record does not match.");
    return result;
  }
  #basis(row: Contract) {
    if (!row.baselineId) throw new Error("Approve a baseline first.");
    const result = this.store.get<Basis>("contract-baseline", row.baselineId);
    if (result.contractId !== row.id || result.contractRevision !== row.contractRevision) throw new Error("Baseline belongs to another revision.");
    return result;
  }
  #report(row: Contract, id = row.reportId) {
    if (!id) return null;
    const result = this.store.get<Validation>("contract-report", id);
    if (result.contractId !== row.id) throw new Error("Report belongs to another contract.");
    return result;
  }
  #check(input: Version) {
    const row = this.#row(input.id);
    if (row.revision !== input.version || row.contractRevision !== input.revision) throw new Error("The contract changed. Reload the current revision.");
    if (row.lease && row.lease.until > Date.now()) throw new Error("Contract verification is in progress.");
    return row;
  }
  #checkScope(row: Contract) {
    if (row.scope !== this.scope) throw new Error("Open the approved analysis scope or create a new revision.");
  }
  #event(row: Contract, kind: string, detail: object = {}, actor = user) {
    return this.store.insert("contract-event", { contractId: row.id, contractRevision: row.contractRevision, kind, actor, ...detail });
  }
  #stamp(row: Contract, baselineId: string, fingerprint: string | null): EvidenceStamp {
    return { projectId: row.projectId, contractId: row.id, contractRevision: row.contractRevision, taskId: row.taskId, baselineId, fingerprint };
  }
  #fresh(row: Contract, report: Report) {
    if (report.stale || report.contractRevision !== row.contractRevision || report.baselineId !== row.baselineId || report.scope !== this.scope) return false;
    try { return observeContract(this.#workspace).fingerprint === report.fingerprint; } catch { return false; }
  }
  #reportSummary(report: Report, fresh: boolean) {
    const { evidence, ...value } = report;
    return { ...value, evidenceCount: evidence.length, fresh, recordedOutcome: report.outcome, outcome: fresh ? report.outcome : "stale" };
  }

  reviewSnapshot(id: string, revision: number, reportId?: string) {
    const row = this.#row(id);
    this.#checkScope(row);
    if (row.contractRevision !== revision || ["draft", "cancelled"].includes(row.status)) throw new Error("Use the current approved contract revision.");
    const report = this.#report(row, reportId);
    if (!report || report.stale || !report.fingerprint || report.baselineId !== row.baselineId ||
      report.contractRevision !== revision || report.scope !== row.scope) throw new Error("Select a current contract verification report.");
    const observation = observeContract(this.#workspace);
    if (observation.fingerprint !== report.fingerprint) throw new Error("Revalidate the contract against the current sources before reviewing.");
    const { spec } = this.#definition(row);
    const base = this.#basis(row);
    const stamp: ArenaContractStamp = { projectId: row.projectId, contractId: id, contractRevision: revision, reportId: report.id,
      taskId: row.taskId, baselineId: base.id, fingerprint: report.fingerprint, scope: row.scope, branch: report.git.branch, commit: base.git.commit };
    return { stamp, observation, spec, base, report };
  }

  reviewCurrent(stamp: ArenaContractStamp) {
    try {
      if (stamp.projectId !== this.store.projectId || stamp.scope !== this.scope) return false;
      const row = this.#row(stamp.contractId);
      const report = this.#report(row, stamp.reportId);
      return !!report && row.contractRevision === stamp.contractRevision && row.baselineId === stamp.baselineId &&
        row.status !== "cancelled" && report.fingerprint === stamp.fingerprint && this.#fresh(row, report);
    } catch { return false; }
  }

  verificationInputs(id: string, revision?: number, index?: IndexState) {
    const row = this.#row(id);
    if (revision !== undefined && revision !== row.contractRevision) throw new Error("Use the current contract revision.");
    if (!row.approvedAt || !row.baselineId || row.status === "cancelled") throw new Error("Select an approved contract.");
    const { spec } = this.#definition(row);
    const base = this.#basis(row);
    const report = this.#report(row);
    const previous = report ? null : this.store.forContract<Validation>("contract-report", id, { offset: 0, limit: 1 }).items[0];
    let observation: ContractObservation | null = null;
    if (row.scope === this.scope) {
      try {
        const captured = observeContract(this.#workspace, index);
        if (this.#workspace.status.state === "ready") observation = captured;
      } catch { /* An unavailable index cannot validate a current result. */ }
    }
    const busy = Boolean(row.lease && row.lease.until > Date.now());
    const sourceMatches = Boolean(observation && report && !report.stale && !report.branchChanged &&
      report.contractRevision === row.contractRevision && report.baselineId === base.id && report.scope === this.scope &&
      report.indexFingerprint === observation.index.snapshot.fingerprint && report.fingerprint === observation.fingerprint &&
      observation.index.snapshot.branch === base.git.branch);
    return { row, spec, base, report, previous, observation, fresh: sourceMatches && !busy, sourceMatches,
      busy, scope: this.scope, approved: this.#approved };
  }

  verificationStillCurrent(input: ReturnType<Contracts["verificationInputs"]>, index?: IndexState) {
    if (this.#row(input.row.id).revision !== input.row.revision || !input.observation) return false;
    try {
      return observeContract(this.#workspace, index).fingerprint === input.observation.fingerprint && this.#workspace.status.state === "ready";
    } catch { return false; }
  }

  verificationDiff(id: string, revision: number, reportId: string, path: string) {
    const input = this.verificationInputs(id, revision);
    const result = verifiedFileDiff(this.#workspace, input, reportId, path);
    return result.status === "available" && !this.verificationStillCurrent(input) ? { status: "stale" as const } : result;
  }

  detail(input: z.output<typeof contractDetail>) {
    const row = this.#row(input.id);
    if (input.revision && input.revision !== row.contractRevision) throw new Error("Use the current contract revision.");
    const { spec } = this.#definition(row);
    const base = row.baselineId ? this.#basis(row) : null;
    const report = this.#report(row, input.reportId ?? row.reportId);
    const fresh = Boolean(report && (input.section === "evidence" || input.section === "validation") && this.#fresh(row, report));
    const contract = { id: row.id, projectId: row.projectId, version: row.revision, revision: row.contractRevision, status: row.status, spec,
      createdAt: row.createdAt, updatedAt: row.updatedAt, approvedAt: row.approvedAt, approvedBy: row.approvedBy, accepted: row.accepted,
      scope: row.scope, scopeMatches: row.scope === this.scope, reportId: row.reportId,
      baseline: base && { id: base.id, capturedAt: base.at, fingerprint: base.fingerprint, indexFingerprint: base.indexFingerprint,
        branch: base.git.branch, commit: base.git.commit, preexistingCount: base.git.files.length, files: Object.keys(base.manifest.files).length,
        gapCount: base.manifest.holeCount, sensitiveCount: base.manifest.sensitive, limited: base.manifest.limited } };
    switch (input.section) {
      case "summary": return { contract };
      case "requirements": return { id: row.id, revision: row.contractRevision, requirements: page(spec.requirements, input.offset, input.limit) };
      case "evidence": return { id: row.id, revision: row.contractRevision, reportId: report?.id ?? null, fresh,
        evidence: page(report?.evidence ?? [], input.offset, input.limit) };
      case "validation": return { contract, validation: report && this.#reportSummary(report, fresh) };
      case "history": {
        const reports = this.store.forContract<Validation>("contract-report", row.id, input);
        return { id: row.id, revision: row.contractRevision, revisions: this.store.forContract<Definition>("contract-revision", row.id, input),
          reports: { ...reports, items: reports.items.map(({ id, contractRevision, createdAt, fingerprint, outcome }) =>
            ({ id, contractRevision, createdAt, fingerprint, outcome })) },
          events: this.store.forContract<{ kind: string; actor: Actor }>("contract-event", row.id, input) };
      }
    }
  }

  preview(raw: unknown) {
    const observation = observeContract(this.#workspace);
    const found = prepareContract(this.#workspace, contractSpec.parse(raw), observation, this.#approved);
    if (found.spec.taskId) this.store.get("task", found.spec.taskId);
    return { ...found, fingerprint: observation.fingerprint, analysisScope: this.#workspace.scope,
      configuredTests: this.#approved, indexedPackages: Object.keys(packagePaths(observation.index, observation.manifest).names) };
  }
  save(raw: unknown, input?: Version) {
    const { spec } = this.preview(raw);
    return this.store.transaction(() => {
      const initial: Head = { title: spec.title, assignee: spec.assignee, taskId: spec.taskId, status: "draft",
        contractRevision: 1, definitionId: "", scope: this.scope, baselineId: null, reportId: null,
        approvedBy: null, approvedAt: null, accepted: null, lease: null };
      const row = input ? this.#check(input) : this.store.insert("contract", initial);
      const revision = input ? row.contractRevision + 1 : 1;
      const definition = this.store.insert<Definition>("contract-revision", { contractId: row.id, number: revision, spec, scope: this.scope });
      const saved = this.store.update("contract", { ...row, ...initial, contractRevision: revision, definitionId: definition.id }, row.revision);
      this.#event(saved, input ? "revised" : "draft-saved", input ? { previousRevision: row.contractRevision, previousDefinitionId: row.definitionId } : {});
      return { id: saved.id, version: saved.revision, revision };
    });
  }
  approve(input: Version, expectedFingerprint: string) {
    const row = this.#check(input);
    this.#checkScope(row);
    if (row.status !== "draft") throw new Error("Only a draft can be approved.");
    const before = observeContract(this.#workspace);
    if (before.fingerprint !== expectedFingerprint) throw new Error("Project inputs changed. Preview approval again.");
    const { spec } = this.#definition(row);
    prepareContract(this.#workspace, spec, before, this.#approved);
    const basis = baselineEvidence(before, spec);
    if (observeContract(this.#workspace).fingerprint !== basis.fingerprint) throw new Error("Project inputs changed while capturing the baseline.");
    return this.store.transaction(() => {
      this.#check(input);
      const saved = this.store.insert<Basis>("contract-baseline", { ...basis, contractId: row.id, contractRevision: row.contractRevision });
      const next = this.store.update("contract", { ...row, status: "approved" as const, baselineId: saved.id, approvedBy: user.label,
        approvedAt: new Date().toISOString() }, input.version);
      this.#event(next, "approved", { baselineId: saved.id, fingerprint: basis.fingerprint });
      return { id: next.id, version: next.revision, revision: next.contractRevision };
    });
  }

  decision(input: z.output<typeof contractDecision>) {
    const row = this.#check(input);
    let status: Workflow;
    let accepted = row.accepted;
    if (row.status === "accepted" || row.status === "cancelled") throw new Error("Create a new revision for further decisions.");
    switch (input.action) {
      case "activate":
        this.#checkScope(row);
        if (row.status !== "approved") throw new Error("Approve the draft before activation.");
        if (observeContract(this.#workspace).fingerprint !== this.#basis(row).fingerprint) {
          throw new Error("Project inputs changed after approval. Prepare a fresh revision.");
        }
        status = "active";
        break;
      case "request-revision":
        if (!active.includes(row.status)) throw new Error("Activate the contract before requesting work changes.");
        status = "revision-requested";
        break;
      case "cancel": status = "cancelled"; break;
      default: {
        const report = this.#report(row);
        if (!report || report.id !== input.reportId || !this.#fresh(row, report)) throw new Error("Review a current report before accepting.");
        const exception = input.action === "accept-exception";
        if (!exception && report.outcome !== "verified") throw new Error("Only verified results qualify for normal acceptance.");
        if (exception && (!input.note || report.outcome === "verified")) throw new Error("Record a reason for the verification exception.");
        accepted = { reportId: report.id, at: new Date().toISOString(), exception, note: input.note };
        status = "accepted";
      }
    }
    return this.store.transaction(() => {
      this.#check(input);
      const saved = this.store.update("contract", { ...row, status, accepted, lease: null }, input.version);
      this.#event(saved, input.action, { note: input.note, reportId: accepted?.reportId ?? null, exception: accepted?.exception ?? false });
      return { id: saved.id, status, version: saved.revision, revision: saved.contractRevision };
    });
  }

  async validate(input: Version, runTests: boolean, signal: AbortSignal) {
    const row = this.#check(input);
    if (!active.includes(row.status)) throw new Error("Activate the approved contract before validating.");
    this.#checkScope(row);
    const base = this.#basis(row);
    const { spec } = this.#definition(row);
    const pending = this.store.transaction(() => {
      this.#check(input);
      return this.store.update("contract", { ...row, status: "pending-verification" as const,
        lease: { id: randomUUID(), until: Date.now() + 180_000 } }, input.version);
    });
    try {
      let initial: ContractObservation | undefined;
      try { initial = observeContract(this.#workspace); } catch { /* An unavailable index produces stale results. */ }
      signal.throwIfAborted();
      const stamp = this.#stamp(row, base.id, initial?.fingerprint ?? null);
      let stale = !initial || initial.index.snapshot.branch !== base.git.branch;
      let result: ReturnType<typeof evaluateContract>;
      if (initial) {
        const runs = await executeContractTests(this.#workspace, spec, base, initial, runTests && !stale, this.#approved, signal);
        signal.throwIfAborted();
        result = evaluateContract(spec, base, initial, stamp, runs);
        try { stale ||= result.branchChanged || observeContract(this.#workspace).fingerprint !== initial.fingerprint; }
        catch { stale = true; }
      } else {
        const evidence: ContractEvidence[] = [];
        const rows = [{ id: scopeRequirementId, title: "Allowed change scope", required: true },
          { id: protectionRequirementId, title: "Protected boundaries", required: true }, ...spec.requirements];
        const results: ContractResult[] = rows.map(({ id, title, required }) => {
          const summary = "Current project inputs could not be verified.";
          const item = evidenceItem(stamp, id, "stale", { kind: "analysis-limitation", summary });
          evidence.push(item);
          return { id, title, required, status: "stale", summary, evidenceIds: [item.id] };
        });
        result = { results, evidence, changes: [], changedTotal: 0, branchChanged: false,
          git: { available: false, branch: null, commit: null, preexistingCount: base.git.files.length },
          coverage: { files: 0, gaps: [], gapCount: 0, limitReached: false, excludedSensitive: 0 } };
      }
      const payload: Validation = { ...result, contractId: row.id, contractRevision: row.contractRevision, baselineId: base.id,
        fingerprint: stamp.fingerprint, indexFingerprint: initial?.index.snapshot.fingerprint ?? null,
        scope: row.scope, stale, outcome: reportOutcome(result.results, stale) };
      return this.store.transaction(() => {
        const current = this.#row(input.id);
        if (current.revision !== pending.revision || current.lease?.id !== pending.lease?.id) {
          throw new Error("The contract changed during verification.");
        }
        const report = this.store.insert<Validation>("contract-report", payload);
        this.store.update("contract", { ...current, status: "active" as const, lease: null, reportId: report.id }, current.revision);
        this.#event(current, "validated", { reportId: report.id, outcome: report.outcome, fingerprint: report.fingerprint });
        return this.#reportSummary(report, !stale);
      });
    } catch (error) {
      this.store.transaction(() => {
        const current = this.#row(input.id);
        if (current.lease?.id === pending.lease?.id) {
          this.store.update("contract", { ...current, status: "active" as const, lease: null }, current.revision);
        }
      });
      throw error;
    }
  }

  review(input: z.output<typeof contractReview>) {
    const row = this.#check(input);
    const report = this.#report(row);
    if (!active.includes(row.status) || !report || report.id !== input.reportId || !this.#fresh(row, report)) {
      throw new Error("Manual review requires the current report.");
    }
    const { spec } = this.#definition(row);
    if (!spec.requirements.some(({ id, check }) => id === input.requirementId && check.kind === "manual")) {
      throw new Error("Only declared manual conditions accept a user assessment.");
    }
    const item = evidenceItem(this.#stamp(row, report.baselineId, report.fingerprint), input.requirementId, input.assessment,
      { kind: "user-review", summary: input.note, method: "Explicit local user judgment" }, "user-judgment");
    const results = report.results.map((result) => result.id === input.requirementId ?
      { ...result, status: input.assessment, summary: "Recorded local user judgment.", evidenceIds: [item.id] } : result);
    const evidence = [...report.evidence.filter(({ requirementId }) => requirementId !== input.requirementId), item];
    return this.store.transaction(() => {
      this.#check(input);
      const saved = this.store.insert<Validation>("contract-report", { ...report, results, evidence, outcome: reportOutcome(results, false) });
      this.store.update("contract", { ...row, reportId: saved.id }, input.version);
      this.#event(row, "manual-review", { requirementId: input.requirementId, assessment: input.assessment, evidenceId: item.id, reportId: saved.id });
      return this.#reportSummary(saved, true);
    });
  }

  statement(input: z.output<typeof contractStatement>, actor: Actor) {
    return this.store.transaction(() => {
      const row = this.#row(input.id);
      this.#checkScope(row);
      if (row.contractRevision !== input.revision || !row.baselineId ||
        !["approved", ...active].includes(row.status)) throw new Error("Use the current approved contract revision.");
      const { spec } = this.#definition(row);
      if (input.requirementId && !spec.requirements.some(({ id }) => id === input.requirementId) &&
        ![scopeRequirementId, protectionRequirementId].includes(input.requirementId)) throw new Error("Unknown requirement in this revision.");
      const label = containsSecret(actor.label) ? "MCP client" : actor.label.slice(0, 120);
      const evidence = evidenceItem(this.#stamp(row, row.baselineId, null), input.requirementId ?? scopeRequirementId, "unverified",
        { kind: "agent-claim", summary: input.note, method: "Unverified MCP client report", details: { statementKind: input.kind } }, "agent-claim");
      const saved = this.#event(row, input.kind, { evidence }, { ...actor, label });
      return { id: saved.id, evidenceId: evidence.id, status: evidence.status };
    });
  }

  checkScope(id: string, revision: number, paths: string[]) {
    const row = this.#row(id);
    if (row.contractRevision !== revision) throw new Error("Use the current approved revision.");
    this.#checkScope(row);
    const base = this.#basis(row);
    const { spec } = this.#definition(row);
    return { id, revision, paths: paths.map((input) => {
      const path = physicalPath(this.#workspace.root, input);
      const protectedTarget = spec.protected.some((target) => target.kind === "symbol" ?
        base.symbols.items.some(({ id, file }) => id === target.value && file === path) : matchesPath(target, path, base.packages));
      if (protectedTarget) return { path, status: "protected" };
      if (missingCoverage(base.manifest, path)) return { path, status: "inconclusive" };
      if (spec.scope.mode === "unrestricted" || spec.scope.targets.some((target) => matchesPath(target, path, base.packages))) {
        return { path, status: "allowed" };
      }
      return { path, status: Object.hasOwn(base.outside, path) || spec.scope.targets.some((target) =>
        target.kind === "symbol" && target.value.startsWith("symbol:" + path + "#")) ? "inconclusive" : "outside" };
    }) };
  }
}
