import { z } from "zod";
import { agentName } from "./collaboration.ts";
import { containsSecret } from "./redaction.ts";

const text = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !containsSecret(value), "Omit credential values.");
const targetValue = text(320);
export const pathTarget = z.strictObject({ kind: z.enum(["file", "directory", "glob", "package"]), value: targetValue });
const symbolTarget = z.strictObject({ kind: z.literal("symbol"), value: z.string().trim().min(1).max(460)
  .refine((value) => value.startsWith("symbol:") && !containsSecret(value), "Use an indexed symbol ID.") });
export const contractTarget = z.union([pathTarget, symbolTarget]);
const boundary = z.union([pathTarget, symbolTarget.extend({ check: z.enum(["content", "signature", "public-api"]).default("content") })]);

const fileCheck = z.strictObject({ kind: z.literal("file"), path: targetValue, rule: z.enum(["exists", "unchanged", "absent"]) });
const apiCheck = z.strictObject({ kind: z.literal("api"), symbols: z.array(symbolTarget.shape.value).max(12),
  rule: z.enum(["public-api", "signature"]).default("public-api") });
const diagnosticCheck = z.strictObject({ kind: z.literal("diagnostics"), rule: z.enum(["no-new", "resolved"]),
  code: z.number().int().positive().max(99999).optional(), file: targetValue.optional() });
const architectureCheck = z.strictObject({ kind: z.literal("architecture"), rule: z.enum(["no-new", "resolved", "no-new-cycles"]),
  ruleId: z.string().regex(/^[a-z][a-z0-9-]{0,49}$/).optional(),
  violationId: z.string().regex(/^[a-f0-9]{24}$/).optional() });
const testsCheck = z.strictObject({ kind: z.literal("tests"), files: z.array(targetValue).min(1).max(12) });
const manualCheck = z.strictObject({ kind: z.literal("manual") });
export const requirement = z.strictObject({
  id: z.uuid().optional(), title: text(140), description: text(900).optional(), required: z.boolean().default(true),
  check: z.discriminatedUnion("kind", [fileCheck, apiCheck, diagnosticCheck, architectureCheck, testsCheck, manualCheck]),
});
export const contractSpec = z.strictObject({
  title: text(140),
  request: z.string().max(1800).refine((value) => !!value.trim() && !containsSecret(value), "Enter a request without credential values."),
  goal: text(900), assignee: agentName.exclude(["unknown"]),
  taskId: z.uuid().nullable().default(null),
  scope: z.strictObject({ mode: z.enum(["unrestricted", "restricted", "read-only"]), targets: z.array(contractTarget).max(16) }),
  protected: z.array(boundary).max(20),
  requirements: z.array(requirement).min(1).max(16),
}).superRefine((value, ctx) => {
  if ((value.scope.mode === "restricted") !== (value.scope.targets.length > 0)) {
    ctx.addIssue({ code: "custom", path: ["scope", "targets"], message: value.scope.mode === "restricted" ?
      "Choose at least one target for a restricted scope." : "Only restricted scope may include allowed targets." });
  }
  const ids = value.requirements.flatMap(({ id }) => id ? [id] : []);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["requirements"], message: "Requirement IDs must be unique." });
  for (const [i, { check }] of value.requirements.entries()) {
    if (check.kind === "diagnostics" && check.rule === "resolved" && !check.code ||
      check.kind === "architecture" && check.rule === "resolved" && !check.ruleId && !check.violationId ||
      check.kind === "api" && check.rule === "signature" && !check.symbols.length) {
      ctx.addIssue({ code: "custom", path: ["requirements", i, "check"], message: "Choose a specific target for this check." });
    }
  }
});

export type ContractTarget = z.output<typeof contractTarget>;
export type ProtectedTarget = z.output<typeof boundary>;
export type Requirement = Omit<z.output<typeof requirement>, "id"> & { id: string };
export type ContractSpecInput = z.output<typeof contractSpec>;
export type ContractSpec = Omit<ContractSpecInput, "requirements"> & { requirements: Requirement[] };

export const contractId = z.strictObject({ id: z.uuid() });
export const contractVersion = contractId.extend({ version: z.number().int().positive(), revision: z.number().int().positive() });
export const contractDetail = contractId.extend({
  revision: z.number().int().positive().optional(), reportId: z.uuid().optional(),
  section: z.enum(["summary", "requirements", "evidence", "validation", "history"]).default("summary"),
  offset: z.number().int().min(0).max(10_000).default(0), limit: z.number().int().min(1).max(30).default(12),
});
export const contractDecision = contractVersion.extend({
  action: z.enum(["activate", "request-revision", "accept", "accept-exception", "cancel"]),
  note: text(750).optional(), reportId: z.uuid().optional(),
});
export const contractReview = contractVersion.extend({
  reportId: z.uuid(), requirementId: z.uuid(), assessment: z.enum(["passed", "failed"]), note: text(750),
});
export const contractStatement = contractId.extend({
  revision: z.number().int().positive(), kind: z.enum(["claim", "proposal", "verification-request"]),
  requirementId: z.uuid().optional(), note: text(750),
});

export type RequirementStatus = "passed" | "failed" | "unverified" | "manual-review" | "inconclusive" | "stale" | "not-applicable";
export type EvidenceOrigin = "observed" | "agent-claim" | "user-judgment";
export type ContractEvidence = {
  id: string; projectId: string; contractId: string; contractRevision: number; requirementId: string;
  taskId: string | null; baselineId: string; fingerprint: string | null; at: string;
  kind: "file-hash" | "git-diff" | "symbol-reference" | "api-signature" | "architecture-violation" |
    "compiler-diagnostic" | "test-execution" | "user-review" | "agent-claim" | "analysis-limitation";
  origin: EvidenceOrigin; method: string; status: RequirementStatus;
  paths: string[]; symbol?: string; ruleId?: string; findingId?: string;
  line?: number; column?: number; summary: string; limitations?: string[];
  details?: Record<string, unknown>;
};
export type ContractResult = {
  id: string; title: string; required: boolean; status: RequirementStatus; evidenceIds: string[]; summary: string;
};
