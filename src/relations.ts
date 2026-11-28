import { createHash } from "node:crypto";
import ts from "typescript";
import { locate, type Project, type SourceLocation } from "./project.ts";

export type RelationKind = "import" | "re-export" | "dynamic-import" | "calls" | "reference" | "extends" | "implements";
export type Relation = SourceLocation & {
  from: string;
  to: string;
  kind: RelationKind;
  evidence: string;
};
export type UncertainRelation = SourceLocation & { kind: string; evidence: string };
export type SymbolNode = SourceLocation & {
  id: string;
  name: string;
  qualifiedName: string;
  kind: string;
  endLine: number;
  hash: string;
  exported: boolean;
};

export const fileId = (file: string) => "file:" + file;
export const contentHash = (text: string) => createHash("sha256").update(text).digest("hex");

export function declarationName(node: ts.Node): ts.Identifier | undefined {
  if (
    ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
    ts.isMethodDeclaration(node) || ts.isMethodSignature(node) ||
    ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
    ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) || ts.isVariableDeclaration(node) ||
    ts.isBindingElement(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)
  ) {
    return node.name && ts.isIdentifier(node.name) ? node.name : undefined;
  }
  return undefined;
}

export function moduleRelations(project: Project) {
  const checker = project.program.getTypeChecker();
  const local: (Relation & { imports: string; specifier: string })[] = [];
  const external: (SourceLocation & { specifier: string })[] = [];
  const uncertain: UncertainRelation[] = [];

  for (const [file, source] of project.sources) {
    function collect(specifier: ts.Expression, kind: "import" | "re-export" | "dynamic-import") {
      const location = locate(source, file, specifier.getStart(source));
      if (!ts.isStringLiteralLike(specifier)) {
        uncertain.push({ ...location, kind, evidence: "Module specifier is a runtime expression" });
        return;
      }
      const symbol = checker.getSymbolAtLocation(specifier);
      const declaration = symbol?.declarations?.find(ts.isSourceFile);
      const target = declaration && project.sourcePath(declaration.fileName);
      if (target) {
        local.push({
          ...location, from: fileId(file), to: fileId(target), imports: target,
          specifier: specifier.text, kind, evidence: "TypeScript module resolution",
        });
      } else if (symbol && !specifier.text.startsWith(".") && !specifier.text.startsWith("/")) {
        external.push({ ...location, specifier: specifier.text });
      } else {
        uncertain.push({ ...location, kind, evidence: "Module target is unresolved or outside this project" });
      }
    }

    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node)) collect(node.moduleSpecifier, "import");
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) collect(node.moduleSpecifier, "re-export");
      if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && node.moduleReference.expression) {
        collect(node.moduleReference.expression, "import");
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0]) {
        collect(node.arguments[0], "dynamic-import");
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { local, external, uncertain };
}

export function buildGraph(project: Project) {
  const checker = project.program.getTypeChecker();
  const modules = moduleRelations(project);
  const relations: Relation[] = [...modules.local];
  const bySymbol = new Map<ts.Symbol, SymbolNode>();
  const byDeclaration = new Map<ts.Node, SymbolNode>();
  const qualifiedCounts = new Map<string, number>();
  const seen = new Set<string>();

  function resolveSymbol(symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    return symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  }

  for (const [file, source] of project.sources) {
    const module = checker.getSymbolAtLocation(source);
    const exports = new Set(module ? checker.getExportsOfModule(module).map(resolveSymbol) : []);
    function declare(node: ts.Node, parent?: SymbolNode) {
      const name = declarationName(node);
      const symbol = name && checker.getSymbolAtLocation(name);
      let next = parent;
      if (name && symbol) {
        const known = bySymbol.get(symbol);
        if (known) {
          known.hash = contentHash(known.hash + node.getText(source));
          next = known;
        } else {
          const qualifiedName = parent ? parent.qualifiedName + "." + name.text : name.text;
          const key = "symbol:" + file + "#" + qualifiedName;
          const ordinal = (qualifiedCounts.get(key) ?? 0) + 1;
          qualifiedCounts.set(key, ordinal);
          const location = locate(source, file, name.getStart(source));
          next = {
            ...location,
            id: ordinal > 1 ? key + "@" + ordinal : key,
            name: name.text,
            qualifiedName,
            kind: ts.SyntaxKind[node.kind] === "FirstStatement" ? "VariableDeclaration" : ts.SyntaxKind[node.kind],
            endLine: locate(source, file, node.end).line,
            hash: contentHash(node.getText(source)),
            exported: exports.has(symbol),
          };
          bySymbol.set(symbol, next);
        }
        byDeclaration.set(node, next);
      }
      ts.forEachChild(node, (child) => declare(child, next));
    }
    declare(source);
  }

  for (const [file, source] of project.sources) {
    function link(node: ts.Node, from: string, to: string, kind: RelationKind, evidence: string) {
      const location = locate(source, file, node.getStart(source));
      const key = JSON.stringify([from, to, kind, file, location.line, location.column]);
      if (seen.has(key) || (from === to && kind === "reference")) return;
      seen.add(key);
      relations.push({ ...location, from, to, kind, evidence });
    }

    function target(node: ts.Node) {
      const name = ts.isPropertyAccessExpression(node) ? node.name : node;
      const symbol = resolveSymbol(checker.getSymbolAtLocation(name));
      const direct = symbol && bySymbol.get(symbol);
      if (direct) return direct;

      const shorthand = symbol?.declarations?.find(ts.isShorthandPropertyAssignment);
      if (shorthand) {
        const value = resolveSymbol(checker.getShorthandAssignmentValueSymbol(shorthand));
        return value && bySymbol.get(value);
      }
      return undefined;
    }

    function visit(node: ts.Node, scope?: SymbolNode, enclosingCall?: SymbolNode) {
      const owner = byDeclaration.get(node) ?? scope;
      let caller = enclosingCall;
      const isCallable = ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
        (ts.isVariableDeclaration(node) && !!node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
      if (isCallable && owner) caller = owner;
      const from = owner?.id ?? fileId(file);
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = target(node.expression);
        if (callee) {
          link(node.expression, caller?.id ?? from, callee.id, "calls", "TypeScript resolves the referenced callable declaration");
        } else if (ts.isElementAccessExpression(node.expression)) {
          modules.uncertain.push({
            ...locate(source, file, node.expression.getStart(source)),
            kind: "calls", evidence: "Computed call has no statically resolved project declaration",
          });
        }
      }
      if (ts.isHeritageClause(node)) {
        for (const type of node.types) {
          const inherited = target(type.expression);
          if (inherited) link(type.expression, from, inherited.id,
            node.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends",
            "TypeScript resolves the heritage clause type");
        }
      }
      if (ts.isIdentifier(node) && declarationName(node.parent) !== node) {
        const referenced = target(node);
        if (referenced) link(node, from, referenced.id, "reference", "TypeScript symbol binding");
      }
      ts.forEachChild(node, (child) => visit(child, owner, caller));
    }
    visit(source);
  }
  const symbols = [...bySymbol.values()];
  const referenced = new Set(relations.map(({ to }) => to));
  const unused = symbols.filter((symbol) => !symbol.exported && !referenced.has(symbol.id));
  return { symbols, relations, unused, ...modules, cycles: findCycles(modules.local) };
}

function findCycles(relations: Relation[]) {
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  const vertices = new Set<string>();
  for (const { from, to, kind } of relations) {
    if (kind === "dynamic-import") continue;
    vertices.add(from);
    vertices.add(to);
    if (!outgoing.has(from)) outgoing.set(from, new Set());
    if (!incoming.has(to)) incoming.set(to, new Set());
    outgoing.get(from)?.add(to);
    incoming.get(to)?.add(from);
  }
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const vertex of vertices) {
    const pending: [string, boolean][] = [[vertex, false]];
    while (pending.length) {
      const [next, expanded] = pending.pop()!;
      if (expanded) { finished.push(next); continue; }
      if (visited.has(next)) continue;
      visited.add(next);
      pending.push([next, true]);
      for (const neighbor of outgoing.get(next) ?? []) pending.push([neighbor, false]);
    }
  }
  const cycles: string[][] = [];
  visited.clear();
  for (const vertex of finished.reverse()) {
    if (visited.has(vertex)) continue;
    const component: string[] = [];
    const pending = [vertex];
    while (pending.length) {
      const next = pending.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      component.push(next.slice("file:".length));
      for (const neighbor of incoming.get(next) ?? []) pending.push(neighbor);
    }
    if (component.length > 1 || outgoing.get(vertex)?.has(vertex)) cycles.push(component.sort());
  }
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

export type CodeGraph = ReturnType<typeof buildGraph>;

export function traceRelations(relations: Relation[], id: string, direction: "in" | "out", depth: number) {
  const byEndpoint = new Map<string, Relation[]>();
  for (const edge of relations) {
    const endpoint = direction === "in" ? edge.to : edge.from;
    const items = byEndpoint.get(endpoint) ?? [];
    items.push(edge);
    byEndpoint.set(endpoint, items);
  }
  const seen = new Set([id]);
  const queue: { id: string; chain: Relation[] }[] = [{ id, chain: [] }];
  const matches: { id: string; chain: Relation[] }[] = [];
  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];
    if (item.chain.length >= depth) continue;
    for (const edge of byEndpoint.get(item.id) ?? []) {
      const next = direction === "in" ? edge.from : edge.to;
      if (seen.has(next)) continue;
      seen.add(next);
      const chain = direction === "in" ? [edge, ...item.chain] : [...item.chain, edge];
      const match = { id: next, chain };
      matches.push(match);
      queue.push(match);
    }
  }
  return matches;
}
