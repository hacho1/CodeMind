import type { Arena } from "./arena.ts";

type Snapshot = ReturnType<Arena["snapshot"]>;
const clean = (value: string) => value.replace(/[\\`*_{}\[\]<>#!|]/g, "\\$&").replace(/[\r\n]+/g, " ");

export function arenaReport(snapshot: Snapshot) {
  if (!snapshot.session.revealedAt || !snapshot.verification) throw new Error("Publish independent reviews before exporting a report.");
  const { session, captured, verification, findings, submissions, responses, decisions } = snapshot;
  const { diffs: _diffs, ...checks } = verification;
  const report = { version: 1, session, request: captured.request, goal: captured.goal, allowed: captured.scope, protections: captured.protections,
    verification: checks, submissions, findings, responses, decisions,
    next: [...new Set(findings.flatMap(({ recommendation, verificationRequest }) => [recommendation, verificationRequest].filter(Boolean)))],
  };
  const output = ["# Arena review", "", clean(session.title), "", "Arena " + session.id, "Contract " + session.stamp.contractId + " · revision " + session.stamp.contractRevision,
    "Source " + session.stamp.fingerprint, "Current state " + session.status, "", "## Request", "", clean(report.request ?? ""),
    "", "## Participants", "", ...session.participants.map(({ label, role, status }) => "- " + clean(label) + " · " + role + " · " + status),
    "", "## Observed changes", "", ...checks.changes.map(({ path, from, grade }) => "- " + clean(from ? from + " → " + path : path) + " · " + grade),
    "", "## Independent submissions", "", ...submissions.map(({ author, report }) => "- " + author.origin + " · " + clean(author.client) + " · " + clean(report.summary)),
    "", "## Findings", "", ...findings.map(({ title, description, id, requirementId, evidence, severity, agreement, location }) =>
      "- " + clean(title) + " · " + severity + " · " + evidence.status + " · " + agreement + " · " + id + " · requirement " + requirementId +
        (location ? " · " + clean(location.file) + (location.line ? " at line " + location.line : "") : "") + " · " + clean(description) +
        (evidence.observedIds.length ? " · Evidence " + evidence.observedIds.join(", ") : "")),
    "", "## Discussion", "", ...responses.map(({ findingId, stance, note, author }) => "- " + findingId + " · " + stance + " · " + clean(author.client) + " · " + clean(note)),
    "", "## Contract verification", "", ...checks.requirements.map(({ status, title, summary, evidenceIds }) =>
      "- " + status + " · " + clean(title) + " · " + clean(summary) + (evidenceIds.length ? " · " + evidenceIds.join(", ") : "")),
    "", "## Coverage and follow-up", "", ...checks.limitations.map((value) => "- " + clean(value)),
    ...checks.coverage.gaps.map(({ path, reason }) => "- " + clean(path) + " · " + reason),
    ...report.next.map((value) => "- " + clean(value!)),
    "", "## User decisions", "", ...decisions.map(({ action, note }) => "- " + action + (note ? " · " + clean(note) : ""))];
  return { report, markdown: output.join("\n") + "\n" };
}

export function revisionInstructions(snapshot: Snapshot) {
  if (!snapshot.session.revealedAt || !snapshot.verification) throw new Error("Publish the review before preparing a revision brief.");
  const { session, captured, verification, findings } = snapshot;
  return ["Revision brief for Arena " + session.id, "Contract " + session.stamp.contractId + " · revision " + session.stamp.contractRevision,
    "Reviewed fingerprint " + session.stamp.fingerprint, captured.request ?? "", "", "Keep approved protections",
    ...(captured.protections ?? []).map(({ kind, value }) => "- " + kind + " · " + value), "", "Observed issues to address",
    ...findings.filter(({ evidence }) => ("recordedStatus" in evidence ? evidence.recordedStatus : evidence.status) === "confirmed")
      .map(({ title, location, requirementId, evidence }) => "- " + title + " · " + requirementId +
        (location ? " · " + location.file + (location.line ? ":" + location.line : "") : "") + " · Evidence " + evidence.observedIds.join(", ")),
    ...verification.requirements.filter(({ status }) => status === "failed").map(({ id, title, summary }) => "- " + id + " · " + title + " · " + summary),
    "", "Claims to verify separately", ...findings.filter(({ evidence }) => ["unverified", "inconclusive", "supported"].includes(
      "recordedStatus" in evidence ? evidence.recordedStatus : evidence.status)).map(({ title, verificationRequest }) => "- " + title + (verificationRequest ? " · " + verificationRequest : "")),
    "", "Capture a new authorized contract report after editing. Ask the user to approve the next review."].join("\n");
}
