import ts from "typescript";
import { locate, withProject, type Project, type SourceLocation } from "./project.ts";
import { declarationName, moduleRelations, type CodeGraph } from "./relations.ts";
import type { ChangeKind } from "./impact-ranking.ts";

export type ImpactQuery = { symbol: string; file?: string; line?: number; depth?: number; offset?: number; limit?: number;
  includeDiagnostics?: boolean; changeKind?: ChangeKind };
type Declaration = { name: ts.Identifier; source: ts.SourceFile; location: SourceLocation };
type ImportEdge = SourceLocation & { imports: string; specifier: string; kind: string };

function findDeclaration(
  project: Project,
  query: ImpactQuery,
): Declaration {
  const wantedFile = query.file?.replaceAll("\\", "/").replace(/^\.\//, "");
  const candidates = new Map<ts.Symbol, Declaration>();
  for (const [file, source] of project.sources) {
    if (wantedFile && (ts.sys.useCaseSensitiveFileNames
      ? file !== wantedFile
      : file.toLowerCase() !== wantedFile.toLowerCase())) continue;
    const checker = project.scopeFor(file).program.getTypeChecker();

    function visit(node: ts.Node) {
      const name = declarationName(node);
      if (name?.text === query.symbol) {
        const location = locate(source, file, name.getStart(source));
        const symbol = checker.getSymbolAtLocation(name);
        if (symbol && !candidates.has(symbol) && (query.line === undefined || query.line === location.line)) {
          candidates.set(symbol, { name, source, location });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const matches = [...candidates.values()];
  if (matches.length === 1) return matches[0];
  if (!matches.length) {
    throw new Error(`No declaration for "${query.symbol}" matched the query in the configured project.`);
  }
  const choices = matches.slice(0, 8).map(({ location }) => `${location.file}:${location.line}`);
  throw new Error(`Multiple declarations for "${query.symbol}". Specify file and, if needed, line: ${choices.join(", ")}.`);
}

export function analyzeChangeImpact(directory: string, query: ImpactQuery) {
  return withProject(directory, (project) => analyzeProjectImpact(project, query));
}

export function analyzeProjectImpact(project: Project, query: ImpactQuery, modules?: ReturnType<typeof moduleRelations>["local"], graph?: CodeGraph) {
  const { sources, sourcePath } = project;
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 40;
  const depth = query.depth ?? 3;
  const target = findDeclaration(project, query);
  const position = target.name.getStart(target.source);
  const filesWithReferences = new Map<string, Map<number, SourceLocation>>();
  const add = (location: SourceLocation) => {
    const locations = filesWithReferences.get(location.file) ?? new Map<number, SourceLocation>();
    locations.set(location.line * 1_000_000 + location.column, location);
    filesWithReferences.set(location.file, locations);
  };
  for (const { program, service } of project.scopes) {
    if (!program.getSourceFile(target.source.fileName)) continue;
    for (const { references: entries } of service.findReferences(target.source.fileName, position) ?? []) {
      for (const entry of entries) {
        if (entry.isDefinition) continue;
        const file = sourcePath(entry.fileName);
        if (!file || (file === target.location.file && entry.textSpan.start === position)) continue;
        const source = sources.get(file);
        if (source) add(locate(source, file, entry.textSpan.start));
      }
    }
  }
  const node = graph?.symbols.find((symbol) => symbol.file === target.location.file && symbol.line === target.location.line && symbol.column === target.location.column);
  if (node && project.layout.configs.length > 1) {
    for (const edge of graph!.relations) if (edge.to === node.id) add({ file: edge.file, line: edge.line, column: edge.column });
  }

  const direct = [...filesWithReferences].sort(([a], [b]) => a.localeCompare(b)).map(([file, locations]) => ({
    file,
    referenceCount: locations.size,
    references: [...locations.values()].sort((a, b) => a.line - b.line || a.column - b.column).slice(0, 4),
  }));

  const indirect: { file: string; chain: ImportEdge[] }[] = [];
  if (depth > 0) {
    const starts = new Set([target.location.file, ...direct.map(({ file }) => file)]);
    const seen = new Set(starts);
    const queue = [...starts].map((file) => ({ file, chain: [] as ImportEdge[] }));
    const imports = new Map<string, ImportEdge[]>();
    for (const { file, line, column, imports: target, specifier, kind } of (modules ?? moduleRelations(project).local)) {
      const edges = imports.get(target) ?? [];
      edges.push({ file, line, column, imports: target, specifier, kind });
      imports.set(target, edges);
    }
    for (let index = 0; index < queue.length; index += 1) {
      const { file, chain } = queue[index];
      if (chain.length >= depth) continue;
      for (const edge of imports.get(file) ?? []) {
        if (seen.has(edge.file)) continue;
        seen.add(edge.file);
        const route = { file: edge.file, chain: [edge, ...chain] };
        queue.push(route);
        indirect.push(route);
      }
    }
  }

  return {
    target: { symbol: query.symbol, ...target.location },
    compilerVersion: ts.version,
    sourceFiles: sources.size,
    directFileCount: direct.length,
    direct: direct.slice(offset, offset + limit),
    indirectFileCount: indirect.length,
    indirect: indirect.slice(offset, offset + limit),
    depth,
    offset,
    limit,
    evidence: {
      direct: "TypeScript symbol references, including import and export aliases",
      indirect: "Shortest compiler-resolved module chain to the declaration or a direct reference file",
      scope: "Inspect these candidates for behavior changes. Runtime dispatch and unresolved or unconfigured modules cannot be inferred.",
    },
  };
}
