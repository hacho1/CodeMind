import { z } from "zod";
import { baseline, testEvidenceCurrent, type verify } from "./guardian.ts";
import { changesSince, gitContext, type GitContext } from "./git-context.ts";
import { canonical } from "./project.ts";
import { cleanText, containsSecret, ProjectStore, relativeFile, type Stored } from "./project-store.ts";
import { readState } from "./state.ts";
import type { IndexState, Workspace } from "./workspace.ts";
import { measured } from "./performance.ts";

export const agentName = z.enum(["codex", "claude-code", "antigravity", "human", "unknown"]);
export const memoryKind = z.enum(["purpose", "rule", "decision", "feature", "constraint", "issue", "change", "test", "next"]);
export const taskStatus = z.enum(["planned", "in_progress", "blocked", "ready_for_handoff", "awaiting_verification", "completed", "cancelled"]);
export type AgentName = z.output<typeof agentName>;
export type Actor = { channel: "dashboard" | "mcp"; label: string; session?: string };

export function agentForClient(client?: string): AgentName {
  const name = client?.toLowerCase() ?? "";
  if (/antigravity|^agy(?:$|[- ])/i.test(name)) return "antigravity";
  if (name.includes("claude")) return "claude-code";
  if (name.includes("codex")) return "codex";
  return "unknown";
}

const safeText = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => !containsSecret(value), "Credentials cannot be included in project records.");
const key = z.uuid();
const revision = z.number().int().positive();
const targetFields = { files: z.array(safeText(380)).max(32).optional(), symbols: z.array(safeText(450)).max(32).optional() };
const checklist = z.array(safeText(240)).max(24);
export const recordMemoryInput = z.object({
  kind: memoryKind, title: safeText(140), body: safeText(1800), ...targetFields,
  id: key.optional(), revision: revision.optional(), attachGuardian: z.boolean().optional(),
}).strict().refine(({ id, revision }) => !!id === !!revision, "Updates require a record ID and revision.");

export const startTaskInput = z.object({
  title: safeText(140), request: safeText(1800), goal: safeText(900), owner: agentName.optional(),
  impact: safeText(700).optional(), remaining: checklist.optional(), ...targetFields,
}).strict();

export const progressInput = z.object({
  id: key, revision, status: taskStatus.exclude(["completed"]).optional(), completed: checklist.optional(),
  remaining: checklist.optional(), risks: checklist.optional(), note: safeText(500).optional(), ...targetFields,
}).strict();

export const finishInput = z.object({ id: key, revision }).strict();
export const handoffInput = z.object({
  taskId: key, revision, to: agentName.exclude(["unknown"]), next: safeText(750).optional(), sameAgent: z.boolean().optional(),
}).strict();
export const acceptInput = z.object({ id: key, revision }).strict();
export const idInput = z.object({ id: key }).strict();
export const conflictInput = z.object({ taskId: key.optional(), ...targetFields }).strict();
export const paging = { offset: z.number().int().min(0).max(100_000).optional(), limit: z.number().int().min(1).max(30).optional() };
export const memoryQuery = z.object({ query: z.string().trim().max(200).optional(), kind: memoryKind.optional(), ...paging }).strict();
export const taskQuery = z.object({
  status: z.union([taskStatus, z.literal("active")]).optional(), ...paging,
}).strict();
export const handoffQuery = z.object({ status: z.enum(["ready", "accepted"]).optional(), ...paging }).strict();
export const changeQuery = z.object({ taskId: key.optional() }).strict();

type Targets = { files: string[]; symbols: string[] };
type Stamp = { commit: string | null; branch: string | null; fingerprint: string; indexRevision?: number; hashes: Record<string, string | null> };
type ProgressEvent = { at: string; actor: Actor; note: string };
type Evidence = {
  source: "change-guardian"; at: string; commit: string | null; fingerprint: string;
  passed: boolean; typeErrors: number; testExitCode: number | null; testsRun: boolean;
  coversTargets: boolean; testFingerprints?: Record<string, string>;
};
type Memory = Targets & {
  kind: z.output<typeof memoryKind>; title: string; body: string; author: Actor;
  lastAuthor: Actor; source: "user-definition" | "user-report" | "agent-report"; stamp: Stamp;
  verification?: Evidence | null;
};
type Task = Targets & {
  title: string; request: string; goal: string; owner: AgentName; status: z.output<typeof taskStatus>;
  author: Actor; impact: string; baseline: GitContext; stamp: Stamp;
  completed: string[]; remaining: string[]; risks: string[]; history: ProgressEvent[]; verification: Evidence | null;
};
type Handoff = Targets & {
  taskId: string; taskRevision: number; title: string; goal: string; request: string;
  from: AgentName; to: AgentName; author: Actor; status: "ready" | "accepted"; stamp: Stamp;
  completed: string[]; remaining: string[]; risks: string[]; next: string;
  rules: { id: string; title: string; body: string }[]; changes: ReturnType<typeof changesSince>;
  verification: Evidence | null; unchecked: string[]; acceptedBy?: Actor; acceptedAt?: string;
};

const transitions: Record<Task["status"], Task["status"][]> = {
  planned: ["in_progress", "blocked", "cancelled"],
  in_progress: ["blocked", "ready_for_handoff", "awaiting_verification", "cancelled"],
  blocked: ["in_progress", "ready_for_handoff", "cancelled"],
  ready_for_handoff: ["in_progress", "blocked", "awaiting_verification", "cancelled"],
  awaiting_verification: ["in_progress", "blocked", "ready_for_handoff", "cancelled"],
  completed: [],
  cancelled: [],
};

function event(actor: Actor, note: string): ProgressEvent {
  return { at: new Date().toISOString(), actor, note };
}
const unique = (values: string[]) => [...new Set(values)];
const active = (status: Task["status"]) => status !== "completed" && status !== "cancelled";

function toTargets(index: IndexState, input: Partial<Targets>) {
  const files = (input.files ?? []).map((file) => relativeFile(index.project.root, file));
  const symbols = (input.symbols ?? []).map(cleanText);
  for (const id of symbols) {
    const match = index.graph.symbols.find((symbol) => symbol.id === id);
    if (!match) throw new Error("Use indexed symbol IDs from search_symbols.");
    files.push(relativeFile(index.project.root, match.file));
  }
  if (new Set(files).size > 32) throw new Error("Choose up to 32 distinct target files.");
  return { files: unique(files), symbols: unique(symbols) };
}

function stamp(index: IndexState, git: GitContext, files: string[], revision: number): Stamp {
  return {
    commit: git.commit, branch: git.branch, fingerprint: index.snapshot.fingerprint, indexRevision: revision,
    hashes: Object.fromEntries(files.map((file) => [file, index.snapshot.files[file]?.hash ?? null])),
  };
}

function freshness(saved: Stamp, index: IndexState, git: GitContext, symbols: string[]) {
  const changed = Object.entries(saved.hashes).filter(([path, hash]) => (index.snapshot.files[path]?.hash ?? null) !== hash).map(([path]) => path);
  const missingSymbols = symbols.filter((id) => !index.graph.symbols.some((symbol) => symbol.id === id));
  const gitChanged = saved.commit !== git.commit || saved.branch !== git.branch;
  const review = changed.length > 0 || missingSymbols.length > 0 || gitChanged ||
    (Object.keys(saved.hashes).length === 0 && saved.fingerprint !== index.snapshot.fingerprint);
  return { state: review ? "review" as const : "current" as const, changed, missingSymbols, gitChanged };
}

function guardianEvidence(index: IndexState, git: GitContext, files: string[], notBefore?: string): Evidence | null {
  const report = readState<Awaited<ReturnType<typeof verify>>>(index.project.root, "validation.json", index.snapshot.scopeKey);
  const reference = baseline(index.project.root, index.snapshot.scopeKey);
  if (!report || !reference || report.baselineAt !== reference.snapshot.capturedAt ||
    (notBefore && report.at < notBefore) || report.fingerprint !== index.snapshot.fingerprint || !report.current) return null;
  const testFingerprints = report.tests?.fingerprints;
  if (report.tests && (!testFingerprints || !testEvidenceCurrent(index.project.root, testFingerprints))) return null;
  const changedFiles = new Set(report.changes.files.items.flatMap(({ path, from }) => from ? [path, from] : [path]));
  const coversTargets = files.length > 0 && files.some((file) => changedFiles.has(file));
  return {
    source: "change-guardian", at: report.at, commit: git.commit, fingerprint: index.snapshot.fingerprint,
    passed: report.compiler.passed && report.tests?.passed === true,
    typeErrors: report.compiler.errorCount, testExitCode: report.tests?.exitCode ?? null,
    testsRun: !!report.tests, coversTargets, testFingerprints,
  };
}

function evidenceCurrent(evidence: Evidence | null | undefined, index: IndexState, git: GitContext) {
  return !!evidence && evidence.fingerprint === index.snapshot.fingerprint && evidence.commit === git.commit &&
    (!evidence.testsRun || (!!evidence.testFingerprints && testEvidenceCurrent(index.project.root, evidence.testFingerprints)));
}

function taskView(row: Stored<Task>, index?: IndexState, git?: GitContext) {
  const { baseline, stamp: saved, ...data } = row;
  return {
    ...data, baseline: { commit: baseline.commit, branch: baseline.branch, preexistingCount: baseline.files.length },
    verificationCurrent: !!row.verification?.passed && row.verification.coversTargets && !!index && !!git && evidenceCurrent(row.verification, index, git),
    freshness: index && git ? freshness(saved, index, git, row.symbols) : null,
  };
}

export class Collaboration {
  readonly #workspace: Workspace;
  #store?: ProjectStore;
  constructor(workspace: Workspace) { this.#workspace = workspace; }
  get store() { return this.#store ??= new ProjectStore(this.#workspace.root); }
  close() { this.#store?.close(); }
  current() {
    return this.#view(this.#workspace.refresh());
  }
  async query() { return this.#view(await this.#workspace.query()); }
  #view(index: IndexState) {
    return { index, git: measured("gitStatus", () => gitContext(index)), revision: this.#workspace.status.revision };
  }

  memory(input: z.output<typeof memoryQuery>, view = this.current()) {
    const rows = this.store.list<Memory>("memory", { ...input, filter: input.kind });
    return { ...rows, items: rows.items.map((row) => ({ ...row, verification: row.verification ?? null,
      verificationCurrent: evidenceCurrent(row.verification, view.index, view.git), freshness: freshness(row.stamp, view.index, view.git, row.symbols) })) };
  }

  rules(view = this.current(), limit = 12) {
    const rules = this.memory({ kind: "rule", limit }, view).items;
    const constraints = this.memory({ kind: "constraint", limit }, view).items;
    return [...rules, ...constraints].slice(0, limit);
  }

  recordMemory(input: z.output<typeof recordMemoryInput>, actor: Actor) {
    if (actor.channel === "mcp" && input.kind !== "decision") throw new Error("MCP may only record agent-reported decisions.");
    const view = this.current();
    const targets = toTargets(view.index, input);
    if (input.attachGuardian && (actor.channel !== "dashboard" || input.kind !== "test")) {
      throw new Error("Only dashboard test records can attach Guardian results.");
    }
    const attached = input.attachGuardian ? guardianEvidence(view.index, view.git, targets.files) : null;
    if (input.attachGuardian && !attached) throw new Error("Run Guardian against the current project before attaching results.");
    return this.store.transaction(() => {
      const existing = input.id ? this.store.get<Memory>("memory", input.id) : null;
      if (existing && actor.channel === "mcp") throw new Error("MCP decisions are append-only.");
      const verification = input.kind === "test" ? attached ?? existing?.verification ?? null : null;
      const entry: Memory = {
        ...targets, kind: input.kind, title: input.title, body: input.body,
        author: existing?.author ?? actor, lastAuthor: actor,
        source: actor.channel === "mcp" ? "agent-report" :
          ["rule", "purpose", "constraint"].includes(input.kind) ? "user-definition" : "user-report",
        stamp: stamp(view.index, view.git, targets.files, view.revision), verification,
      };
      const row = existing ? this.store.update<Memory>("memory", { ...existing, ...entry }, input.revision!) : this.store.insert("memory", entry);
      return { ...row, verification, verificationCurrent: evidenceCurrent(verification, view.index, view.git),
        freshness: freshness(row.stamp, view.index, view.git, row.symbols) };
    });
  }

  start(input: z.output<typeof startTaskInput>, actor: Actor) {
    const view = this.current();
    const targets = toTargets(view.index, input);
    const row = this.store.insert<Task>("task", {
      ...targets, title: input.title, request: input.request, goal: input.goal, impact: input.impact ?? "",
      owner: input.owner ?? (actor.channel === "mcp" ? agentForClient(actor.label) : "human"),
      status: "planned", author: actor, baseline: view.git, stamp: stamp(view.index, view.git, targets.files, view.revision),
      completed: [], remaining: input.remaining ?? [], risks: [], history: [event(actor, "Task created")], verification: null,
    });
    return taskView(row, view.index, view.git);
  }

  tasks(input: z.output<typeof taskQuery>, view = this.current()) {
    const rows = this.store.list<Task>("task", { ...input, filter: input.status });
    return { ...rows, items: rows.items.map((row) => taskView(row, view.index, view.git)) };
  }

  task(id: string, view = this.current()) {
    const row = this.store.get<Task>("task", id);
    return {
      task: taskView(row, view.index, view.git), changes: changesSince(view.index, row.baseline, view.git),
      index: { revision: view.revision, fingerprint: view.index.snapshot.fingerprint },
    };
  }

  progress(input: z.output<typeof progressInput>, actor: Actor) {
    const view = this.current();
    return this.store.transaction(() => {
      const old = this.store.get<Task>("task", input.id);
      const status = input.status ?? old.status;
      if (!active(old.status) || (status !== old.status && !transitions[old.status].includes(status))) {
        throw new Error("This task status transition is not allowed.");
      }
      let set: Partial<Targets & { stamp: Stamp }> = {};
      if (input.files !== undefined || input.symbols !== undefined) {
        const targets = toTargets(view.index, { files: input.files ?? old.files, symbols: input.symbols ?? [] });
        set = { ...targets, symbols: input.symbols === undefined ? old.symbols : targets.symbols,
          stamp: stamp(view.index, view.git, targets.files, view.revision) };
      }
      const completed = unique([...old.completed, ...(input.completed ?? [])]);
      if (completed.length > 24) throw new Error("A task can hold up to 24 completed steps.");
      const row = this.store.update<Task>("task", {
        ...old, ...set, status, completed,
        remaining: (input.remaining ?? old.remaining).filter((step) => !completed.includes(step)),
        risks: input.risks ?? old.risks,
        history: [...old.history, event(actor, input.note ?? "Task progress recorded")].slice(-24),
        verification: null,
      }, input.revision);
      return taskView(row, view.index, view.git);
    });
  }

  finish(input: z.output<typeof finishInput>, actor: Actor) {
    const view = this.current();
    return this.store.transaction(() => {
      const old = this.store.get<Task>("task", input.id);
      if (!active(old.status) || old.status === "planned") throw new Error("Start the task before requesting completion.");
      const verification = guardianEvidence(view.index, view.git, old.files, old.createdAt);
      const status = !old.remaining.length && verification?.passed && verification.coversTargets ? "completed" : "awaiting_verification";
      const row = this.store.update<Task>("task", {
        ...old, status, verification, history: [...old.history, event(actor, "Completion requested")].slice(-24),
      }, input.revision);
      return taskView(row, view.index, view.git);
    });
  }

  handoffs(input: z.output<typeof handoffQuery>) {
    const rows = this.store.list<Handoff>("handoff", { ...input, filter: input.status });
    return { ...rows, items: rows.items.map(({ id, title, from, to, status, taskId, updatedAt, revision }) =>
      ({ id, title, from, to, status, taskId, updatedAt, revision })) };
  }

  createHandoff(input: z.output<typeof handoffInput>, actor: Actor) {
    const view = this.current();
    const rules = this.rules(view, 6).map(({ id, title, body }) => ({ id, title, body: body.slice(0, 250) }));
    return this.store.transaction(() => {
      const old = this.store.get<Task>("task", input.taskId);
      if (!active(old.status) || old.status === "planned") throw new Error("Only an active started task can be handed off.");
      if (old.owner === input.to && !(input.sameAgent && actor.channel === "mcp" && actor.session && agentForClient(actor.label) === input.to)) {
        throw new Error("Choose a different recipient or request an independent MCP session with sameAgent.");
      }
      const task = this.store.update<Task>("task", {
        ...old, status: "ready_for_handoff", history: [...old.history, event(actor, "Handoff prepared")].slice(-24),
      }, input.revision);
      return this.store.insert<Handoff>("handoff", {
        taskId: task.id, taskRevision: task.revision, title: task.title, goal: task.goal, request: task.request,
        files: task.files, symbols: task.symbols, from: task.owner, to: input.to, author: actor, status: "ready",
        stamp: stamp(view.index, view.git, task.files, view.revision), completed: task.completed, remaining: task.remaining, risks: task.risks,
        next: input.next ?? task.remaining[0] ?? "Review the current code and run the approved checks.",
        rules, changes: changesSince(view.index, task.baseline, view.git),
        verification: guardianEvidence(view.index, view.git, task.files, task.createdAt),
        unchecked: ["Runtime behavior outside Guardian tests", ...(!view.git.available ? ["Git working tree unavailable"] : [])],
      });
    });
  }

  handoff(id: string, view = this.current()) {
    const row = this.store.get<Handoff>("handoff", id);
    const task = this.store.get<Task>("task", row.taskId);
    return {
      handoff: row, freshness: freshness(row.stamp, view.index, view.git, row.symbols),
      verificationCurrent: evidenceCurrent(row.verification, view.index, view.git),
      taskRevisionChanged: (row.taskRevision + Number(row.status === "accepted")) !== task.revision,
      current: { commit: view.git.commit, branch: view.git.branch, indexRevision: view.revision, fingerprint: view.index.snapshot.fingerprint },
    };
  }

  accept(input: z.output<typeof acceptInput>, actor: Actor) {
    const view = this.current();
    return this.store.transaction(() => {
      const row = this.store.get<Handoff>("handoff", input.id);
      if (row.status !== "ready") throw new Error("This handoff was already accepted.");
      if (actor.channel === "mcp" && agentForClient(actor.label) !== row.to) throw new Error("This handoff is addressed to another agent.");
      if (row.from === row.to && (actor.channel !== "mcp" || !actor.session || !row.author.session || actor.session === row.author.session)) {
        throw new Error("A separate MCP session must accept this handoff.");
      }
      const old = this.store.get<Task>("task", row.taskId);
      if (old.status !== "ready_for_handoff" || old.revision !== row.taskRevision) {
        throw new Error("The task changed after handoff. Prepare a fresh packet.");
      }
      const task = this.store.update<Task>("task", {
        ...old, owner: row.to, status: "in_progress",
        history: [...old.history, event(actor, "Handoff accepted")].slice(-24),
      }, row.taskRevision);
      const handoff = this.store.update<Handoff>("handoff", {
        ...row, status: "accepted", acceptedBy: actor, acceptedAt: new Date().toISOString(),
      }, input.revision);
      return {
        handoff, task: taskView(task, view.index, view.git), freshness: freshness(row.stamp, view.index, view.git, row.symbols),
      };
    });
  }

  conflicts(input: z.output<typeof conflictInput>, view = this.current()) {
    const task = input.taskId ? this.store.get<Task>("task", input.taskId) : null;
    const targets = toTargets(view.index, {
      files: input.files ?? task?.files ?? [],
      symbols: input.symbols ?? task?.symbols.filter((id) => view.index.graph.symbols.some((symbol) => symbol.id === id)) ?? [],
    });
    const fileNames = new Set(targets.files.map(canonical));
    const symbols = new Set(targets.symbols);
    const others = this.store.list<Task>("task", { filter: "active", limit: 100 });
    const overlap = others.items.filter((record) => record.id !== task?.id).flatMap((record) => {
      const files = record.files.filter((file) => fileNames.has(canonical(file)));
      const matches = record.symbols.filter((id) => symbols.has(id));
      return files.length || matches.length ? [{ taskId: record.id, title: record.title, owner: record.owner, files, symbols: matches }] : [];
    });
    return {
      overlap, actualGitConflicts: view.git.conflicts,
      workingChangesAtRisk: view.git.files.filter(({ path }) => fileNames.has(canonical(path))).map(({ path, status }) => ({ path, status })),
      baselineChanged: !!task && (task.baseline.commit !== view.git.commit || task.baseline.branch !== view.git.branch),
      staleMemory: this.rules(view).filter(({ freshness }) => freshness.state === "review").map(({ id, title }) => ({ id, title })),
      gitAvailable: view.git.available, scannedTasks: others.items.length, truncated: others.nextOffset !== null || view.git.truncated,
    };
  }
}
