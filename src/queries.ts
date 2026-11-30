import { basename, posix } from "node:path";
import { analyzeProjectImpact, type ImpactQuery } from "./impact.ts";
import { rankImpact } from "./impact-ranking.ts";
import { endpoints, fileId, matchesRelation, traceRelations, type CodeGraph, type Relation, type SymbolNode } from "./relations.ts";
import { checkProject } from "./project.ts";
import { containsSecret } from "./project-store.ts";
import { compactChanges, type IndexState, type IndexStatus, type Workspace } from "./workspace.ts";

export type Page = { offset?: number; limit?: number };
type Scope = Page & { query?: string; folder?: string; kind?: string };
export const publicSymbol = ({ hash: _hash, signature: _signature, ...symbol }: SymbolNode) => symbol;

export function page<T>(items: T[], { offset = 0, limit = 20 }: Page = {}) {
  return { total: items.length, offset, limit, items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null };
}

export function overview(index: IndexState, status: IndexStatus) {
  const fileNames = index.project.sourceNames;
  const folders = new Map<string, number>();
  const relationTypes: Record<string, number> = {};
  for (const file of fileNames) {
    const folder = posix.dirname(file);
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  for (const { kind } of index.graph.relations) relationTypes[kind] = (relationTypes[kind] ?? 0) + 1;
  const production = new Map<string, Set<string>>();
  for (const { specifier, file } of index.graph.external) {
    const fragments = specifier.split("/");
    const name = fragments[0]?.startsWith("@") ? fragments.slice(0, 2).join("/") : fragments[0];
    const locations = production.get(name) ?? new Set<string>();
    locations.add(file);
    production.set(name, locations);
  }
  return {
    name: basename(index.project.root),
    index: status,
    fileCount: fileNames.length,
    symbolCount: index.graph.symbols.length,
    relationCount: index.graph.relations.length,
    relationTypes,
    folders: [...folders].sort(([a], [b]) => a.localeCompare(b)).map(([folder, files]) => ({ folder, files })),
    packages: [...production].sort(([a], [b]) => a.localeCompare(b)).map(([name, refs]) => ({ name, files: [...refs].slice(0, 12), total: refs.size })),
    cycles: { total: index.graph.cycles.length, items: index.graph.cycles.slice(0, 15) },
    unusedCandidates: { total: index.graph.unused.length, items: index.graph.unused.slice(0, 12).map(publicSymbol) },
    uncertain: { total: index.graph.uncertain.length, items: index.graph.uncertain.slice(0, 15) },
  };
}

function inFolder(file: string, folder?: string) {
  return !folder || (folder === "." ? !file.includes("/") : file.startsWith(folder + "/"));
}

export function searchSymbols(index: IndexState, scope: Scope) {
  const query = scope.query?.toLowerCase() ?? "";
  const names = indexedNames(index.graph);
  const exact: SymbolNode[] = [];
  const other: SymbolNode[] = [];
  for (const { symbol, name, match } of names.entries) {
    if (!inFolder(symbol.file, scope.folder) || scope.kind && scope.kind !== symbol.kind || !match.includes(query)) continue;
    (name === query ? exact : other).push(symbol);
  }
  const result = page(exact.concat(other), scope);
  return { ...result, items: result.items.map(publicSymbol) };
}

const namesCache = new WeakMap<CodeGraph, { entries: { symbol: SymbolNode; name: string; match: string }[]; byId: Map<string, SymbolNode> }>();
function indexedNames(graph: CodeGraph) {
  const cached = namesCache.get(graph);
  if (cached) return cached;
  const result = { entries: graph.symbols.map((symbol) => ({ symbol, name: symbol.name.toLowerCase(),
    match: (symbol.qualifiedName + "\0" + symbol.file).toLowerCase() })), byId: new Map(graph.symbols.map((symbol) => [symbol.id, symbol])) };
  namesCache.set(graph, result);
  return result;
}

export function nodeDetails(index: IndexState, id: string, includeCode = false, startLine?: number) {
  const symbol = indexedNames(index.graph).byId.get(id);
  const file = symbol?.file ?? (id.startsWith("file:") ? id.slice(5) : id);
  const source = index.project.read(file);
  if (source === undefined || (!symbol && id.startsWith("symbol:"))) throw new Error("Select an indexed file or symbol ID.");
  const result = symbol ? publicSymbol(symbol) : {
    id: fileId(file), name: posix.basename(file), qualifiedName: file, kind: "File", file, line: 1, column: 1,
  };
  const first = startLine ?? Math.max(1, result.line - 2);
  const lines = includeCode ? source.split(/\r?\n/) : [];
  return {
    ...result,
    ...(!includeCode ? {} : {
      preview: {
        startLine: first,
        lineCount: lines.length,
        lines: lines.slice(first - 1, first + 23).map((line) => containsSecret(line) ? "[credential omitted]" : line.slice(0, 260)),
      },
    }),
  };
}

export function dependencies(
  index: IndexState, query: Page & { id: string; depth?: number; kind?: string }, direction: "in" | "out",
) {
  const node = nodeDetails(index, query.id);
  const edges = node.id.startsWith("file:") && !query.kind ? index.graph.local : index.graph.relations;
  return { id: node.id, direction, ...page(traceRelations(edges, node.id, direction, query.depth ?? 2, query.kind), query) };
}

export function inspectImpact(index: IndexState, query: ImpactQuery, withRanking = true) {
  const full = analyzeProjectImpact(index.project, withRanking ? { ...query, offset: 0, limit: Infinity } : query, index.graph.local, index.graph);
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 40;
  const result = withRanking ? { ...full, offset, limit, direct: full.direct.slice(offset, offset + limit),
    indirect: full.indirect.slice(offset, offset + limit) } : full;
  const target = index.graph.symbols.find((node) => node.file === result.target.file && node.name === result.target.symbol &&
    node.line === result.target.line && node.column === result.target.column);
  const chain = target ? traceRelations(index.graph.relations, target.id, "in", query.depth ?? 3) : [];
  const related = new Map(chain.flatMap(({ id, chain }) => {
    const symbol = indexedNames(index.graph).byId.get(id);
    return symbol ? [[symbol.file, { symbol: symbol.qualifiedName, chain }] as const] : [];
  }));
  const edges = target ? endpoints(index.graph.relations).in.get(target.id) ?? [] : [];
  const relevant = new Set([full.target.file, ...full.direct.map(({ file }) => file), ...full.indirect.map(({ file }) => file)]);
  const errors = query.includeDiagnostics ? checkProject(index.project, Infinity).diagnostics
    .filter(({ category, location }) => category === "error" && location && relevant.has(location.file)) : [];
  return { ...result, relatedSymbols: page(chain.filter(({ id }) => id.startsWith("symbol:")), query),
    index: { fingerprint: index.snapshot.fingerprint, branch: index.snapshot.branch, commit: index.snapshot.commit ?? null },
    ...(withRanking ? { ranking: rankImpact(index, full, query, edges, errors.flatMap(({ location }) => location ? [location] : [])) } : {}),
    findings: {
      diagnosticsChecked: query.includeDiagnostics === true,
      confirmedErrors: errors.slice(0, 20),
      direct: result.direct.map((item) => ({ ...item, relations: [...new Set(edges.filter(({ file }) => file === item.file)
        .map(({ kind, use }) => use === "type" ? "type-reference" : kind))] })),
      indirect: result.indirect.filter(({ file }) => related.has(file)).map((item) => ({ ...item, ...related.get(item.file) })),
      potential: result.indirect.filter(({ file }) => !related.has(file)),
      unknown: index.graph.uncertain.filter(({ file }) => relevant.has(file)).slice(0, 20),
    } };
}

export function changedFiles(workspace: Workspace, query: Page) {
  return {
    ...page([...workspace.changes].reverse().flatMap((batch) =>
      batch.changes.files.map((change) => ({ ...change, at: batch.at, revision: batch.revision, author: batch.author }))), query),
    branches: [...workspace.changes].reverse().filter(({ changes }) => changes.branchChanged)
      .map(({ revision, previousBranch, branch, at }) => ({ revision, previousBranch, branch, at })),
  };
}

export function liveHistory(workspace: Workspace) {
  return [...workspace.changes].reverse().map(({ at, author, revision, previousBranch, branch, changes }) => ({
    at, author, revision, previousBranch, branch, changes: compactChanges(changes, 0, 40),
  }));
}

export function graphView(index: IndexState, selection: { mode: "files" | "symbols"; id?: string; query?: string; folder?: string;
  depth?: number; kind?: string; only?: string[]; offset?: number }) {
  const query = selection.query?.toLowerCase() ?? "";
  const restrict = selection.only && new Set(selection.only);
  const matches = (node: { file: string; qualifiedName: string }) =>
    (!restrict || restrict.has(node.file)) && inFolder(node.file, selection.folder) &&
    [node.file, node.qualifiedName].some((value) => value.toLowerCase().includes(query));
  const all = selection.mode === "symbols" ? index.graph.symbols.map(publicSymbol) :
    index.project.sourceNames.map((file) => ({
      id: fileId(file), name: posix.basename(file), qualifiedName: file, file, kind: "File", line: 1, column: 1,
    }));
  const lookup = new Map(all.map((node) => [node.id, node]));
  const scoped = all.filter(matches);
  const selected = selection.id ? lookup.get(selection.id) : undefined;
  const focus = selected && matches(selected) ? selected : scoped[selection.offset ?? 0];
  const relations = selection.mode === "files" ? index.graph.local : index.graph.relations;
  const nearby = endpoints(relations);
  const nodes = new Set<string>();
  if (focus) {
    nodes.add(focus.id);
    const queue = [{ id: focus.id, depth: 0 }];
    for (let at = 0; at < queue.length && nodes.size < 13; at++) {
      const step = queue[at];
      if (step.depth >= (selection.depth ?? 1)) continue;
      for (const edge of [...nearby.in.get(step.id) ?? [], ...nearby.out.get(step.id) ?? []]) {
        if (!matchesRelation(edge, selection.kind)) continue;
        const other = edge.from === step.id ? edge.to : edge.from;
        const node = lookup.get(other);
        if (!node || !matches(node) || nodes.has(other)) continue;
        nodes.add(other);
        queue.push({ id: other, depth: step.depth + 1 });
        if (nodes.size >= 13) break;
      }
    }
  }
  for (const node of scoped.slice(selection.offset ?? 0)) {
    if (nodes.size >= 13) break;
    nodes.add(node.id);
  }
  const links = new Map<string, Relation>();
  for (const node of nodes) {
    for (const edge of nearby.out.get(node) ?? []) {
      if (nodes.has(edge.to) && matchesRelation(edge, selection.kind)) links.set(JSON.stringify([edge.from, edge.to, edge.kind]), edge);
    }
  }
  return {
    selected: focus?.id ?? null,
    total: scoped.length,
    offset: selection.offset ?? 0, nextOffset: (selection.offset ?? 0) + 13 < scoped.length ? (selection.offset ?? 0) + 13 : null,
    nodes: [...nodes].flatMap((id) => lookup.get(id) ?? []),
    edges: [...links.values()].slice(0, 100),
  };
}
