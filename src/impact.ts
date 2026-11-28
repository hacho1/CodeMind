import ts from "typescript";
import { locate, withProject, type SourceLocation } from "./project.ts";

export type ImpactQuery = { symbol: string; file?: string; line?: number; depth?: number };
type Declaration = { name: ts.Identifier; source: ts.SourceFile; location: SourceLocation };
type ImportEdge = SourceLocation & { imports: string; specifier: string };

function declarationName(node: ts.Node): ts.Identifier | undefined {
  if (
    ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
    ts.isMethodDeclaration(node) || ts.isMethodSignature(node) ||
    ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) || ts.isVariableDeclaration(node) ||
    ts.isBindingElement(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)
  ) {
    return node.name && ts.isIdentifier(node.name) ? node.name : undefined;
  }
  return undefined;
}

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

function incomingImports(sources: Map<string, ts.SourceFile>, checker: ts.TypeChecker) {
  const fileNames = new Map([...sources].map(([file, source]) => [source, file]));
  const incoming = new Map<string, ImportEdge[]>();
  for (const [file, source] of sources) {
    for (const statement of source.statements) {
      let specifier: ts.Expression | undefined;
      if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
        specifier = statement.moduleSpecifier;
      } else if (ts.isImportEqualsDeclaration(statement) && ts.isExternalModuleReference(statement.moduleReference)) {
        specifier = statement.moduleReference.expression;
      }
      if (!specifier || !ts.isStringLiteralLike(specifier)) continue;
      const importedSource = checker.getSymbolAtLocation(specifier)?.declarations?.find(ts.isSourceFile);
      const imports = importedSource && fileNames.get(importedSource);
      if (!imports || imports === file) continue;

      const edge = { ...locate(source, file, specifier.getStart(source)), imports, specifier: specifier.text };
      const edges = incoming.get(imports);
      if (edges) edges.push(edge);
      else incoming.set(imports, [edge]);
    }
  }
  return incoming;
}

export function analyzeChangeImpact(directory: string, query: ImpactQuery) {
  return withProject(directory, ({ service, program, sources, sourcePath }) => {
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
      const imports = incomingImports(sources, checker);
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
      direct: direct.slice(0, 40),
      indirectFileCount: indirect.length,
      indirect: indirect.slice(0, 40),
      depth,
      evidence: {
        direct: "TypeScript symbol references, including import and export aliases",
        indirect: "Shortest static import or re-export chain to the declaration or a direct reference file",
        scope: "Inspect these candidates for behavior changes. Runtime relationships and cross-project references are outside this analysis.",
      },
    };
  });
}
