import ts from "typescript";
import type { ImpactQuery, analyzeProjectImpact } from "./impact.ts";
import type { Relation } from "./relations.ts";
import type { SourceLocation } from "./project.ts";
import type { IndexState } from "./workspace.ts";

export const changeKinds = ["rename", "signature", "parameters", "return-type", "interface", "body", "unit", "behavior", "dependency"] as const;
export type ChangeKind = typeof changeKinds[number];

type Analysis = ReturnType<typeof analyzeProjectImpact>;
type Reason = "compiler-error" | "symbol-reference" | "type-use" | "call" | "return-value-used" |
  "module-path" | "shared-barrel" | "related-test" | "uncertain";

const testPath = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const lineKey = ({ line, column }: SourceLocation) => line * 1_000_000 + column;

function usedCalls(source: ts.SourceFile, calls: Relation[]) {
  const remaining = new Set(calls.map(lineKey));
  const used = new Set<number>();
  function visit(node: ts.Node) {
    if (!remaining.size) return;
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const { line, character } = source.getLineAndCharacterOfPosition(node.expression.getStart(source));
      const key = (line + 1) * 1_000_000 + character + 1;
      if (remaining.delete(key)) {
        let expression: ts.Node = node;
        while (expression.parent && (ts.isParenthesizedExpression(expression.parent) ||
          ts.isAsExpression(expression.parent) || ts.isNonNullExpression(expression.parent))) expression = expression.parent;
        const parent = expression.parent;
        if (parent && !ts.isExpressionStatement(parent) && !ts.isVoidExpression(parent) &&
          !(ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.CommaToken && parent.left === expression) &&
          !(ts.isForStatement(parent) && (parent.initializer === expression || parent.incrementor === expression))) used.add(key);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return used;
}

export function rankImpact(index: IndexState, result: Analysis, query: ImpactQuery, edges: Relation[], errors: SourceLocation[]) {
  const kind = query.changeKind;
  const valueChange = kind === "return-type" || kind === "unit" || kind === "behavior";
  const structural = kind === "interface" || kind === "signature" || kind === "parameters" || kind === "return-type";
  const direct = new Map(result.direct.map((item) => [item.file, item]));
  const indirect = new Map(result.indirect.map((item) => [item.file, item]));
  const byFile = new Map<string, Relation[]>();
  for (const edge of edges) {
    const group = byFile.get(edge.file);
    if (group) group.push(edge);
    else byFile.set(edge.file, [edge]);
  }
  const errorsByFile = new Map(errors.map((error) => [error.file, error]));
  const uncertain = new Set(index.graph.uncertain.map(({ file }) => file));
  const candidates = [...new Set([...direct.keys(), ...indirect.keys()])].filter((file) => file !== result.target.file).map((file) => {
    const references = direct.get(file);
    const route = indirect.get(file)?.chain ?? [];
    const local = byFile.get(file) ?? [];
    const calls = local.filter(({ kind }) => kind === "calls");
    const typeUse = local.find(({ use, kind }) => use === "type" || kind === "extends" || kind === "implements");
    const error = errorsByFile.get(file);
    const source = references ? index.project.sources.get(file) : undefined;
    const barrel = !!source?.statements.length && source.statements.every((node) => ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) || ts.isEmptyStatement(node));
    const consumed = source && calls.length > 0 ? usedCalls(source, calls) : undefined;
    const returnValue = calls.find((edge) => consumed?.has(lineKey(edge)));
    const evidence: { reason: Reason; location?: SourceLocation }[] = [];
    let score = route.length ? 36 - 4 * Math.min(route.length, 4) : 0;
    if (route.length) evidence.push({ reason: "module-path", location: route[0] });
    if (barrel || route.some(({ kind }) => kind === "re-export")) {
      evidence.push({ reason: "shared-barrel", location: route.find(({ kind }) => kind === "re-export") ?? references?.references[0] });
    }
    if (references) {
      evidence.push({ reason: "symbol-reference", location: references.references[0] });
      score = Math.max(score, barrel ? (kind === "rename" ? 78 : 44) : 68 + Math.min(references.referenceCount, 6));
    }
    if (typeUse) {
      evidence.push({ reason: "type-use", location: typeUse });
      score = Math.max(score, structural ? 102 : valueChange || kind === "body" ? 59 : 82);
    }
    if (calls.length) {
      evidence.push({ reason: "call", location: calls[0] });
      score = Math.max(score, valueChange ? 83 : 95);
    }
    if (returnValue) {
      evidence.push({ reason: "return-value-used", location: returnValue });
      score = Math.max(score, valueChange ? 108 : 98);
    }
    if (testPath.test(file) && (references || route.length === 1)) {
      evidence.push({ reason: "related-test", location: references?.references[0] ?? route[0] });
      score += kind === "body" || kind === "behavior" ? 12 : 4;
    }
    if (error) {
      evidence.unshift({ reason: "compiler-error", location: error });
      score = Math.max(score, 125);
    }
    if (uncertain.has(file) || kind === "dependency" || kind === "behavior") evidence.push({ reason: "uncertain" });
    return { file, score, evidence: evidence.map(({ reason, location }) => ({ reason,
      ...(location ? { location: { file: location.file, line: location.line, column: location.column } } : {}) })),
      path: route.slice(0, 5) };
  }).sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  return {
    changeKind: kind ?? null,
    candidateCount: candidates.length,
    priority: candidates.filter(({ score }) => score >= 65).slice(0, 12),
    candidates: candidates.slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 40)),
    coverage: "Candidate ranking uses static evidence. Behavioral changes and new runtime dependencies also require manual review and tests.",
  };
}
