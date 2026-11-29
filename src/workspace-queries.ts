import { dirname } from "node:path";
import { languageCounts, typeScriptAnalyzer } from "./analyzer.ts";
import { nodeDetails, page, type Page } from "./queries.ts";
import { traceRelations } from "./relations.ts";
import { compactChanges, type IndexState, type Workspace } from "./workspace.ts";

export function indexEvidence(workspace: Workspace, index: IndexState) {
  return { revision: workspace.status.revision, state: workspace.status.state, fingerprint: index.snapshot.fingerprint,
    commit: index.snapshot.commit ?? null };
}

export function structure(workspace: Workspace, bounds: Page = {}) {
  const index = workspace.refresh();
  const { layout, sourceNames } = index.project;
  const sourceSet = new Set(sourceNames);
  const excluded = layout.inventory.filter((file) => !sourceSet.has(file));
  return {
    index: indexEvidence(workspace, index), metrics: workspace.status.metrics, languages: languageCounts(index.project),
    configs: page(layout.configs.map(({ id, directory, config }) => ({
      id, directory, roots: config.fileNames.length, references: (config.projectReferences ?? []).length,
      allowJs: !!config.options.allowJs || !!config.options.checkJs, checkJs: !!config.options.checkJs,
    })), bounds),
    outsideScope: page(excluded, bounds), notes: layout.notes,
  };
}

export function workspacePackages(workspace: Workspace, bounds: Page = {}) {
  const index = workspace.refresh();
  const packages = index.project.layout.packages;
  const dirs = new Map(packages.map((item) => [item.directory, item]));
  function owner(file: string) {
    let folder = dirname(file).replaceAll("\\", "/");
    while (folder !== "." && !dirs.has(folder)) folder = dirname(folder).replaceAll("\\", "/");
    return folder;
  }
  const files = new Map<string, number>();
  for (const file of index.project.sourceNames) {
    const directory = owner(file);
    files.set(directory, (files.get(directory) ?? 0) + 1);
  }
  const edges = new Map<string, { from: string; to: string; count: number; file: string; line: number }>();
  const owners = new Map(index.project.sourceNames.map((file) => [file, owner(file)]));
  for (const edge of index.graph.local) {
    const from = owners.get(edge.file) ?? ".", to = owners.get(edge.imports) ?? ".";
    if (from === to) continue;
    const key = from + "\0" + to;
    const existing = edges.get(key);
    if (existing) existing.count += 1;
    else edges.set(key, { from, to, count: 1, file: edge.file, line: edge.line });
  }
  return {
    index: indexEvidence(workspace, index),
    packages: page(packages.map((item) => ({ ...item, files: files.get(item.directory) ?? 0 })), bounds),
    connections: page([...edges.values()].sort((a, b) => b.count - a.count || a.from.localeCompare(b.from)), bounds),
  };
}

export function capabilities(workspace: Workspace) {
  const index = workspace.refresh();
  return { ...typeScriptAnalyzer.capabilities(), index: indexEvidence(workspace, index), detected: languageCounts(index.project) };
}

export function dependencyPath(workspace: Workspace, from: string, to: string, depth = 4, kind?: string) {
  const index = workspace.refresh();
  const start = nodeDetails(index, from).id;
  const target = nodeDetails(index, to).id;
  const edges = start.startsWith("file:") && target.startsWith("file:") ? index.graph.local : index.graph.relations;
  const path = traceRelations(edges, start, "out", depth, kind).find(({ id }) => id === target);
  return { index: indexEvidence(workspace, index), from: start, to: target, depth, found: !!path, path: path?.chain ?? [] };
}

export function graphChanges(workspace: Workspace, bounds: Page & { revision?: number } = {}) {
  const index = workspace.refresh();
  const batch = bounds.revision ? workspace.changes.find(({ revision }) => revision === bounds.revision) : workspace.changes.at(-1);
  return { index: indexEvidence(workspace, index), observedRevision: batch?.revision ?? null,
    changes: batch ? compactChanges(batch.changes, bounds.offset, bounds.limit) : null };
}
