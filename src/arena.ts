import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { z } from "zod";
import { agentForClient, type Actor, type Collaboration } from "./collaboration.ts";
import type { ArenaContractStamp, Contracts } from "./contracts.ts";
import type { Stored } from "./project-store.ts";
import type { Workspace } from "./workspace.ts";
import { physicalPath } from "./contract-snapshot.ts";
import type { ArenaAccess, ArenaCreate, ArenaDecision, ArenaFinding, ArenaProvider, ArenaResponse, ArenaSubmission,
  arenaDecision, arenaPacket, arenaParticipant, arenaParticipantOutcome, arenaRespond, arenaReview, arenaRotate, arenaSession, arenaSubmit } from "./arena-schema.ts";
import { boundedPage, freezeReviewPacket, packetPage, type FrozenReviewPacket } from "./arena-packet.ts";
import { reviewAgreement, verifyArenaFinding } from "./arena-evidence.ts";

type Phase = "awaiting-submission" | "independent-review" | "cross-review" | "awaiting-user-decision" | "revision-requested" | "completed" | "cancelled";
type Participant = z.output<typeof arenaParticipant> & { id: string; role: "builder" | "reviewer"; tokenHash: string;
  connection: string | null; connections: string[]; joinedAt?: string; submittedAt?: string; observedProvider?: ArenaProvider;
  client?: string; failure?: { status: "failed" | "timed-out" | "cancelled"; note: string } };
type Head = { stamp: ArenaContractStamp; packetId: string; title: string; status: Phase; participants: Participant[]; shareSource: boolean;
  parentId: string | null; revisionDepth: number; maxRevisions: number; maxDiscussionRounds: number; discussionRound: number;
  waitUntil: number; waitMinutes: number; revealedAt: string | null; verifiedAt: string | null; endedAt: string | null };
type Row = Stored<Head>;
type ReviewActor = Actor & { fixture?: true };
type Author = { participantId: string; session: string; client: string; provider: ArenaProvider; origin: "agent-claim" | "demo-fixture" };
type Finding = ArenaFinding & { id: string };
type Submission = { arenaId: string; author: Author; report: Extract<ArenaSubmission, { kind: "builder" }> & { findings?: never } |
  Omit<Extract<ArenaSubmission, { kind: "reviewer" }>, "findings"> & { findings: Finding[] } };
type Response = ArenaResponse & { arenaId: string; author: Author; discussionRound: number };
type Decision = { arenaId: string; action: ArenaDecision | "user-review" | "participant-outcome" | "rotate-invite"; note?: string;
  findingId?: string; participantId?: string; severity?: ArenaFinding["severity"]; origin: "user-judgment" };
type PacketRow = { arenaId: string; value: FrozenReviewPacket };
type Version = { id: string; version: number };

const iso = () => new Date().toISOString();
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const issueToken = () => randomBytes(32).toString("base64url");
const initial = (status: Phase) => status === "awaiting-submission" || status === "independent-review";
const terminal = (status: Phase) => status === "completed" || status === "cancelled" || status === "revision-requested";
const round = (status: Phase) => ({ "awaiting-submission": 0, "independent-review": 1, "cross-review": 2,
  "awaiting-user-decision": 4, "revision-requested": 4, completed: 4, cancelled: 4 })[status];
const target = (finding: ArenaFinding) => finding.assertion && JSON.stringify([finding.requirementId, finding.assertion]);

export class Arena {
  readonly #workspace: Workspace;
  readonly #collaboration: Collaboration;
  readonly #contracts: Contracts;

  constructor(workspace: Workspace, collaboration: Collaboration, contracts: Contracts) {
    this.#workspace = workspace;
    this.#collaboration = collaboration;
    this.#contracts = contracts;
  }
  get #store() { return this.#collaboration.store; }
  companionStatus(stamp: { projectId: string; contractId: string; contractRevision: number; reportId: string | null; fingerprint: string | null; scope: string }) {
    const { items } = this.#store.list<Head>("arena", { limit: 20 });
    const row = items.find((item) => !terminal(item.status) && (item.revealedAt || item.waitUntil > Date.now()) &&
      item.projectId === stamp.projectId && item.stamp.contractId === stamp.contractId &&
      item.stamp.contractRevision === stamp.contractRevision && item.stamp.reportId === stamp.reportId &&
      item.stamp.fingerprint === stamp.fingerprint && item.stamp.scope === stamp.scope);
    // Only the phase is used. Participant submissions, findings, and responses are never read here.
    return row ? { id: row.id, phase: row.revealedAt ? "published" : "waiting" } : null;
  }
  #row(id: string) { return this.#store.get<Head>("arena", id); }
  #packet(row: Row) {
    const stored = this.#store.get<PacketRow>("arena-packet", row.packetId);
    if (stored.arenaId !== row.id || stored.projectId !== row.projectId || stored.value.stamp.reportId !== row.stamp.reportId ||
      stored.value.stamp.fingerprint !== row.stamp.fingerprint) throw new Error("Arena packet does not match this session.");
    return stored.value;
  }
  #fresh(row: Row) { return this.#contracts.reviewCurrent(row.stamp); }
  #requireFresh(row: Row) {
    if (!this.#fresh(row)) throw new Error("The reviewed source or approved revision changed. Create a session from a current contract report.");
  }
  #version(input: Version) {
    const row = this.#row(input.id);
    if (row.revision !== input.version) throw new Error("The Arena session changed. Refresh it before deciding.");
    return row;
  }
  #event(row: Row, action: Decision["action"], details: Omit<Decision, "arenaId" | "action" | "origin"> = {}) {
    return this.#store.insert<Decision>("arena-decision", { arenaId: row.id, action, ...details, origin: "user-judgment" });
  }

  create(input: ArenaCreate) {
    const capture = this.#contracts.reviewSnapshot(input.contractId, input.contractRevision, input.reportId);
    const value = freezeReviewPacket(capture, this.#collaboration, input.shareSource);
    if (!this.#contracts.reviewCurrent(capture.stamp)) throw new Error("The project changed while the review packet was being captured.");
    const invitations: { participantId: string; label: string; role: Participant["role"]; token: string }[] = [];
    const slot = (entry: z.output<typeof arenaParticipant>, role: Participant["role"]): Participant => {
      const id = randomUUID(), token = issueToken();
      invitations.push({ participantId: id, label: entry.label, role, token });
      return { ...entry, id, role, connection: null, connections: [], tokenHash: hashToken(token) };
    };
    return this.#store.transaction(() => {
      const parent = input.parentId ? this.#row(input.parentId) : null;
      if (parent) {
        const mayFollow = parent.status === "revision-requested" || parent.verifiedAt && this.#store.forArena<Decision>("arena-decision", parent.id).some(({ action }) => action === "request-test");
        if (!mayFollow || parent.stamp.contractId !== input.contractId || parent.stamp.reportId === capture.stamp.reportId ||
          parent.revisionDepth >= parent.maxRevisions) throw new Error("A follow-up requires an eligible session, a new report, and revision budget.");
      }
      const row = this.#store.insert<Head>("arena", { stamp: capture.stamp, packetId: "", title: value.title,
        status: "awaiting-submission", participants: [slot(input.builder, "builder"), ...input.reviewers.map((entry) => slot(entry, "reviewer"))],
        shareSource: input.shareSource, parentId: parent?.id ?? null, revisionDepth: parent ? parent.revisionDepth + 1 : 0,
        maxRevisions: parent?.maxRevisions ?? input.maxRevisions, maxDiscussionRounds: input.maxDiscussionRounds, discussionRound: 1,
        waitUntil: Date.now() + input.waitMinutes * 60_000, waitMinutes: input.waitMinutes, revealedAt: null, verifiedAt: null, endedAt: null });
      const packet = this.#store.insert<PacketRow>("arena-packet", { arenaId: row.id, value });
      const saved = this.#store.update("arena", { ...row, packetId: packet.id }, row.revision);
      return { id: saved.id, version: saved.revision, stamp: saved.stamp, invitations };
    });
  }

  list(offset = 0, limit = 12) {
    const found = this.#store.list<Head>("arena", { offset, limit });
    return { ...found, items: found.items.map(({ id, status, stamp, title, createdAt }) => ({ id, status, stamp, title, createdAt })) };
  }

  #public(row: Row, fresh: boolean) {
    const expired = initial(row.status) && Date.now() > row.waitUntil;
    const participants = row.participants.map(({ id, label, provider, role, perspective, required, submittedAt, joinedAt, observedProvider, client, failure }) => ({
      id, label, provider, role, perspective, required, submittedAt, joinedAt, observedProvider, client, failure,
      status: submittedAt ? "submitted" : failure?.status ?? (row.status === "cancelled" ? "cancelled" : expired ? "waiting-expired" :
        joinedAt ? "ready" : "invited"),
    }));
    const declarations = new Set(participants.filter(({ submittedAt, observedProvider }) => submittedAt && observedProvider && observedProvider !== "unknown")
      .map(({ observedProvider }) => observedProvider));
    const waiting = row.participants.some((p) => (p.role === "builder" || p.required) && !p.submittedAt && !!p.failure);
    return { id: row.id, version: row.revision, stamp: row.stamp, title: row.title, recordedStatus: row.status,
      status: !fresh ? "stale" : expired || initial(row.status) && waiting ? "blocked" : row.status, fresh,
      round: round(row.status), participants, shareSource: row.shareSource, revealedAt: row.revealedAt, verifiedAt: row.verifiedAt,
      waitUntil: new Date(row.waitUntil).toISOString(), discussionRound: row.discussionRound, maxDiscussionRounds: row.maxDiscussionRounds,
      parentId: row.parentId, revisionDepth: row.revisionDepth, maxRevisions: row.maxRevisions, createdAt: row.createdAt, endedAt: row.endedAt,
      configuredProviders: new Set(participants.map(({ provider }) => provider)).size > 1 ? "cross-provider" : "same-provider",
      declaredProviders: declarations.size > 1 ? "cross-provider" : declarations.size === 1 && participants.filter(({ submittedAt, observedProvider }) =>
        submittedAt && observedProvider && observedProvider !== "unknown").length >= 2 ? "same-provider" : "pending",
      telemetry: { model: null, tokens: null, cost: null, execution: "external-assisted" },
    };
  }

  #participant(row: Row, input: ArenaAccess, actor: ReviewActor) {
    if (input.revision !== row.stamp.contractRevision || !actor.session || actor.channel !== "mcp") throw new Error("Use the current Arena revision and an invited MCP connection.");
    const digest = Buffer.from(hashToken(input.token), "hex");
    const slot = row.participants.find((item) => timingSafeEqual(digest, Buffer.from(item.tokenHash, "hex")));
    if (!slot || slot.connection && slot.connection !== actor.session ||
      row.participants.some((p) => p.id !== slot.id && p.connections.includes(actor.session!))) {
      throw new Error("The invitation is invalid for this Arena connection.");
    }
    const provider = agentForClient(actor.label);
    if (slot.provider !== "unknown" && slot.provider !== provider) throw new Error("The invited provider differs from the declared MCP client.");
    return { slot, author: { participantId: slot.id, session: actor.session, client: actor.label.slice(0, 120), provider: provider === "human" ? "unknown" : provider,
      origin: actor.fixture ? "demo-fixture" : "agent-claim" } satisfies Author };
  }

  #bind(slot: Participant, author: Author) {
    if (slot.connection) return slot;
    return { ...slot, client: author.client, connection: author.session, connections: [...new Set([...slot.connections, author.session])],
      joinedAt: slot.joinedAt ?? iso(), observedProvider: author.origin === "agent-claim" ? author.provider : undefined };
  }

  #validateRefs(packet: FrozenReviewPacket, ids: string[]) {
    if (ids.some((id) => !packet.observed.some((fact) => id === fact.id))) throw new Error("A cited Evidence ID is unavailable in this pinned report.");
  }
  #validateFinding(packet: FrozenReviewPacket, finding: ArenaFinding): Finding {
    if (!packet.requirements.some(({ id }) => id === finding.requirementId)) throw new Error("A finding must refer to a requirement in the pinned contract.");
    this.#validateRefs(packet, finding.evidenceIds);
    const normalize = (path: string) => physicalPath(this.#workspace.root, path);
    const symbolPath = (id: string) => normalize(id.slice("symbol:".length, id.lastIndexOf("#")));
    if (finding.symbol) symbolPath(finding.symbol);
    const assertion = finding.assertion;
    if (assertion && "file" in assertion) assertion.file = normalize(assertion.file);
    if (assertion?.kind === "test-failed") assertion.files = assertion.files.map(normalize);
    if (assertion?.kind === "api-change") symbolPath(assertion.symbol);
    return { ...finding, id: randomUUID(), ...(finding.location ? { location: { ...finding.location, file: normalize(finding.location.file) } } : {}) };
  }

  reviewPacket(input: z.output<typeof arenaPacket>, actor: ReviewActor) {
    const row = this.#row(input.id);
    this.#participant(row, input, actor);
    this.#requireFresh(row);
    if (row.status === "cancelled") throw new Error("This Arena session was cancelled.");
    return packetPage(this.#packet(row), input.level, input.offset, input.limit);
  }

  localPacket(id: string, level: z.output<typeof arenaPacket>["level"], offset: number) {
    return packetPage(this.#packet(this.#row(id)), level, offset, 8);
  }

  submit(input: z.output<typeof arenaSubmit>, actor: ReviewActor) {
    this.#requireFresh(this.#row(input.id));
    return this.#store.transaction(() => {
      const row = this.#row(input.id);
      const { slot, author } = this.#participant(row, input, actor);
      if (!initial(row.status) || Date.now() > row.waitUntil || slot.failure) throw new Error("Submission is closed for this participant.");
      if (slot.submittedAt) throw new Error("An independent submission already exists and is preserved.");
      const { submission } = input;
      const participant = this.#bind(slot, author);
      const participants = row.participants.map((p) => p.id === slot.id ? participant : p);
      if (submission.kind === "join") {
        if (slot.connection) return { id: row.id, status: "ready" };
        this.#store.update("arena", { ...row, participants }, row.revision);
        return { id: row.id, status: "ready" };
      }
      if (submission.kind !== slot.role) throw new Error("Submit a report for the role assigned to this invitation.");
      if (slot.role === "reviewer" && row.status !== "independent-review") throw new Error("The builder must submit before independent review is recorded.");
      const packet = this.#packet(row);
      const report = submission.kind === "builder" ? { ...submission, files: submission.files.map((file) => physicalPath(this.#workspace.root, file)) } :
        { ...submission, findings: submission.findings.map((finding) => this.#validateFinding(packet, finding)) };
      if (report.kind === "builder" && report.fulfilled.some((id) => !packet.requirements.some((item) => item.id === id))) {
        throw new Error("A builder claim refers to an unknown requirement.");
      }
      const saved = this.#store.insert<Submission>("arena-submission", { arenaId: row.id, report, author });
      participant.submittedAt = saved.createdAt;
      const revealed = participants.every((p) => p.role === "builder" || !p.required || p.submittedAt);
      this.#store.update("arena", { ...row, participants, status: revealed ? "cross-review" : "independent-review",
        revealedAt: revealed ? iso() : null }, row.revision);
      return { id: row.id, submissionId: saved.id, status: "submitted", sealed: !revealed };
    });
  }

  #reviews(row: Row) { return row.revealedAt ? this.#store.forArena<Submission>("arena-submission", row.id) : []; }
  #responses(row: Row) { return row.revealedAt ? this.#store.forArena<Response>("arena-response", row.id) : []; }
  #findings(row: Row) {
    const packet = this.#packet(row);
    const responses = this.#responses(row);
    const reviews = this.#reviews(row).flatMap(({ report, author, id: submissionId, createdAt }) =>
      (report.findings ?? []).map((finding) => ({ ...finding, author, submissionId, createdAt })));
    return reviews.map((finding) => {
      const replies = responses.filter(({ findingId }) => finding.id === findingId);
      const related = reviews.filter((other) => other.id !== finding.id && other.author.participantId !== finding.author.participantId &&
        target(finding) && target(finding) === target(other));
      const evidence = verifyArenaFinding(finding, packet, replies.flatMap(({ evidenceIds }) => evidenceIds));
      return { ...finding, arenaId: row.id, stamp: row.stamp, evidence,
        agreement: reviewAgreement(finding, replies, evidence.status, related.some(({ severity }) => severity !== finding.severity)),
        related: related.map(({ id }) => id), withdrawn: replies.some(({ stance, author }) => stance === "withdraw" && author.participantId === finding.author.participantId) };
    });
  }

  respond(input: z.output<typeof arenaRespond>, actor: ReviewActor) {
    this.#requireFresh(this.#row(input.id));
    return this.#store.transaction(() => {
      const row = this.#row(input.id);
      const { slot, author } = this.#participant(row, input, actor);
      if (!row.revealedAt || row.status !== "cross-review" || !slot.submittedAt || slot.failure) throw new Error("Cross review is unavailable for this participant.");
      const finding = this.#reviews(row).flatMap(({ report, author }) => (report.findings ?? []).map(({ id }) => ({ id, author }))).find(({ id }) => id === input.findingId);
      if (!finding) throw new Error("Select a published finding in this session.");
      if (input.stance === "withdraw" && finding.author.participantId !== slot.id) throw new Error("Only the original author can withdraw a finding.");
      if (input.stance === "agree" && finding.author.participantId === slot.id) throw new Error("Agreement requires another participant.");
      const previous = this.#responses(row).filter(({ author, discussionRound }) => author.participantId === slot.id && discussionRound === row.discussionRound);
      if (previous.length >= 8 || previous.some(({ findingId }) => findingId === finding.id)) throw new Error("The response limit for this round was reached.");
      this.#validateRefs(this.#packet(row), input.evidenceIds);
      const { id: _id, revision: _revision, token: _token, ...reply } = input;
      const response = this.#store.insert<Response>("arena-response", { ...reply, arenaId: row.id, author, discussionRound: row.discussionRound });
      this.#store.update("arena", { ...row, participants: row.participants.map((p) => p.id === slot.id ? this.#bind(p, author) : p) }, row.revision);
      return { id: row.id, responseId: response.id, findingId: response.findingId };
    });
  }

  read(input: z.output<typeof arenaSession>, actor: ReviewActor) {
    const row = this.#row(input.id);
    const { slot } = this.#participant(row, input, actor);
    const fresh = this.#fresh(row);
    if (input.section === "overview") return { session: this.#public(row, fresh), participantId: slot.id };
    if (!fresh || row.status === "cancelled") throw new Error("Use an available current review session.");
    if (!row.revealedAt) throw new Error("Independent reports are sealed until publication.");
    if (input.section === "discussion") return { page: boundedPage(this.#responses(row), input.offset, input.limit) };
    if (input.section === "reports") return { stamp: row.stamp, page: boundedPage(this.#reviews(row).map(({ report, ...item }) =>
      ({ ...item, report: report.kind === "builder" ? report : { ...report, findings: report.findings.map(({ id }) => id) } })), input.offset, input.limit) };
    const findings = this.#findings(row);
    return input.section === "findings" ? { stamp: row.stamp, page: boundedPage(findings, input.offset, input.limit) } :
      { stamp: row.stamp, page: boundedPage(findings.map(({ id, evidence, agreement }) => ({ id, evidence, agreement })), input.offset, input.limit) };
  }

  snapshot(id: string) {
    const row = this.#row(id);
    const session = this.#public(row, this.#fresh(row));
    const packet = this.#packet(row);
    const findings = row.revealedAt ? this.#findings(row).map((item) => session.fresh ? item :
      ({ ...item, evidence: { ...item.evidence, recordedStatus: item.evidence.status, status: "stale" as const } })) : [];
    return { session, captured: packetPage(packet, "summary", 0, 12), findings,
      submissions: this.#reviews(row), responses: this.#responses(row), decisions: this.#store.forArena<Decision>("arena-decision", row.id),
      verification: row.revealedAt ? { requirements: packet.requirements, outcome: packet.outcome, evidence: packet.observed, coverage: packet.coverage,
        changes: packet.changes, limitations: packet.limitations, diffs: packet.diffs } : null };
  }

  verificationReview(id: string, access?: { input: ArenaAccess; actor: ReviewActor }) {
    const row = this.#row(id);
    if (access) {
      this.#participant(row, access.input, access.actor);
      if (!this.#fresh(row) || row.status === "cancelled") throw new Error("Use an available current review session.");
    }
    const revealed = Boolean(row.revealedAt);
    const current = this.#public(row, true);
    return {
      id, stamp: row.stamp, revealed, phase: current.status, participants: current.participants,
      findings: revealed ? this.#findings(row) : [], responses: revealed ? this.#responses(row) : [],
      unchecked: revealed ? this.#reviews(row).flatMap(({ author, report }) => report.kind === "reviewer" ?
        report.unchecked.map((text, index) => ({ participantId: author.participantId, index, text })) : []) : [],
      evidence: revealed ? this.#packet(row).observed : [],
      decisions: revealed ? this.#store.forArena<Decision>("arena-decision", row.id) : [],
    };
  }

  #decisionStatus(row: Row, action: ArenaDecision, note?: string): Phase {
    if (action === "cancel") return "cancelled";
    if (action === "reveal") {
      if (!initial(row.status) || !note) throw new Error("Give a reason for ending the independent review wait.");
      return "cross-review";
    }
    if (action === "verify") {
      if (row.status !== "cross-review") throw new Error("Publish the independent reports before reviewing evidence.");
      return "awaiting-user-decision";
    }
    if (row.status !== "awaiting-user-decision") throw new Error("Review the evidence before recording a decision.");
    if (action === "request-review") {
      if (row.discussionRound >= row.maxDiscussionRounds) throw new Error("The approved discussion limit has been reached.");
      return "cross-review";
    }
    if (action === "accept" || action === "accept-exception") {
      const packet = this.#packet(row);
      const findings = this.#findings(row);
      const needsException = packet.outcome !== "verified" || findings.some(({ evidence }) => !["contradicted", "resolved"].includes(evidence.status)) ||
        row.participants.some((p) => (p.role === "builder" || p.required) && !p.submittedAt);
      if (action === "accept" && needsException) throw new Error("Record an exception for incomplete verification, review coverage, or open findings.");
      if (action === "accept-exception" && !note) throw new Error("Describe the accepted exceptions.");
      return "completed";
    }
    return action === "request-revision" ? "revision-requested" : "awaiting-user-decision";
  }

  decide(input: z.output<typeof arenaDecision>) {
    const row = this.#version(input);
    if (terminal(row.status)) throw new Error("This session's decision history is closed.");
    if (input.action !== "cancel") this.#requireFresh(row);
    const status = this.#decisionStatus(row, input.action, input.note);
    return this.#store.transaction(() => {
      this.#version(input);
      const event = this.#event(row, input.action, { note: input.note });
      const saved = this.#store.update("arena", { ...row, status,
        revealedAt: input.action === "reveal" ? iso() : row.revealedAt, verifiedAt: input.action === "verify" ? iso() : row.verifiedAt,
        discussionRound: input.action === "request-review" ? row.discussionRound + 1 : row.discussionRound,
        endedAt: terminal(status) ? iso() : null }, row.revision);
      return { id: row.id, status, decisionId: event.id, version: saved.revision };
    });
  }

  userReview(input: z.output<typeof arenaReview>) {
    const row = this.#version(input);
    this.#requireFresh(row);
    if (!row.revealedAt || terminal(row.status) || !this.#findings(row).some(({ id }) => id === input.findingId)) throw new Error("Select a current published finding.");
    return this.#store.transaction(() => {
      this.#version(input);
      const result = this.#event(row, "user-review", { findingId: input.findingId, severity: input.severity, note: input.note });
      this.#store.update("arena", row, row.revision);
      return result;
    });
  }

  rotate(input: z.output<typeof arenaRotate>) {
    const row = this.#version(input);
    this.#requireFresh(row);
    const slot = row.participants.find(({ id }) => id === input.participantId);
    if (!slot || terminal(row.status) || slot.connections.length >= 6) throw new Error("This invitation cannot be renewed.");
    const token = issueToken();
    return this.#store.transaction(() => {
      this.#version(input);
      this.#event(row, "rotate-invite", { participantId: slot.id });
      this.#store.update("arena", { ...row, waitUntil: initial(row.status) ? Date.now() + row.waitMinutes * 60_000 : row.waitUntil,
        participants: row.participants.map((p) => p.id === slot.id ? { ...p, tokenHash: hashToken(token), connection: null, failure: undefined } : p) }, row.revision);
      return { participantId: slot.id, label: slot.label, role: slot.role, token };
    });
  }

  participantOutcome(input: z.output<typeof arenaParticipantOutcome>) {
    const row = this.#version(input);
    this.#requireFresh(row);
    const slot = row.participants.find(({ id }) => id === input.participantId);
    if (!slot || slot.submittedAt || !initial(row.status)) throw new Error("Select an unsubmitted participant.");
    return this.#store.transaction(() => {
      this.#version(input);
      const result = this.#event(row, "participant-outcome", { participantId: slot.id, note: input.note });
      this.#store.update("arena", { ...row, participants: row.participants.map((p) => p.id === slot.id ? { ...p, failure: { status: input.status, note: input.note } } : p) }, row.revision);
      return result;
    });
  }
}
