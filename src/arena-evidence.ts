import type { ArenaFinding, ArenaResponse } from "./arena-schema.ts";
import type { FrozenReviewPacket } from "./arena-packet.ts";
import { protectionRequirementId, scopeRequirementId } from "./contract-validation.ts";
import { canonical } from "./project-paths.ts";

type Status = "unverified" | "supported" | "confirmed" | "contradicted" | "inconclusive" | "resolved" | "stale";
const verdict = (status: Status, reason: string, observedIds: string[] = []) => ({ status, reason, observedIds });
const sameFile = (left: string, right: string) => canonical(left) === canonical(right);
const pathsMatch = (left: string[], right: string[]) => JSON.stringify([...new Set(left.map(canonical))].sort()) ===
  JSON.stringify([...new Set(right.map(canonical))].sort());

export function verifyArenaFinding(finding: ArenaFinding, packet: FrozenReviewPacket, extraEvidence: string[] = []) {
  const { assertion, location, requirementId } = finding;
  const observed = packet.observed.filter(({ origin, requirementId: id }) => origin === "observed" && id === requirementId);
  const referenced = new Set([...finding.evidenceIds, ...extraEvidence]);
  const locationKnown = location && Object.hasOwn(packet.locations, canonical(location.file)) &&
    (!location.line || location.line <= packet.locations[canonical(location.file)]);
  const supportive = observed.filter(({ id, paths, kind }) => referenced.has(id) && kind === "test-execution" && locationKnown &&
    paths.some((file) => sameFile(file, location.file)));
  if (!assertion) return verdict(supportive.length ? "inconclusive" : "unverified",
    "A code location or cited record provides context. The claim needs direct verification.");

  switch (assertion.kind) {
    case "file-changed":
    case "protected-change":
    case "scope-violation": {
      const expected = assertion.kind === "protected-change" ? "protected" : assertion.kind === "scope-violation" ? "outside" : null;
      const boundary = expected === "protected" ? protectionRequirementId : expected === "outside" ? scopeRequirementId : requirementId;
      if (boundary !== requirementId) break;
      const change = packet.changes.find(({ path, from, grade }) => (!expected || expected === grade) &&
        [path, from].some((value) => value && sameFile(value, assertion.file)));
      if (change?.grade === "inconclusive") return verdict("supported", "The path appears in the comparison, with incomplete endpoint coverage.");
      if (change) return verdict("confirmed", "The pinned file comparison confirms the reported change classification.",
        observed.filter(({ kind, paths }) => kind === "file-hash" && paths.some((file) => sameFile(file, assertion.file))).map(({ id }) => id));
      if (packet.unchanged.includes(canonical(assertion.file))) return verdict("contradicted", "The captured file hash matches the approved baseline.");
      break;
    }
    case "api-change": {
      const match = observed.find(({ kind, symbol, status, summary, details }) => kind === "api-signature" && symbol === assertion.symbol &&
        status === "failed" && (summary === "Baseline declaration is absent." || summary === "New indexed public declaration." ||
          (summary === "Compared compiler declaration hashes." && (details?.before !== details?.after || details?.beforeExported !== details?.afterExported))));
      if (match) return verdict("confirmed", "The indexed declaration comparison confirms the API change.", [match.id]);
      const same = observed.find(({ kind, symbol, status, summary }) => kind === "api-signature" && symbol === assertion.symbol &&
        status === "passed" && summary === "Compared compiler declaration hashes.");
      if (same) return verdict("contradicted", "The recorded declaration signature matches its baseline.", [same.id]);
      break;
    }
    case "architecture-violation": {
      const match = observed.find(({ kind, findingId, status, summary }) => kind === "architecture-violation" && findingId === assertion.findingId &&
        (status === "failed" || summary === "Resolved Architecture Guardian violation."));
      if (match) return verdict(match.status === "failed" ? "confirmed" : "resolved", "Architecture Guardian recorded this exact finding.", [match.id]);
      break;
    }
    case "diagnostic-introduced": {
      const match = observed.find(({ kind, paths, details }) => kind === "compiler-diagnostic" && details?.comparison === "Introduced" &&
        details?.code === assertion.code && paths.some((file) => sameFile(file, assertion.file)));
      if (match) return verdict("confirmed", "The pinned TypeScript comparison recorded this new diagnostic.", [match.id]);
      break;
    }
    case "test-failed": {
      const match = observed.find(({ kind, paths, details }) => kind === "test-execution" && pathsMatch(paths, assertion.files) &&
        details?.executed === true && details?.timedOut === false && details?.unchangedAfterExecution === true && typeof details?.exitCode === "number");
      if (match) return verdict(match.details!.exitCode === 0 ? "contradicted" : "confirmed",
        "The exact approved Node test group has a recorded exit code on this snapshot.", [match.id]);
      break;
    }
    case "requirement-failed": {
      const row = packet.requirements.find(({ id }) => id === requirementId);
      const failures = observed.filter(({ status }) => status === "failed");
      if (row?.status === "failed" && failures.length) return verdict("confirmed", "The named contract requirement has an observed failure.", failures.map(({ id }) => id));
      if (row?.status === "passed" && observed.some(({ status }) => status === "passed")) {
        return verdict("contradicted", "The named requirement passed its recorded verification.", observed.filter(({ status }) => status === "passed").map(({ id }) => id));
      }
      break;
    }
  }
  const exactCitation = observed.some(({ id }) => referenced.has(id));
  return verdict(exactCitation ? "inconclusive" : "unverified", "The pinned observations do not establish the precise assertion.");
}

export function reviewAgreement(finding: ArenaFinding, responses: ArenaResponse[], status: Status, similar = false) {
  if (similar || responses.some(({ stance, severity }) => stance === "counter" || (stance === "severity" && severity !== finding.severity))) return "disputed";
  if (responses.some(({ stance }) => stance === "agree")) return "consensus";
  if (["confirmed", "supported", "resolved", "contradicted"].includes(status)) return "evidence-supported";
  return status === "unverified" ? "evidence-missing" : "needs-human-review";
}
