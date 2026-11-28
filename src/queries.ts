import { basename, posix } from "node:path";
import { analyzeProjectImpact, type ImpactQuery } from "./impact.ts";
import { fileId, traceRelations, type Relation, type SymbolNode } from "./relations.ts";
import { compactChanges, type IndexState, type IndexStatus, type Workspace } from "./workspace.ts";

export type Page = { offset?: number; limit?: number };
type Scope = Page & { query?: string; folder?: string; kind?: string };
export const publicSymbol = ({ hash: _hash, ...symbol }: SymbolNode) => symbol;

export function page<T>(items: T[], { offset = 0, limit = 20 }: Page = {}) {
  return { total: items.length, offset, limit, items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null };
}

export function overview(index: IndexState, status: IndexStatus) {
  const fileNames = [...index.project.sources.keys()];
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
  return page(index.graph.symbols
    .filter((symbol) => inFolder(symbol.file, scope.folder) && (!scope.kind || scope.kind === symbol.kind) &&
      [symbol.qualifiedName, symbol.file].some((value) => value.toLowerCase().includes(query)))
    .sort((a, b) => Number(b.name.toLowerCase() === query) - Number(a.name.toLowerCase() === query) ||
      a.file.localeCompare(b.file) || a.line - b.line)
    .map(publicSymbol), scope);
}

export function nodeDetails(index: IndexState, id: string, includeCode = false, startLine?: number) {
  const symbol = index.graph.symbols.find((item) => item.id === id);
  const file = symbol?.file ?? (id.startsWith("file:") ? id.slice(5) : id);
  const source = index.project.sources.get(file);
  if (!source || (!symbol && id.startsWith("symbol:"))) throw new Error("Select an indexed file or symbol ID.");
  const result = symbol ? publicSymbol(symbol) : {
    id: fileId(file), name: posix.basename(file), qualifiedName: file, kind: "File", file, line: 1, column: 1,
  };
  const first = startLine ?? Math.max(1, result.line - 2);
  const lines = includeCode ? source.text.split(/\r?\n/) : [];
  return {
    ...result,
    ...(!includeCode ? {} : {
      preview: {
        startLine: first,
        lineCount: lines.length,
        lines: lines.slice(first - 1, first + 23).map((line) => line.slice(0, 260)),
      },
    }),
  };
}

export function dependencies(
  index: IndexState, query: Page & { id: string; depth?: number; kind?: string }, direction: "in" | "out",
) {
  const node = nodeDetails(index, query.id);
  const edges = query.kind ? index.graph.relations.filter(({ kind }) => kind === query.kind) :
    node.id.startsWith("file:") ? index.graph.local : index.graph.relations;
  return { id: node.id, direction, ...page(traceRelations(edges, node.id, direction, query.depth ?? 2), query) };
}

export function inspectImpact(index: IndexState, query: ImpactQuery) {
  const result = analyzeProjectImpact(index.project, query, index.graph.local);
  const target = index.graph.symbols.find((node) => node.file === result.target.file && node.name === result.target.symbol &&
    node.line === result.target.line && node.column === result.target.column);
  const chain = target ? traceRelations(index.graph.relations, target.id, "in", query.depth ?? 3) : [];
  return { ...result, relatedSymbols: page(chain.filter(({ id }) => id.startsWith("symbol:")), query) };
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

export function graphView(index: IndexState, selection: { mode: "files" | "symbols"; id?: string; query?: string; folder?: string }) {
  const query = selection.query?.toLowerCase() ?? "";
  const matches = (node: { file: string; qualifiedName: string }) =>
    inFolder(node.file, selection.folder) && [node.file, node.qualifiedName].some((value) => value.toLowerCase().includes(query));
  const all = selection.mode === "symbols" ? index.graph.symbols.map(publicSymbol) :
    [...index.project.sources.keys()].sort().map((file) => ({
      id: fileId(file), name: posix.basename(file), qualifiedName: file, file, kind: "File", line: 1, column: 1,
    }));
  const lookup = new Map(all.map((node) => [node.id, node]));
  const scoped = all.filter(matches);
  const selected = selection.id ? lookup.get(selection.id) : undefined;
  const focus = selected && matches(selected) ? selected : scoped[0];
  const nodes = new Set<string>();
  if (focus) {
    nodes.add(focus.id);
    for (const { from, to } of index.graph.relations) {
      const other = from === focus.id ? to : to === focus.id ? from : "";
      const node = other && lookup.get(other);
      if (node && matches(node)) nodes.add(node.id);
      if (nodes.size >= 13) break;
    }
  }
  for (const node of scoped) {
    if (nodes.size >= 13) break;
    nodes.add(node.id);
  }
  const links = new Map<string, Relation>();
  for (const edge of index.graph.relations) {
    if (nodes.has(edge.from) && nodes.has(edge.to)) links.set(JSON.stringify([edge.from, edge.to, edge.kind]), edge);
  }
  return {
    selected: focus?.id ?? null,
    total: scoped.length,
    nodes: [...nodes].flatMap((id) => lookup.get(id) ?? []),
    edges: [...links.values()].slice(0, 100),
  };
}
