import { z } from "zod";
import { agentName } from "./collaboration.ts";
import { containsSecret } from "./redaction.ts";

const text = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !containsSecret(value), "Omit credentials from review records.");
const id = z.uuid();
const revision = z.number().int().positive();
const file = text(320);
const symbol = text(460).refine((value) => value.startsWith("symbol:"), "Supply an indexed symbol ID.");
const line = z.number().int().min(1).max(2_000_000);
export const arenaProvider = agentName.exclude(["human"]);
export const perspectives = z.enum(["general", "architecture", "regression", "security", "performance", "requirements"]);
export const arenaParticipant = z.strictObject({
  label: text(72), provider: arenaProvider, perspective: perspectives.default("general"), required: z.boolean().default(true),
});
export const arenaCreate = z.strictObject({
  contractId: id, contractRevision: revision, reportId: id.optional(), parentId: id.optional(),
  builder: arenaParticipant, reviewers: z.array(arenaParticipant).min(1).max(3), shareSource: z.boolean().default(false),
  waitMinutes: z.number().int().min(1).max(1440).default(45), maxDiscussionRounds: z.number().int().min(1).max(2).default(1),
  maxRevisions: z.number().int().min(0).max(3).default(1),
}).superRefine(({ builder, reviewers }, ctx) => {
  if (new Set([builder, ...reviewers].map(({ label }) => label.toLowerCase())).size !== reviewers.length + 1) {
    ctx.addIssue({ code: "custom", path: ["reviewers"], message: "Give each participant a distinct label." });
  }
  if (!reviewers.some(({ required }) => required)) ctx.addIssue({ code: "custom", path: ["reviewers"], message: "Select a required independent reviewer." });
});

export const arenaId = z.strictObject({ id });
export const arenaAccess = arenaId.extend({ revision, token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const arenaPaging = { offset: z.number().int().min(0).max(2000).default(0), limit: z.number().int().min(1).max(12).default(6) };
export const arenaPacket = arenaAccess.extend({ level: z.enum(["summary", "evidence", "source"]).default("summary"), ...arenaPaging });
export const arenaSession = arenaAccess.extend({ section: z.enum(["overview", "reports", "findings", "verification", "discussion"]).default("overview"), ...arenaPaging });

export const findingTypes = z.enum(["contract-violation", "architecture-violation", "logic-error", "regression-risk", "security-concern",
  "performance-concern", "missing-test", "incomplete-requirement", "unverified-behavior", "code-quality", "other"]);
export const severities = z.enum(["critical", "high", "medium", "low", "informational"]);
const location = z.strictObject({ file, line: line.optional(), column: line.optional() });
const evidenceIds = z.array(id).max(8).default([]);
const assertion = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("file-changed"), file }),
  z.strictObject({ kind: z.literal("protected-change"), file }),
  z.strictObject({ kind: z.literal("scope-violation"), file }),
  z.strictObject({ kind: z.literal("api-change"), symbol }),
  z.strictObject({ kind: z.literal("architecture-violation"), findingId: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.strictObject({ kind: z.literal("diagnostic-introduced"), code: z.number().int().min(1).max(99999), file }),
  z.strictObject({ kind: z.literal("test-failed"), files: z.array(file).min(1).max(8) }),
  z.strictObject({ kind: z.literal("requirement-failed") }),
]);

export const arenaFinding = z.strictObject({
  title: text(140), description: text(950), type: findingTypes, severity: severities,
  requirementId: id, location: location.optional(), symbol: symbol.optional(), evidenceIds,
  reproduction: text(500).optional(), recommendation: text(500).optional(), verificationRequest: text(500).optional(),
  uncertainty: text(350).optional(), assertion: assertion.optional(),
});
const builderReport = z.strictObject({ kind: z.literal("builder"), summary: text(1400), files: z.array(file).max(20).default([]),
  fulfilled: z.array(id).max(18).default([]), tests: z.array(text(220)).max(10).default([]), open: z.array(text(320)).max(10).default([]) });
const reviewReport = z.strictObject({ kind: z.literal("reviewer"), summary: text(1000), findings: z.array(arenaFinding).max(12),
  unchecked: z.array(text(320)).max(8).default([]) });
export const arenaSubmit = arenaAccess.extend({ submission: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("join") }), builderReport, reviewReport]) });
export const arenaRespond = arenaAccess.extend({
  findingId: id, stance: z.enum(["agree", "counter", "evidence", "severity", "request-test", "withdraw", "uncertainty"]),
  note: text(750), evidenceIds, severity: severities.optional(),
}).refine(({ stance, severity }) => stance !== "severity" || severity !== undefined, "Provide a proposed severity.");
export const arenaManagement = arenaId.extend({ version: revision });
export const arenaDecision = arenaManagement.extend({ action: z.enum(["reveal", "verify", "accept", "accept-exception", "request-revision",
  "request-review", "request-test", "hold", "cancel"]), note: text(900).optional() });
export const arenaReview = arenaManagement.extend({ findingId: id, severity: severities, note: text(650) });
export const arenaRotate = arenaManagement.extend({ participantId: id });
export const arenaParticipantOutcome = arenaManagement.extend({ participantId: id, status: z.enum(["failed", "timed-out", "cancelled"]), note: text(500) });

export type ArenaAccess = z.output<typeof arenaAccess>;
export type ArenaCreate = z.output<typeof arenaCreate>;
export type ArenaFinding = z.output<typeof arenaFinding>;
export type ArenaProvider = z.output<typeof arenaProvider>;
export type ArenaSubmission = Exclude<z.output<typeof arenaSubmit>["submission"], { kind: "join" }>;
export type ArenaResponse = Omit<z.output<typeof arenaRespond>, keyof ArenaAccess>;
export type ArenaDecision = z.output<typeof arenaDecision>["action"];
