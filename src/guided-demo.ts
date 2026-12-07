import { z } from "zod";
import { contractDetail } from "./contract-schema.ts";
import { contractDemo } from "./contract-demo.ts";
import type { Contracts } from "./contracts.ts";
import type { Stored } from "./project-store.ts";
import { contentHash } from "./relations.ts";
import type { Verification } from "./verification.ts";

const scenario = z.enum(["normal", "violation"]);
export const demoAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), scenario, version: z.number().int().nonnegative() }),
  z.strictObject({ action: z.literal("continue"), version: z.number().int().positive(),
    token: z.string().regex(/^[a-f0-9]{64}$/).optional() }),
]);

const sessionId = "inventory-guide";
type Phase = "protect" | "approve" | "apply" | "inspect" | "diagnose" | "test" | "review" | "decide" | "complete";
type Session = { scenario: z.output<typeof scenario>; phase: Phase; contractId: string | null; contractRevision: number | null };
type Snapshot = ReturnType<Verification["dashboard"]>;
type Contract = NonNullable<ReturnType<Contracts["detail"]>["contract"]>;
type CurrentPhase = Phase | "activate" | "revalidate" | "blocked";
type Walkthrough = { phase: CurrentPhase; contract: Contract | null; snapshot: Snapshot | null;
  reason?: "revision" | "evidence" | "contract" };

function nextPhase(session: Session, snapshot: Snapshot | null): CurrentPhase {
  const phase = session.phase === "approve" ? "apply" : session.phase;
  if (!snapshot || snapshot.busy) return phase;
  if (!snapshot.fresh) {
    if (["diagnose", "test", "review", "decide"].includes(phase)) return "revalidate";
    if (phase === "apply" && (snapshot.changeCount ?? 0) > 0) return "inspect";
    return phase;
  }
  if (snapshot.status === "verified") return phase === "decide" ? "decide" : "review";
  if (!snapshot.changeCount) return "apply";
  const protectedEdit = snapshot.changes.some(({ classification }) => classification === "protected");
  if (protectedEdit && session.scenario === "violation") return "diagnose";
  if (snapshot.gaps.some(({ kind, required, canRunApprovedTest }) => required && canRunApprovedTest &&
    ["test-failed", "test-timed-out", "test-result-missing", "test-cases-unconfirmed"].includes(kind))) return "test";
  if (snapshot.gaps.some(({ kind, status }) => kind === "test-not-run" && status !== "resolved")) {
    return phase === "test" || session.scenario === "violation" ? "test" : "diagnose";
  }
  return "blocked";
}

function actionToken(root: string, session: Stored<Session>, { phase, contract, snapshot }: Walkthrough) {
  return contentHash(JSON.stringify([root, session.revision, contract?.id, contract?.version, phase,
    snapshot?.stamp.reportId, snapshot?.stamp.fingerprint]));
}

export class GuidedDemo {
  #busy = false;
  readonly root: string;
  readonly contracts: Contracts;
  readonly verification: Verification;

  constructor(root: string, contracts: Contracts, verification: Verification) {
    this.root = root;
    this.contracts = contracts;
    this.verification = verification;
  }

  #session() {
    return this.contracts.store.list<Session>("guided-demo", { limit: 1 }).items[0];
  }

  #snapshot({ id, revision }: Contract): Snapshot {
    return this.verification.dashboard({ id, revision });
  }

  #current(snapshot: Snapshot) {
    if (!snapshot.fresh || snapshot.busy || !snapshot.stamp.reportId) {
      throw new Error("The walkthrough needs a current verification report. Start a new walkthrough if the demo source or scope changed.");
    }
    return snapshot.stamp.reportId;
  }

  #currentStep(session: Stored<Session>): Walkthrough {
    if (!session.contractId) return { phase: "protect", contract: null, snapshot: null };
    const { contract } = this.contracts.detail(contractDetail.parse({ id: session.contractId }));
    if (!contract) return { phase: "blocked", contract: null, snapshot: null, reason: "contract" };
    if (contract.revision !== session.contractRevision) return { phase: "blocked", contract, snapshot: null, reason: "revision" };
    if (!contract.scopeMatches || contract.status === "cancelled" || contract.status === "revision-requested") {
      return { phase: "blocked", contract, snapshot: null, reason: "contract" };
    }
    if (!contract.approvedAt) return { phase: "approve", contract, snapshot: null };
    if (contract.status === "approved") return { phase: "activate", contract, snapshot: null };
    const snapshot = this.#busy ? null : this.#snapshot(contract);
    if (contract.status === "accepted") {
      const current = snapshot?.fresh && snapshot.status === "verified" &&
        contract.accepted?.reportId === snapshot.stamp.reportId && !contract.accepted.exception;
      return { phase: current ? "complete" : "blocked", contract, snapshot, reason: current ? undefined : "evidence" };
    }
    const phase = nextPhase(session, snapshot);
    return { phase, contract, snapshot, reason: phase === "blocked" ? "evidence" : undefined };
  }

  read() {
    const session = this.#session();
    if (!session) return { phase: "request" as const, version: 0, busy: this.#busy };
    const current = this.#currentStep(session);
    const { phase, contract, snapshot, reason } = current;
    return { phase, version: session.revision, scenario: session.scenario, busy: this.#busy || Boolean(snapshot?.busy), contract, reason,
      token: actionToken(this.root, session, current), snapshot: snapshot && {
      changes: snapshot.changes, gaps: snapshot.gaps, counts: snapshot.counts, status: snapshot.status, fresh: snapshot.fresh,
      evidence: snapshot.evidence.filter(({ kind }) => kind === "test-execution"),
    } };
  }

  async advance(action: z.output<typeof demoAction>, signal: AbortSignal) {
    if (this.#busy) throw new Error("The previous walkthrough action is still running.");
    const session = this.#session();
    if (action.version !== (session?.revision ?? 0)) throw new Error("The walkthrough changed. Refresh and try again.");
    const current = session && action.action === "continue" ? this.#currentStep(session) : null;
    if (session && current && action.action === "continue") {
      if (current.reason === "revision") throw new Error("Use the current contract revision.");
      if (current.snapshot?.busy) throw new Error("Wait for the current contract verification.");
      if (action.token ? action.token !== actionToken(this.root, session, current) : current.phase !== session.phase) {
        throw new Error(current.phase === "revalidate" ? "The walkthrough needs a current verification report." :
          "The walkthrough changed. Refresh and try again.");
      }
    }
    const store = this.contracts.store;
    this.#busy = true;
    try {
      if (action.action === "start") {
        const next: Session = { scenario: action.scenario, phase: "protect", contractId: null, contractRevision: null };
        return session ? store.update("guided-demo", { ...session, ...next }, session.revision) :
          store.insert("guided-demo", next, sessionId);
      }
      if (!session || !current) throw new Error("Start a walkthrough first.");
      const next = await this.#continue(session, current, signal);
      return store.update("guided-demo", { ...session, ...next }, session.revision);
    } finally { this.#busy = false; }
  }

  async #continue(session: Stored<Session>, { phase, contract, snapshot }: Walkthrough, signal: AbortSignal): Promise<Partial<Session>> {
    if (phase === "protect") {
      const { spec } = contractDemo(this.root, "prepare");
      if (!spec) throw new Error("The Inventory template is unavailable.");
      const saved = this.contracts.save({ ...spec, title: "Inventory walkthrough",
        requirements: spec.requirements.filter(({ check }) => check.kind !== "manual") });
      return { phase: "approve", contractId: saved.id, contractRevision: saved.revision };
    }
    if (!contract || phase === "blocked") throw new Error("The walkthrough needs a current approved contract and evidence.");
    const input = { id: contract.id, version: contract.version, revision: contract.revision };
    const check = async (runTests: boolean) => {
      await this.contracts.validate(input, runTests, signal);
      const snapshot = this.#snapshot(contract);
      this.#current(snapshot);
      return snapshot;
    };
    switch (phase) {
      case "approve": {
        const approval = this.contracts.approve(input, this.contracts.preview(contract.spec).fingerprint);
        this.contracts.decision({ ...approval, action: "activate" });
        return { phase: "apply" };
      }
      case "activate":
        this.contracts.decision({ ...input, action: "activate" });
        return { phase: "apply" };
      case "apply": {
        if (contract.status !== "active" || !contract.scopeMatches) throw new Error("Activate this walkthrough contract first.");
        contractDemo(this.root, session.scenario === "violation" ? "protected" : "normal");
        if (!this.#snapshot(contract).changeCount) throw new Error("The analysis did not observe the sample edit.");
        return { phase: "inspect" };
      }
      case "inspect": {
        const snapshot = await check(false);
        if (session.scenario === "violation" && !snapshot.changes.some(({ classification }) => classification === "protected")) {
          throw new Error("The expected protected-path violation was not observed.");
        }
        return { phase: "diagnose" };
      }
      case "revalidate":
        await check(false);
        return { phase: "diagnose" };
      case "diagnose": {
        const previous = snapshot ?? this.#snapshot(contract);
        this.#current(previous);
        if (!previous.gaps.some(({ kind, status }) => kind === "test-not-run" && status !== "resolved")) {
          throw new Error("The expected missing-test evidence is unavailable.");
        }
        if (session.scenario === "violation") {
          contractDemo(this.root, "repair");
          const repaired = await check(false);
          if (repaired.changes.some(({ classification }) => classification === "protected" || classification === "outside")) {
            throw new Error("The sample violation remains after comparison.");
          }
        }
        return { phase: "test" };
      }
      case "test": {
        const snapshot = await check(true);
        if (!snapshot.coverage.some(({ check, status }) => check === "tests" && status === "passed")) {
          throw new Error("The approved test has not passed. Inspect its execution evidence before continuing.");
        }
        return { phase: "review" };
      }
      case "review": {
        const snapshot = this.#snapshot(contract);
        this.#current(snapshot);
        if (snapshot.status !== "verified") throw new Error("Review the remaining verification items before continuing.");
        return { phase: "decide" };
      }
      case "decide": {
        const snapshot = this.#snapshot(contract);
        const reportId = this.#current(snapshot);
        if (contract.accepted?.reportId === reportId && !contract.accepted.exception) return { phase: "complete" };
        this.contracts.decision({ ...input, action: "accept", reportId });
        return { phase: "complete" };
      }
      case "complete": throw new Error("This walkthrough is complete. Start another scenario if needed.");
    }
  }
}
