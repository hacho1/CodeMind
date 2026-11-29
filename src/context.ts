import { z } from "zod";
import { relatedTests } from "./guardian.ts";
import { architectureRuleApplies, architectureRules } from "./architecture.ts";
import { changesSince } from "./git-context.ts";
import { containsSecret, relativeFile } from "./project-store.ts";
import { inspectImpact } from "./queries.ts";
import { fileId, traceRelations, type SymbolNode } from "./relations.ts";
import type { Collaboration } from "./collaboration.ts";

const text = (size: number) => z.string().trim().min(1).max(size).refine((value) => !containsSecret(value), "Remove credentials from the query.");
export const contextInput = z.object({
  query: text(350).optional(),
  symbol: text(180).optional(),
  file: text(380).optional(),
  files: z.array(text(380)).max(12).optional(),
  symbols: z.array(text(450)).max(12).optional(),
  taskId: z.uuid().optional(),
  handoffId: z.uuid().optional(),
  includeCode: z.boolean().optional(),
  includeTests: z.boolean().optional(),
  includeMemory: z.boolean().optional(),
  maxFiles: z.number().int().min(1).max(30).optional(),
  maxSymbols: z.number().int().min(1).max(24).optional(),
  relationKinds: z.array(z.enum(["import", "re-export", "dynamic-import", "calls", "reference", "type-reference", "extends", "implements"])).min(1).max(8).optional(),
  depth: z.number().int().min(0).max(4).optional(),
  maxBytes: z.number().int().min(1024).max(24_000).optional(),
  offset: z.number().int().min(0).max(100_000).optional(),
  limit: z.number().int().min(1).max(30).optional(),
  expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

const location = z.object({ file: z.string(), line: z.number().int().positive() });
const contextItem = z.object({
  kind: z.enum(["source", "test", "rule", "memory", "change", "handoff", "task"]),
  name: z.string(), reason: z.string(), rank: z.number(),
  evidence: z.enum(["direct-request", "compiler", "name-match", "user-definition", "user-report", "agent-report", "git"]),
  location: location.optional(), snippet: z.string().optional(), snippetStart: z.number().int().positive().optional(),
  symbol: z.object({ id: z.string(), name: z.string(), kind: z.string() }).optional(),
  review: z.boolean().optional(),
});
export const contextOutput = z.object({
  index: z.object({ revision: z.number(), fingerprint: z.string(), current: z.literal(true), commit: z.string().nullable() }),
  items: z.array(contextItem), total: z.number(), offset: z.number(), nextOffset: z.number().nullable(),
  maxBytes: z.number(), bytes: z.number(),
  excluded: z.object({ duplicate: z.number(), outsideScope: z.number(), lowerRelevance: z.number(), contentOmitted: z.number(),
    deferred: z.number(), limited: z.number() }),
});

type ContextItem = z.output<typeof contextItem>;
type ContextResult = z.output<typeof contextOutput>;

function byteLength(value: ContextResult) {
  value.bytes = 0;
  let measured = Buffer.byteLength(JSON.stringify(value));
  while (measured !== value.bytes) {
    value.bytes = measured;
    measured = Buffer.byteLength(JSON.stringify(value));
  }
  return measured;
}

function parts(text: string) {
  return text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
}

export function relevantContext(
  service: Collaboration, input: z.output<typeof contextInput>, approvedTests: string[] = [],
): ContextResult {
  const view = service.current();
  const { index, git, revision } = view;
  const { project, graph, snapshot } = index;
  if (input.expectedFingerprint && input.expectedFingerprint !== snapshot.fingerprint) {
    throw new Error("The index changed. Request the first page against the new index.");
  }
  const handoff = input.handoffId ? service.handoff(input.handoffId, view) : undefined;
  const taskId = input.taskId ?? handoff?.handoff.taskId;
  const task = taskId ? service.task(taskId, view) : undefined;
  const maxBytes = input.maxBytes ?? 8500;
  const depth = input.depth ?? 2;
  const limit = input.limit ?? 16;
  const offset = input.offset ?? 0;
  const entries = new Map<string, ContextItem>();
  const excluded = { duplicate: 0, outsideScope: 0, lowerRelevance: 0, contentOmitted: 0, deferred: 0, limited: 0 };
  const kinds = input.relationKinds;
  const maxSymbols = input.maxSymbols ?? 10;
  const symbols = new Map(graph.symbols.map((node) => [node.id, node]));
  const fileSeeds = new Set<string>();
  const symbolSeeds = new Map<string, SymbolNode>();

  function add(id: string, item: ContextItem) {
    const current = entries.get(id);
    if (current) excluded.duplicate += 1;
    if (!current || current.rank < item.rank) entries.set(id, item);
  }

  function source(file: string, line: number, rank: number, reason: string, evidence: ContextItem["evidence"], declaration?: SymbolNode) {
    try { relativeFile(project.root, file); } catch { excluded.outsideScope += 1; return; }
    if (project.read(file) === undefined) { excluded.outsideScope += 1; return; }
    add("source:" + file, { kind: "source", name: file, location: { file, line }, rank, reason, evidence,
      ...(declaration ? { symbol: { id: declaration.id, name: declaration.qualifiedName, kind: declaration.kind } } : {}) });
  }

  for (const item of [...(input.files ?? []), ...(input.file ? [input.file] : []), ...(task?.task.files ?? [])]) {
    const file = relativeFile(project.root, item);
    if (fileSeeds.size >= 12) { excluded.lowerRelevance += 1; continue; }
    fileSeeds.add(file);
    source(file, 1, 115, "Requested file or explicit task target", "direct-request");
  }

  const exact = new Set([...(input.symbols ?? []), ...(task?.task.symbols ?? [])]);
  for (const node of graph.symbols) {
    if (exact.has(node.id) || (input.symbol && [node.name, node.qualifiedName].includes(input.symbol) && (!input.file || node.file === input.file))) {
      if (symbolSeeds.size >= maxSymbols) { excluded.limited += 1; continue; }
      symbolSeeds.set(node.id, node);
    }
  }
  if (input.symbol && !symbolSeeds.size) throw new Error("No indexed declaration matches the provided symbol and file.");
  if (!input.symbol && exact.size && !symbolSeeds.size) excluded.outsideScope += exact.size;
  const tokens = new Set(parts(input.query ?? task?.task.title ?? "").slice(0, 16));
  if (tokens.size > 0) {
    const matches = graph.symbols.map((node) => ({
      node,
      matches: [...new Set(parts(node.name + " " + node.file))].filter((part) => tokens.has(part)).length,
    })).filter(({ matches }) => matches > 0).sort((a, b) => b.matches - a.matches || a.node.id.localeCompare(b.node.id));
    const allowed = symbolSeeds.size || fileSeeds.size ? 2 : 4;
    for (const { node, matches: count } of matches.slice(0, allowed)) {
      source(node.file, node.line, 58 + 2 * count, "Name and path keyword match", "name-match");
      if (!input.symbol && !exact.size && !fileSeeds.size && symbolSeeds.size < maxSymbols) symbolSeeds.set(node.id, node);
    }
    excluded.lowerRelevance += Math.max(0, matches.length - allowed);
  }
  for (const node of symbolSeeds.values()) {
    const explicit = exact.has(node.id) || !!input.symbol;
    source(node.file, node.line, explicit ? 124 : 72,
      explicit ? "Requested declaration: " + node.qualifiedName : "Declaration selected by name match: " + node.qualifiedName,
      explicit ? "direct-request" : "name-match", node);
    const effect = inspectImpact(index, { symbol: node.name, file: node.file, line: node.line, depth, limit: 26 });
    for (const { file, references, relations } of effect.findings.direct) {
      if (kinds && !relations.some((kind) => kinds.some((wanted) => wanted === kind))) continue;
      source(file, references[0]?.line ?? 1, 102, "Compiler reference to " + node.qualifiedName, "compiler");
    }
    for (const { file, chain } of effect.indirect) {
      if (kinds && !chain.every(({ kind }) => kinds.some((wanted) => wanted === kind))) continue;
      source(file, chain[0]?.line ?? 1, 79 - chain.length * 3,
        "Resolved module chain to " + node.name + " (" + chain.length + " steps)", "compiler");
    }
    for (const { id, chain } of traceRelations(graph.relations, node.id, "out", depth, kinds).slice(0, 18)) {
      const neighbor = symbols.get(id);
      if (neighbor) source(neighbor.file, neighbor.line, 91 - chain.length * 4,
        "Compiler " + chain[0].kind + " relation from " + node.qualifiedName, "compiler");
    }
  }
  for (const file of fileSeeds) {
    for (const direction of ["in", "out"] as const) {
      for (const { id, chain } of traceRelations(graph.local, fileId(file), direction, depth, kinds).slice(0, 22)) {
        source(id.slice(5), direction === "in" ? chain[0].line : 1, 83 - chain.length * 4,
          "Resolved " + (direction === "in" ? "dependent" : "dependency") + " path for " + file, "compiler");
      }
    }
  }

  const sourceFiles = [...entries.values()].filter(({ kind }) => kind === "source").map(({ name }) => name);
  const tests = input.includeTests === false ? [] : relatedTests(index, sourceFiles.slice(0, 32), approvedTests);
  for (const test of tests.filter(({ related }) => related).slice(0, 12)) {
    add("test:" + test.file, {
      kind: "test", name: test.file, rank: 88, evidence: "compiler",
      reason: "Static test import matches " + test.evidence.slice(0, 3).join(", "),
    });
  }
  for (const rule of input.includeMemory === false ? [] : service.rules(view, 8)) {
    add("memory:" + rule.id, {
      kind: "rule", name: rule.title, rank: 112, evidence: rule.source,
      reason: "Explicit project rule or constraint", snippet: rule.body.slice(0, 320),
      review: rule.freshness.state === "review",
    });
  }
  for (const rule of architectureRules(project.root).rules.filter((item) => item.enabled &&
    sourceFiles.some((file) => architectureRuleApplies(item, file))).slice(0, 6)) {
    add("architecture:" + rule.id, {
      kind: "rule", name: rule.name, rank: 116, evidence: "user-definition",
      reason: "Applicable codemind.rules.json rule (" + rule.id + ")",
      snippet: JSON.stringify(rule).slice(0, 300),
    });
  }
  if (task) add("task:" + task.task.id, { kind: "task", name: task.task.title, rank: 118, evidence: "agent-report",
    reason: "Recorded task status " + task.task.status, snippet: task.task.remaining.slice(0, 3).join(" · ").slice(0, 320) });
  if (handoff) add("handoff:" + handoff.handoff.id, { kind: "handoff", name: handoff.handoff.title, rank: 117,
    evidence: "agent-report", reason: "Recorded handoff to " + handoff.handoff.to, snippet: handoff.handoff.next.slice(0, 320),
    review: handoff.freshness.state === "review" });
  if (tokens.size > 0 && input.includeMemory !== false) {
    const keyword = [...tokens].sort((a,b) => b.length-a.length)[0];
    for (const note of service.memory({ query: keyword, limit: 8 }, view).items) {
      if (note.kind === "rule" || note.kind === "constraint") continue;
      add("memory:" + note.id, {
        kind: "memory", name: note.title, rank: 46, reason: "Recorded note matches the request keyword",
        evidence: note.source, snippet: note.body.slice(0, 320), review: note.freshness.state === "review",
      });
    }
  }
  const changed = task?.changes.files ?? git.files;
  for (const file of changed.filter(({ path }) => sourceFiles.includes(path)).slice(0, 10)) {
    add("change:" + file.path, { kind: "change", name: file.path, reason: "Observed Git change " + file.status.trim(),
      rank: 64, evidence: "git" });
  }

  const chosenFiles = new Set<string>();
  const ordered = [...entries.values()].sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name)).filter((entry) => {
    if (entry.kind !== "source" && entry.kind !== "test") return true;
    if (chosenFiles.has(entry.name)) return true;
    if (chosenFiles.size >= (input.maxFiles ?? 30)) { excluded.limited += 1; return false; }
    chosenFiles.add(entry.name);
    return true;
  });
  const result: ContextResult = {
    index: { revision, fingerprint: snapshot.fingerprint, current: true, commit: git.commit },
    items: [], total: ordered.length, offset, nextOffset: null, maxBytes, bytes: 0, excluded,
  };
  let cursor = Math.min(offset, ordered.length);
  while (cursor < ordered.length && result.items.length < limit) {
    const candidate = { ...ordered[cursor] };
    if (input.includeCode && candidate.kind === "source" && candidate.location) {
      const line = Math.max(1, candidate.location.line - 2);
      const lines = project.read(candidate.location.file)?.split(/\r?\n/).slice(line - 1, line + 6);
      if (lines?.length && !containsSecret(lines.join("\n"))) {
        candidate.snippet = lines.map((value) => value.slice(0, 180)).join("\n");
        candidate.snippetStart = line;
      } else if (lines?.length) excluded.contentOmitted += 1;
    }
    result.items.push(candidate);
    result.nextOffset = cursor + 1 < ordered.length ? cursor + 1 : null;
    excluded.deferred = ordered.length - cursor - 1;
    if (byteLength(result) > maxBytes && candidate.snippet) {
      delete candidate.snippet;
      delete candidate.snippetStart;
      excluded.contentOmitted += 1;
    }
    if (byteLength(result) > maxBytes) {
      result.items.pop();
      break;
    }
    cursor += 1;
  }
  result.nextOffset = cursor < ordered.length ? cursor : null;
  excluded.deferred = ordered.length - cursor;
  byteLength(result);
  if (result.bytes > maxBytes || (result.nextOffset === offset && result.items.length === 0)) {
    throw new Error("Context entry exceeds the selected budget. Increase maxBytes or narrow the request.");
  }
  return result;
}
