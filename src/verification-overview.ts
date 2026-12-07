import { protectionRequirementId, scopeRequirementId } from "./contract-validation.ts";
import type { ContractEvidence } from "./contract-schema.ts";
import { canonical } from "./project-paths.ts";
import type { CoverageRow, Gap, VerificationInputs } from "./verification-coverage.ts";

const categories = ["protected", "outside", "architecture", "requirements", "unrun", "stale", "judgment", "pending"] as const;
type Category = typeof categories[number];
type Status = "verified" | "incomplete" | "stale" | "no-required-requirements";
type Changes = NonNullable<VerificationInputs["report"]>["changes"];

function comparableChange({ details }: ContractEvidence) {
  return details && Object.hasOwn(details, "before") && Object.hasOwn(details, "after") && details.before !== details.after;
}

export function verificationOverview(rows: CoverageRow[], gaps: Gap[], evidence: ContractEvidence[], changes: Changes,
  architectureIds: string[], status: Status, awaitingDecision: boolean) {
  const byRequirement = new Map(rows.map((row) => [row.id, row]));
  const byEvidence = new Map(evidence.map((item) => [item.id, item]));
  const indicators = new Map(categories.map((category) => [category, { items: new Set<string>(), gaps: new Set<string>() }]));
  const blockers = new Set<string>();
  const affectedFiles = new Map<string, string>();
  for (const { path, from } of changes) {
    affectedFiles.set(canonical(path), canonical(path));
    if (from) affectedFiles.set(canonical(from), canonical(path));
  }
  const file = (path: string) => "file:" + (affectedFiles.get(canonical(path)) ?? canonical(path));
  const record = (category: Category, keys: string[], gap?: Gap) => {
    const indicator = indicators.get(category)!;
    for (const key of keys) indicator.items.add(key);
    if (gap) indicator.gaps.add(gap.id);
  };
  const subject = ({ paths }: Gap) => paths.map(canonical).sort().join("|");
  let failed = false;

  for (const gap of gaps) {
    const row = gap.requirementId ? byRequirement.get(gap.requirementId) : undefined;
    const requirement = "requirement:" + (row?.id ?? gap.id);
    const tests = row?.check === "tests" && gap.paths.length ? "tests:" + subject(gap) : requirement;
    let keys = [tests];
    if (row?.status === "failed") {
      const facts = gap.evidenceIds.map((id) => byEvidence.get(id)).filter((item): item is ContractEvidence =>
        item?.origin === "observed" && item.status === "failed");
      let affected: string[] = [];
      if (row.id === scopeRequirementId || row.id === protectionRequirementId) {
        const category = row.id === scopeRequirementId ? "outside" : "protected";
        affected = changes.filter(({ grade }) => grade === category).map(({ path }) => file(path));
        for (const item of facts) {
          if (item.symbol && (comparableChange(item) || item.details?.afterExported === false && item.details?.beforeExported === true ||
            item.summary === "Baseline declaration is absent.")) affected.push("symbol:" + item.symbol);
          else if (item.kind === "file-hash" && comparableChange(item)) affected.push(...item.paths.map(file));
        }
        record(category, affected.length ? affected : keys, gap);
      }
      if (row.check === "architecture") {
        affected = facts.filter((item) => item.kind === "architecture-violation").map((item) =>
          "architecture:" + (item.findingId ?? item.paths.map(canonical).sort().join("|")));
        record("architecture", affected.length ? affected : keys, gap);
      }
      if (row.check === "file") affected = facts.flatMap((item) => item.kind === "file-hash" ? item.paths.map(file) : []);
      if (row.check === "api") affected = facts.flatMap((item) => item.symbol ? ["symbol:" + item.symbol] : []);
      if (affected.length) keys = affected;
      if (row.required && !row.implicit) record("requirements", [requirement], gap);
      failed ||= row.required;
    } else if (row?.status === "stale" || gap.status === "stale" && gap.required) {
      keys = ["snapshot"];
      record("stale", keys, gap);
    } else if (gap.status === "manual-review-required" || gap.kind === "review-judgment") {
      record("judgment", keys, gap);
    } else if (gap.required && gap.kind === "test-not-run") {
      record("unrun", keys, gap);
    } else if (gap.required) {
      record("pending", keys, gap);
    }
    if (row?.required) for (const key of keys) blockers.add(key);
  }

  record("architecture", architectureIds.map((id) => "architecture:" + id));
  if (status === "stale" && !indicators.get("stale")!.items.size) record("stale", ["snapshot"]);
  if (awaitingDecision) record("judgment", ["final-decision"]);
  return {
    status: status === "stale" ? status : failed ? "blocked" as const : status,
    blocking: blockers.size,
    indicators: categories.map((kind) => {
      const { items, gaps } = indicators.get(kind)!;
      return { kind, count: items.size, gapIds: [...gaps] };
    }),
  };
}
