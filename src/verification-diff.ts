import { fileHash, missingCoverage } from "./contract-snapshot.ts";
import { baseline, snapshotDiff } from "./guardian.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash } from "./relations.ts";
import { safePath, type VerificationInputs } from "./verification-coverage.ts";
import type { Snapshot, Workspace } from "./workspace.ts";

function containsFile(snapshot: Snapshot, path: string, hash: string | undefined) {
  if (!Object.hasOwn(snapshot.files, path)) return hash === undefined;
  const file = snapshot.files[path];
  return file.hash === hash && contentHash(file.text) === hash;
}

export function verifiedFileDiff(workspace: Workspace, input: VerificationInputs, reportId: string, path: string) {
  const { observation, report, base } = input;
  if (!input.fresh || !observation || report?.id !== reportId) return { status: "stale" as const };
  const change = report.changes.find((entry) => entry.path === path);
  if (!change) return { status: "unavailable" as const };
  const from = change.from ?? path;
  if (![from, path].every(safePath) || missingCoverage(base.manifest, from) || missingCoverage(observation.manifest, path)) {
    return { status: "unavailable" as const };
  }
  const oldHash = fileHash(base.manifest, from);
  const newHash = fileHash(observation.manifest, path);
  const after = observation.index.snapshot;
  if (!containsFile(after, path, newHash)) return { status: "unavailable" as const };

  let before = workspace.changes.flatMap((batch) => [batch.before, batch.after]).find((snapshot) =>
    snapshot.branch === base.git.branch && containsFile(snapshot, from, oldHash));
  if (!before && change.kind === "added" && !oldHash) before = { ...after, files: {} };
  if (!before) {
    try {
      const saved = baseline(workspace.root, workspace.scopeKey)?.snapshot;
      if (saved?.branch === base.git.branch && containsFile(saved, from, oldHash)) before = saved;
    } catch { /* A missing or unusable Guardian snapshot supplies no contract text. */ }
  }
  if (!before || containsSecret(before.files[from]?.text ?? "") || containsSecret(after.files[path]?.text ?? "")) {
    return { status: "unavailable" as const };
  }
  return { status: "available" as const, path, from: change.from, kind: change.kind, classification: change.grade,
    fingerprint: report.fingerprint, reportId, diff: snapshotDiff(before, after, path, change.from) };
}
