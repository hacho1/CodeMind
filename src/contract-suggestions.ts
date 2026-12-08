import { basename } from "node:path";
import { architectureRules, architectureRuleApplies } from "./architecture.ts";
import { excludedByScope } from "./analysis-scope.ts";
import type { ContractTarget } from "./contract-schema.ts";
import { physicalPath } from "./contract-snapshot.ts";
import { canonical, resolveProjectFile } from "./project-paths.ts";
import type { Workspace } from "./workspace.ts";

export const smartTemplates = ["ui", "bug", "feature", "refactor", "security"] as const;
type CandidateInput = { template?: typeof smartTemplates[number]; request: string; query: string; files: string[] };
type Reason = "mentioned" | "search" | "ui-path" | "previous-protection" | "structure-rule" | "resolved-dependency" | "exported" | "workspace-test" | "test-name";
type FileCandidate = { path: string; indexed: boolean; reasons: Reason[]; rules: string[]; related: string[] };
const uiPath = /(?:^|[/._-])(?:ui|components?|views?|pages?|screens?|styles?|frontend|renderer)(?:$|[/._-])/i;
const testPath = /(?:^|[/._-])(?:tests?|spec|__tests__)(?:$|[/._-])/i;
const looksLikeFile = /\.[a-z0-9]{1,12}$/i;
const matchingStem = (path: string) => basename(path).replace(/(?:[.-](?:test|spec))?\.[^.]+$/i, "").toLowerCase();

function mentionedPaths(request: string) {
  const tokens = /`([^`\r\n]+)`|"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'`<>(){},;!?]+\.[a-z0-9]{1,12})(?=$|[\s()[\],;!?])/gi;
  return Array.from(request.matchAll(tokens), ([, code, doubleQuote, singleQuote, word]) => code ?? doubleQuote ?? singleQuote ?? word)
    .filter((value) => looksLikeFile.test(value.trim())).slice(0, 24);
}

export async function contractSuggestions(workspace: Workspace, input: CandidateInput, tests: string[], previous: ContractTarget[]) {
  const index = await workspace.query();
  const indexed = new Map([...index.project.sources.keys()].map((path) => [canonical(path), path]));
  const rules = architectureRules(workspace.root).rules.filter(({ enabled }) => enabled);
  const source = (candidate: string) => {
    try {
      const path = physicalPath(workspace.root, candidate.trim().replaceAll("\\", "/").replace(/^\.\//, ""));
      if (excludedByScope(workspace.scope, path) || !resolveProjectFile(workspace.root, path)) return undefined;
      return indexed.get(canonical(path)) ?? path;
    } catch { return undefined; }
  };
  const allowed = new Map<string, FileCandidate>();
  const protectedFiles = new Map<string, FileCandidate>();
  const availableTests = new Map<string, FileCandidate>();
  function add(group: Map<string, FileCandidate>, path: string, reason: Reason, related?: string) {
    if (!group.has(path) && group.size >= 12) return;
    const item = group.get(path) ?? { path, indexed: indexed.has(canonical(path)), reasons: [], rules: [], related: [] };
    if (!group.has(path)) item.rules = rules.filter((rule) => architectureRuleApplies(rule, path)).slice(0, 6).map(({ id }) => id);
    if (!item.reasons.includes(reason)) item.reasons.push(reason);
    if (related && item.related.length < 4 && !item.related.includes(related)) item.related.push(related);
    group.set(path, item);
  }
  for (const raw of mentionedPaths(input.request)) {
    const path = source(raw);
    if (path) add(allowed, path, "mentioned");
  }
  const query = input.query.trim().toLowerCase();
  if (query) {
    const exact = source(input.query);
    if (exact) add(allowed, exact, "search");
    for (const path of indexed.values()) {
      if (allowed.size >= 12) break;
      if (path.toLowerCase().includes(query) && source(path)) add(allowed, path, "search");
    }
  } else if (input.template === "ui") {
    for (const path of indexed.values()) {
      if (allowed.size >= 12) break;
      if (uiPath.test(path) && !testPath.test(path) && source(path)) add(allowed, path, "ui-path");
    }
  }
  for (const { kind, value } of previous) {
    if (kind !== "file") continue;
    const path = source(value);
    if (path) add(protectedFiles, path, "previous-protection");
  }
  const selected = new Set(input.files.map(source).filter((path): path is string => !!path));
  const related = new Set(selected);
  const approved = new Set(tests.map(source).filter((path): path is string => !!path));
  const testCandidates = new Set<string>();
  for (const { from, to } of index.graph.relations) {
    if (!from.startsWith("file:") || !to.startsWith("file:")) continue;
    const left = from.slice(5), right = to.slice(5);
    if (!selected.has(left) && !selected.has(right)) continue;
    const peer = selected.has(left) ? right : left;
    const origin = selected.has(left) ? left : right;
    if (related.size < 36) related.add(peer);
    if (!approved.has(peer) && !testPath.test(peer)) continue;
    if (testCandidates.size >= 12 || !source(peer)) continue;
    testCandidates.add(peer);
    add(availableTests, peer, "resolved-dependency", origin);
  }
  for (const path of related) {
    if (rules.some((rule) => rule.kind === "protected" && architectureRuleApplies(rule, path)) && source(path)) {
      add(protectedFiles, path, "structure-rule");
    }
  }
  const publicSymbols = [];
  for (const { id, file, qualifiedName, exported, line } of index.graph.symbols) {
    if (publicSymbols.length >= 12) break;
    if (!exported || !related.has(file) || !source(file)) continue;
    publicSymbols.push({ id, file, name: qualifiedName, line, reason: "exported" as const });
  }
  const names = new Set([...selected].map(matchingStem));
  for (const path of approved) {
    if (names.has(matchingStem(path))) add(availableTests, path, "test-name");
    add(availableTests, path, "workspace-test");
  }
  // Test filenames are leads. Execution requires the existing workspace policy and a separate user action.
  for (const path of indexed.values()) {
    if (availableTests.size >= 12 || names.size === 0) break;
    if (testPath.test(path) && names.has(matchingStem(path)) && source(path)) add(availableTests, path, "test-name");
  }
  return { allowed: [...allowed.values()], protected: [...protectedFiles.values()], symbols: publicSymbols,
    tests: [...availableTests.values()].map((item) => ({ ...item, runnable: approved.has(item.path) })) };
}
