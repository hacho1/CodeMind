import ts from "typescript";
import { locate, withProject, type Project, type SourceLocation } from "./project.ts";
import { declarationName, moduleRelations } from "./relations.ts";

export type ImpactQuery = { symbol: string; file?: string; line?: number; depth?: number; offset?: number; limit?: number };
type Declaration = { name: ts.Identifier; source: ts.SourceFile; location: SourceLocation };
type ImportEdge = SourceLocation & { imports: string; specifier: string };

function findDeclaration(
  sources: Map<string, ts.SourceFile>,
  checker: ts.TypeChecker,
  query: ImpactQuery,
): Declaration {
  const wantedFile = query.file?.replaceAll("\\", "/").replace(/^\.\//, "");
  const candidates = new Map<ts.Symbol, Declaration>();
  for (const [file, source] of sources) {
    if (wantedFile && (ts.sys.useCaseSensitiveFileNames
      ? file !== wantedFile
      : file.toLowerCase() !== wantedFile.toLowerCase())) continue;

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
    throw new Error(`No declaration for "${query.symbol}" matched the query in tsconfig.json.`);
  }
  const choices = matches.slice(0, 8).map(({ location }) => `${location.file}:${location.line}`);
  throw new Error(`Multiple declarations for "${query.symbol}". Specify file and, if needed, line: ${choices.join(", ")}.`);
}

export function analyzeChangeImpact(directory: string, query: ImpactQuery) {
  return withProject(directory, (project) => analyzeProjectImpact(project, query));
}

export function analyzeProjectImpact(project: Project, query: ImpactQuery, modules?: ReturnType<typeof moduleRelations>["local"]) {
  const { service, program, sources, sourcePath } = project;
  const offset = query.offset ?? 0;
  const limit = query.limit ?? 40;
  const depth = query.depth ?? 3;
  const checker = program.getTypeChecker();
  const target = findDeclaration(sources, checker, query);
  const position = target.name.getStart(target.source);
  const references = service.findReferences(target.source.fileName, position) ?? [];
  const filesWithReferences = new Map<string, Map<number, SourceLocation>>();
  for (const { references: entries } of references) {
    for (const entry of entries) {
      if (entry.isDefinition) continue;
      const file = sourcePath(entry.fileName);
      if (!file || (file === target.location.file && entry.textSpan.start === position)) continue;
      const source = sources.get(file);
      if (!source) continue;
      const locations = filesWithReferences.get(file) ?? new Map<number, SourceLocation>();
      locations.set(entry.textSpan.start, locate(source, file, entry.textSpan.start));
      filesWithReferences.set(file, locations);
    }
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
    for (const { file, line, column, imports: target, specifier } of (modules ?? moduleRelations(project).local)) {
      const edges = imports.get(target) ?? [];
      edges.push({ file, line, column, imports: target, specifier });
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
      scope: "Inspect these candidates for behavior changes. Runtime relationships and cross-project references are outside this analysis.",
    },
  };
}
