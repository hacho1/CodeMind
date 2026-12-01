import { randomUUID } from "node:crypto";
import type { Arena } from "./arena.ts";
import type { Contracts } from "./contracts.ts";
import { arenaCreate, arenaDecision, arenaPacket, arenaRespond, arenaSubmit } from "./arena-schema.ts";
import { contractDemo } from "./contract-demo.ts";
import { contractDetail } from "./contract-schema.ts";
import { protectionRequirementId } from "./contract-validation.ts";

const fixture = () => ({ channel: "mcp" as const, label: "CodeMind demo fixture", session: randomUUID(), fixture: true as const });
const providers = { builder: { label: "Demo Builder", provider: "unknown" }, reviewers: [
  { label: "Demo Reviewer A", provider: "unknown", perspective: "architecture" }, { label: "Demo Reviewer B", provider: "unknown", perspective: "regression" },
] } as const;

export async function prepareArenaDemo(root: string, arena: Arena, contracts: Contracts, runTests: boolean, signal: AbortSignal, parentId?: string) {
  if (parentId && arena.snapshot(parentId).session.recordedStatus !== "revision-requested") throw new Error("Record a revision decision before applying the demo repair.");
  contractDemo(root, "arena-repair");
  let selected;
  if (parentId) {
    const { contractId } = arena.snapshot(parentId).session.stamp;
    selected = contracts.detail(contractDetail.parse({ id: contractId })).contract;
  } else {
    const prepared = contractDemo(root, "prepare").spec!;
    const spec = { ...prepared, title: "Inventory review demo", protected: [...prepared.protected, { kind: "file" as const, value: "src/api.ts" }] };
    const saved = contracts.save(spec);
    const record = contracts.detail(contractDetail.parse({ id: saved.id })).contract;
    if (!record) throw new Error("The Inventory demo contract could not be opened.");
    const approved = contracts.approve(saved, contracts.preview(record.spec).fingerprint);
    selected = contracts.decision({ ...approved, action: "activate" });
    contractDemo(root, "arena");
  }
  if (!selected) throw new Error("The Inventory demo contract could not be opened.");
  const version = { id: selected.id, version: selected.version, revision: selected.revision };
  const report = await contracts.validate(version, runTests, signal);
  const plan = arena.create(arenaCreate.parse({ ...providers, contractId: selected.id, contractRevision: selected.revision, reportId: report.id, parentId, shareSource: true }));
  const [builder, first] = plan.invitations;
  const keys = (token: string) => ({ id: plan.id, revision: plan.stamp.contractRevision, token });
  arena.submit(arenaSubmit.parse({ ...keys(builder.token), submission: { kind: "builder",
    summary: parentId ? "Scripted repair restores the API, calculation, and approved data flow." : "Scripted presentation update submitted for comparison.",
    files: report.changes.map(({ path }) => path), open: ["Visual quality remains a manual contract condition."] } }), fixture());
  const evidence = contracts.detail(contractDetail.parse({ id: selected.id, section: "evidence", limit: 30, reportId: report.id }));
  const facts = evidence.evidence?.items ?? [];
  const api = report.results.find(({ title }) => title === "Public inventory report signature")!;
  const architecture = facts.find(({ kind, findingId, status }) => kind === "architecture-violation" && findingId && status === "failed");
  const tests = report.results.find(({ title }) => title === "Existing inventory tests")!;
  const findings = parentId ? [] : [
    { title: "Public API signature changed", description: "The exported inventory function now declares a format argument.", severity: "high",
      type: "contract-violation", requirementId: api.id, location: { file: "src/api.ts", line: 3 },
      assertion: { kind: "api-change", symbol: "symbol:src/api.ts#inventoryReport" }, evidenceIds: api.evidenceIds.slice(0, 4) },
    ...(architecture ? [{ title: "UI bypasses the service layer", description: "The view now imports inventory storage.", severity: "high",
      type: "architecture-violation", requirementId: architecture.requirementId, location: { file: architecture.paths[0], line: architecture.line },
      assertion: { kind: "architecture-violation", findingId: architecture.findingId }, evidenceIds: [architecture.id] }] : []),
    { title: "Pricing behavior may have changed", description: "The total is doubled after the change. Verify against the inventory tests.", severity: "high",
      type: "logic-error", requirementId: tests.id, location: { file: "src/service/value.ts", line: 5 },
      assertion: { kind: "test-failed", files: ["test/inventory.test.mjs"] }, evidenceIds: tests.evidenceIds },
  ];
  arena.submit(arenaSubmit.parse({ ...keys(first.token), submission: { kind: "reviewer", summary: parentId ? "Review the repaired source and current tests." : "Inspect the public API, layering, and inventory calculation.", findings } }), fixture());
  return { id: plan.id, source: "demo-fixture" };
}

export function completeArenaDemo(arena: Arena, id: string) {
  const { session, captured } = arena.snapshot(id);
  if (session.recordedStatus !== "independent-review" || !session.title.startsWith("Inventory review demo")) throw new Error("Select a pending Inventory demo review.");
  const reviewer = session.participants.find(({ label }) => label === "Demo Reviewer B")!;
  const invitation = arena.rotate({ id, version: session.version, participantId: reviewer.id });
  const access = { id, revision: session.stamp.contractRevision, token: invitation.token };
  const reviewerActor = fixture();
  const packet = arena.reviewPacket(arenaPacket.parse({ ...access, limit: 12 }), reviewerActor);
  const manual = captured.page.items.find((item) => item.kind === "requirement" && "title" in item && item.title === "Presentation quality");
  const reviewRequirement = manual && "id" in manual ? manual.id : protectionRequirementId;
  arena.submit(arenaSubmit.parse({ ...access, submission: { kind: "reviewer", summary: "The concurrency claim needs an independent test.",
    findings: session.parentId ? [] : [
      { title: "Simultaneous updates could duplicate inventory", description: "A concurrent path was not exercised by the existing Node tests.", type: "unverified-behavior",
        severity: "medium", requirementId: reviewRequirement, location: { file: "src/service/value.ts", line: 5 }, verificationRequest: "Exercise concurrent calls in a separate test.",
        uncertainty: "Static evidence only. Runtime scheduling remains unmeasured." },
      { title: "Inventory storage file changed", description: "This intentionally incorrect demo assertion refers to a real file.", type: "contract-violation",
        severity: "low", requirementId: protectionRequirementId, location: { file: "src/data/inventory.ts", line: 1 },
        assertion: { kind: "file-changed", file: "src/data/inventory.ts" } },
    ], unchecked: packet.limitations.slice(0, 2) } }), reviewerActor);
  const published = arena.snapshot(id);
  const api = published.findings.find(({ title }) => title === "Public API signature changed");
  if (api) {
    const builder = session.participants.find(({ role }) => role === "builder")!;
    const renewed = arena.rotate({ id, version: published.session.version, participantId: builder.id });
    arena.respond(arenaRespond.parse({ id, revision: session.stamp.contractRevision, token: renewed.token, findingId: api.id, stance: "counter",
      note: "The optional parameter preserves existing calls, but the agreed API surface still changed." }), fixture());
  }
  return { id, source: "demo-fixture" };
}
