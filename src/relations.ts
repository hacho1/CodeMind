import { posix } from "node:path";
import ts from "typescript";
import { digest } from "./project-inputs.ts";
import { locate, type Project, type SourceLocation } from "./project.ts";

export type RelationKind = "import" | "re-export" | "dynamic-import" | "calls" | "reference" | "extends" | "implements";
export type Relation = SourceLocation & {
  from: string;
  to: string;
  kind: RelationKind;
  evidence: string;
  use?: "type";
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
  signature?: string;
};

export const fileId = (file: string) => "file:" + file;
export const contentHash = digest;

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

type ModuleLink = Relation & { imports: string; specifier: string; typeOnly?: boolean };
type ExternalLink = SourceLocation & { specifier: string; kind?: RelationKind };
type Modules = { local: ModuleLink[]; external: ExternalLink[]; uncertain: UncertainRelation[] };

function collectModules(project: Project, file: string, source: ts.SourceFile, result: Modules) {
  const checker = project.scopeFor(file).program.getTypeChecker();
  function collect(specifier: ts.Expression | ts.LiteralTypeNode["literal"], kind: ModuleLink["kind"], typeOnly = false) {
    const location = locate(source, file, specifier.getStart(source));
    if (!ts.isStringLiteralLike(specifier)) {
      result.uncertain.push({ ...location, kind, evidence: "Module specifier is a runtime expression" });
      return;
    }
    const symbol = checker.getSymbolAtLocation(specifier);
    const declaration = symbol?.declarations?.find(ts.isSourceFile);
    const target = declaration && project.sourcePath(declaration.fileName);
    if (target) {
      result.local.push({
        ...location, from: fileId(file), to: fileId(target), imports: target, specifier: specifier.text,
        kind, ...(typeOnly ? { typeOnly } : {}), evidence: "TypeScript module resolution",
      });
    } else if (symbol && !specifier.text.startsWith(".") && !specifier.text.startsWith("/")) {
      result.external.push({ ...location, specifier: specifier.text, kind });
    } else {
      result.uncertain.push({ ...location, kind, evidence: "Module target is unresolved or outside this project" });
    }
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) collect(node.moduleSpecifier, "import", node.importClause?.isTypeOnly);
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) collect(node.moduleSpecifier, "re-export", node.isTypeOnly);
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && node.moduleReference.expression) {
      collect(node.moduleReference.expression, "import", node.isTypeOnly);
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) collect(node.argument.literal, "import", true);
    if (ts.isCallExpression(node) && node.arguments[0]) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) collect(node.arguments[0], "dynamic-import");
      else if (/\.(?:[cm]?js|jsx)$/i.test(file) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
        const target = checker.getSymbolAtLocation(node.arguments[0]);
        if (target?.declarations?.some(ts.isSourceFile)) collect(node.arguments[0], "import");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

export function moduleRelations(project: Project): Modules {
  const result: Modules = { local: [], external: [], uncertain: [] };
  for (const [file, source] of project.sources) collectModules(project, file, source, result);
  return result;
}

function visibleSignature(node: ts.Node, source: ts.SourceFile) {
  let end = node.end;
  const body = ts.isFunctionLike(node) ? (node as ts.FunctionLikeDeclaration).body : undefined;
  if (body) end = body.getStart(source);
  if (ts.isClassDeclaration(node)) end = node.members.pos;
  if (ts.isVariableDeclaration(node) && node.initializer &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) end = node.initializer.body.getStart(source);
  return contentHash(source.text.slice(node.getStart(source), end).trimEnd());
}

export function graphAssembly(symbols: SymbolNode[], relations: Relation[], modules: Modules) {
  const order = (a: SourceLocation, b: SourceLocation) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column;
  symbols.sort((a, b) => order(a, b) || a.id.localeCompare(b.id));
  relations.sort((a, b) => order(a, b) || a.kind.localeCompare(b.kind) || a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
  modules.local.sort(order);
  modules.external.sort(order);
  modules.uncertain.sort(order);
  const referenced = new Set(relations.map(({ to }) => to));
  const unused = symbols.filter((symbol) => !symbol.exported && !referenced.has(symbol.id));
  return { symbols, relations, unused, ...modules, cycles: findCycles(modules.local) };
}

export function buildGraph(project: Project, previous?: CodeGraph, changed = new Set<string>(), check = () => {}): CodeGraph {
  const reuse = previous && changed.size > 0 ? previous : undefined;
  const files = [...project.sources].filter(([file]) => !reuse || changed.has(file));
  const kept = <T extends SourceLocation>(values: readonly T[] = []) => values.filter(({ file }) => !changed.has(file));
  const modules: Modules = { local: kept(reuse?.local), external: kept(reuse?.external), uncertain: kept(reuse?.uncertain) };
  for (const [file, source] of files) { check(); collectModules(project, file, source, modules); }
  const moduleKinds = new Set<RelationKind>(["import", "re-export", "dynamic-import"]);
  const relations: Relation[] = [...modules.local, ...kept(reuse?.relations).filter(({ kind }) => !moduleKinds.has(kind))];
  const bySymbol = new Map<ts.Symbol, SymbolNode>();
  const byDeclaration = new Map<ts.Node, SymbolNode>();
  const symbols = kept(reuse?.symbols);
  const qualifiedCounts = new Map<string, number>();
  const seen = new Set<string>();
  const at = ({ file, line, column }: SourceLocation) => file + ":" + line + ":" + column;

  function follow(checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    return symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  }

  for (const [file, source] of files) {
    check();
    const checker = project.scopeFor(file).program.getTypeChecker();
    const module = checker.getSymbolAtLocation(source);
    const exports = new Set(module ? checker.getExportsOfModule(module).map((symbol) => follow(checker, symbol)) : []);
    function declare(node: ts.Node, parent?: SymbolNode) {
      const name = declarationName(node);
      const symbol = name && checker.getSymbolAtLocation(name);
      let next = parent;
      if (name && symbol) {
        const known = bySymbol.get(symbol);
        if (known) {
          known.hash = contentHash(known.hash + node.getText(source));
          known.signature = contentHash(known.signature + visibleSignature(node, source));
          next = known;
        } else {
          const qualifiedName = parent ? parent.qualifiedName + "." + name.text : name.text;
          const key = "symbol:" + file + "#" + qualifiedName;
          const ordinal = (qualifiedCounts.get(key) ?? 0) + 1;
          qualifiedCounts.set(key, ordinal);
          next = {
            ...locate(source, file, name.getStart(source)), id: ordinal > 1 ? key + "@" + ordinal : key,
            name: name.text, qualifiedName,
            kind: ts.SyntaxKind[node.kind] === "FirstStatement" ? "VariableDeclaration" : ts.SyntaxKind[node.kind],
            endLine: locate(source, file, node.end).line, hash: contentHash(node.getText(source)), exported: exports.has(symbol),
            signature: visibleSignature(node, source),
          };
          bySymbol.set(symbol, next);
          symbols.push(next);
        }
        byDeclaration.set(node, next);
      }
      ts.forEachChild(node, (child) => declare(child, next));
    }
    declare(source);
  }

  const positions = new Map(symbols.map((symbol) => [at(symbol), symbol]));
  function lookup(symbol: ts.Symbol | undefined) {
    if (!symbol) return undefined;
    const existing = bySymbol.get(symbol);
    if (existing) return existing;
    for (const declaration of symbol.declarations ?? []) {
      const name = declarationName(declaration);
      const source = name && declaration.getSourceFile();
      const file = source && project.sourcePath(source.fileName);
      if (!file || !source || !name) continue;
      const indexed = positions.get(at(locate(source, file, name.getStart(source))));
      if (indexed?.name === name.text) return indexed;
    }
    return undefined;
  }

  for (const [file, source] of files) {
    check();
    const checker = project.scopeFor(file).program.getTypeChecker();
    function link(node: ts.Node, from: string, to: string, kind: RelationKind, evidence: string, use?: "type") {
      const location = locate(source, file, node.getStart(source));
      const key = JSON.stringify([from, to, kind, file, location.line, location.column]);
      if (seen.has(key) || (from === to && kind === "reference")) return;
      seen.add(key);
      relations.push({ ...location, from, to, kind, evidence, ...(use ? { use } : {}) });
    }

    function target(node: ts.Node) {
      const name = ts.isPropertyAccessExpression(node) ? node.name : node;
      const symbol = follow(checker, checker.getSymbolAtLocation(name));
      const direct = lookup(symbol);
      if (direct) return direct;
      const shorthand = symbol?.declarations?.find(ts.isShorthandPropertyAssignment);
      return shorthand && lookup(follow(checker, checker.getShorthandAssignmentValueSymbol(shorthand)));
    }

    function visit(node: ts.Node, scope?: SymbolNode, enclosingCall?: SymbolNode, inType = false) {
      const owner = byDeclaration.get(node) ?? scope;
      let caller = enclosingCall;
      const isCallable = ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
        (ts.isVariableDeclaration(node) && !!node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
      if (isCallable && owner) caller = owner;
      const from = owner?.id ?? fileId(file);
      const typeUse = inType || ts.isTypeNode(node);
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = target(node.expression);
        if (callee) link(node.expression, caller?.id ?? from, callee.id, "calls", "TypeScript resolves the referenced callable declaration");
        else if (ts.isElementAccessExpression(node.expression)) modules.uncertain.push({
          ...locate(source, file, node.expression.getStart(source)), kind: "calls",
          evidence: "Computed call has no statically resolved project declaration",
        });
      }
      if (ts.isHeritageClause(node)) {
        for (const type of node.types) {
          const inherited = target(type.expression);
          if (inherited) link(type.expression, from, inherited.id,
            node.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends", "TypeScript resolves the heritage clause type");
        }
      }
      if (ts.isIdentifier(node) && declarationName(node.parent) !== node) {
        const referenced = target(node);
        if (referenced) link(node, from, referenced.id, "reference",
          typeUse ? "TypeScript binding in a type position" : "TypeScript symbol binding", typeUse ? "type" : undefined);
      }
      ts.forEachChild(node, (child) => visit(child, owner, caller, typeUse));
    }
    visit(source);
  }
  return graphAssembly(symbols, relations, modules);
}

function moduleSurface(file: string, text: string) {
  if (!/\.(?:[cm]?ts|tsx)$/i.test(file)) return undefined;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
  const parser = source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] };
  if (!ts.isExternalModule(source) || parser.parseDiagnostics.length) return undefined;
  let start = 0;
  let mask = "";
  for (const statement of source.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.type || !statement.body) continue;
    const first = statement.body.getStart(source);
    if (/\b(?:import|export|require|declare|namespace|module|eval)\b/.test(text.slice(first, statement.body.end))) return undefined;
    mask += text.slice(start, first) + "{}";
    start = statement.body.end;
  }
  return start ? mask + text.slice(start) : undefined;
}

export function safeBodyEdit(file: string, before: string, after: string) {
  const original = moduleSurface(posix.basename(file), before);
  return original !== undefined && original === moduleSurface(posix.basename(file), after);
}

export function findCycles(relations: Relation[]) {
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

export type CodeGraph = ReturnType<typeof graphAssembly>;

const adjacency = new WeakMap<Relation[], Record<"in" | "out", Map<string, Relation[]>>>();
export function endpoints(relations: Relation[]) {
  const existing = adjacency.get(relations);
  if (existing) return existing;
  const byEndpoint = { in: new Map<string, Relation[]>(), out: new Map<string, Relation[]>() };
  for (const edge of relations) {
    for (const [direction, id] of [["in", edge.to], ["out", edge.from]] as const) {
      const group = byEndpoint[direction];
      const items = group.get(id) ?? [];
      items.push(edge);
      group.set(id, items);
    }
  }
  adjacency.set(relations, byEndpoint);
  return byEndpoint;
}

export function matchesRelation(edge: Relation, kind?: string | string[]): boolean {
  if (Array.isArray(kind)) return kind.some((value) => matchesRelation(edge, value));
  return !kind || (kind === "type-reference" ? edge.kind === "reference" && edge.use === "type" : edge.kind === kind);
}

export function traceRelations(relations: Relation[], id: string, direction: "in" | "out", depth: number, kind?: string | string[]) {
  const byEndpoint = endpoints(relations)[direction];
  const seen = new Set([id]);
  const queue: { id: string; chain: Relation[] }[] = [{ id, chain: [] }];
  const matches: { id: string; chain: Relation[] }[] = [];
  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];
    if (item.chain.length >= depth) continue;
    for (const edge of byEndpoint.get(item.id) ?? []) {
      if (!matchesRelation(edge, kind)) continue;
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
