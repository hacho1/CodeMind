import { z } from "zod";
import { contractDetail } from "./contract-schema.ts";
import { contractDemo } from "./contract-demo.ts";
import type { Contracts } from "./contracts.ts";
import type { Stored } from "./project-store.ts";
import type { Verification } from "./verification.ts";

const scenario = z.enum(["normal", "violation"]);
export const demoAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), scenario, version: z.number().int().nonnegative() }),
  z.strictObject({ action: z.literal("continue"), version: z.number().int().positive() }),
]);

const sessionId = "inventory-guide";
type Phase = "protect" | "approve" | "apply" | "inspect" | "diagnose" | "test" | "review" | "decide" | "complete";
type Session = { scenario: z.output<typeof scenario>; phase: Phase; contractId: string | null; contractRevision: number | null };
type Snapshot = ReturnType<Verification["dashboard"]>;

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

  #contract(session: Session) {
    const selected = this.contracts.detail(contractDetail.parse({ id: session.contractId, revision: session.contractRevision })).contract;
    if (!selected) throw new Error("The walkthrough contract is unavailable.");
    return selected;
  }

  #snapshot(session: Session): Snapshot {
    const { id, revision } = this.#contract(session);
    return this.verification.dashboard({ id, revision });
  }

  #current(snapshot: Snapshot) {
    if (!snapshot.fresh || snapshot.busy || !snapshot.stamp.reportId) {
      throw new Error("The walkthrough needs a current verification report. Start a new walkthrough if the demo source or scope changed.");
    }
    return snapshot.stamp.reportId;
  }

  read() {
    const session = this.#session();
    if (!session) return { phase: "request" as const, version: 0, busy: this.#busy };
    const { phase, revision: version, scenario, contractId } = session;
    if (contractId && this.contracts.detail(contractDetail.parse({ id: contractId })).contract?.revision !== session.contractRevision) {
      return { phase: "blocked" as const, version, scenario, busy: this.#busy };
    }
    const contract = contractId ? this.#contract(session) : null;
    const snapshot = contract?.approvedAt && phase !== "apply" && !this.#busy ? this.#snapshot(session) : null;
    return { phase, version, scenario, busy: this.#busy, contract, snapshot: snapshot && {
      changes: snapshot.changes, gaps: snapshot.gaps, counts: snapshot.counts, status: snapshot.status, fresh: snapshot.fresh,
      evidence: snapshot.evidence.filter(({ kind }) => kind === "test-execution"),
    } };
  }

  async advance(action: z.output<typeof demoAction>, signal: AbortSignal) {
    if (this.#busy) throw new Error("The previous walkthrough action is still running.");
    const session = this.#session();
    if (action.version !== (session?.revision ?? 0)) throw new Error("The walkthrough changed. Refresh and try again.");
    const store = this.contracts.store;
    this.#busy = true;
    try {
      if (action.action === "start") {
        const next: Session = { scenario: action.scenario, phase: "protect", contractId: null, contractRevision: null };
        return session ? store.update("guided-demo", { ...session, ...next }, session.revision) :
          store.insert("guided-demo", next, sessionId);
      }
      if (!session) throw new Error("Start a walkthrough first.");
      const next = await this.#continue(session, signal);
      return store.update("guided-demo", { ...session, ...next }, session.revision);
    } finally { this.#busy = false; }
  }

  async #continue(session: Stored<Session>, signal: AbortSignal): Promise<Partial<Session>> {
    if (session.phase === "protect") {
      const { spec } = contractDemo(this.root, "prepare");
      if (!spec) throw new Error("The Inventory template is unavailable.");
      const saved = this.contracts.save({ ...spec, title: "Inventory walkthrough",
        requirements: spec.requirements.filter(({ check }) => check.kind !== "manual") });
      return { phase: "approve", contractId: saved.id, contractRevision: saved.revision };
    }
    const contract = this.#contract(session);
    const input = { id: contract.id, version: contract.version, revision: contract.revision };
    const check = async (runTests: boolean) => {
      await this.contracts.validate(input, runTests, signal);
      const snapshot = this.#snapshot(session);
      this.#current(snapshot);
      return snapshot;
    };
    switch (session.phase) {
      case "approve": {
        if (contract.status === "active") return { phase: "apply" };
        const approval = contract.status === "approved" ? input :
          this.contracts.approve(input, this.contracts.preview(contract.spec).fingerprint);
        this.contracts.decision({ ...approval, action: "activate" });
        return { phase: "apply" };
      }
      case "apply": {
        if (contract.status !== "active" || !contract.scopeMatches) throw new Error("Activate this walkthrough contract first.");
        contractDemo(this.root, session.scenario === "violation" ? "protected" : "normal");
        if (!this.#snapshot(session).changeCount) throw new Error("The analysis did not observe the sample edit.");
        return { phase: "inspect" };
      }
      case "inspect": {
        const snapshot = await check(false);
        if (session.scenario === "violation" && !snapshot.changes.some(({ classification }) => classification === "protected")) {
          throw new Error("The expected protected-path violation was not observed.");
        }
        return { phase: "diagnose" };
      }
      case "diagnose": {
        const previous = this.#snapshot(session);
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
        const snapshot = this.#snapshot(session);
        this.#current(snapshot);
        if (snapshot.status !== "verified") throw new Error("Review the remaining verification items before continuing.");
        return { phase: "decide" };
      }
      case "decide": {
        const snapshot = this.#snapshot(session);
        const reportId = this.#current(snapshot);
        if (contract.accepted?.reportId === reportId && !contract.accepted.exception) return { phase: "complete" };
        this.contracts.decision({ ...input, action: "accept", reportId });
        return { phase: "complete" };
      }
      case "complete": throw new Error("This walkthrough is complete. Start another scenario if needed.");
    }
  }
}
