import { readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import { resolveProjectFile } from "./project-paths.ts";
import { contentHash, findCycles, traceRelations, type CodeGraph, type Relation } from "./relations.ts";
import { containsSecret } from "./project-store.ts";
import type { IndexState, Snapshot } from "./workspace.ts";

export const rulesFile = "codemind.rules.json";
const pattern = z.string().trim().min(1).max(200).refine((value) =>
  !value.startsWith("/") && !value.includes("\\") && (!value.includes(":") || value.startsWith("package:")) &&
  !value.split("/").some((part) => part === ".." || part === "."), "Use a project-relative glob or package:<name>.");
const patterns = z.array(pattern).min(1).max(20);
const safeText = (limit: number) => z.string().max(limit).refine((value) => !containsSecret(value), "Omit credential values.");
const ruleInfo = {
  id: z.string().regex(/^[a-z][a-z0-9-]{0,49}$/),
  name: safeText(120).refine((value) => !!value.trim(), "Name is required."),
  description: safeText(400).optional(),
  severity: z.enum(["error", "warning", "info"]).default("warning"),
  enabled: z.boolean().default(true),
};
const moduleKind = z.enum(["import", "re-export", "dynamic-import"]);
const dependency = z.strictObject({ ...ruleInfo, kind: z.literal("dependency"), from: patterns,
  allow: patterns.optional(), deny: patterns.optional(), relations: z.array(moduleKind).min(1).max(3).optional(),
  except: z.array(z.strictObject({ from: pattern, to: pattern, reason: safeText(180) })).max(20).optional(),
});
const cycle = z.strictObject({ ...ruleInfo, kind: z.literal("cycle"), scope: patterns.optional(), ignore: patterns.optional() });
const protectedPaths = z.strictObject({ ...ruleInfo, kind: z.literal("protected"), paths: patterns, ignore: patterns.optional() });
export const architectureSchema = z.strictObject({
  $schema: z.string().max(250).optional(), version: z.literal(1),
  layers: z.array(z.strictObject({ id: ruleInfo.id, name: ruleInfo.name, paths: patterns })).max(12).optional(),
  rules: z.array(z.discriminatedUnion("kind", [dependency, cycle, protectedPaths])).max(48),
}).superRefine(({ rules, layers }, ctx) => {
  const ids = new Set<string>();
  for (const [index, rule] of rules.entries()) {
    if (ids.has(rule.id)) ctx.addIssue({ code: "custom", path: ["rules", index, "id"], message: "Rule IDs must be unique." });
    ids.add(rule.id);
    if (rule.kind === "dependency" && !rule.allow && !rule.deny) {
      ctx.addIssue({ code: "custom", path: ["rules", index], message: "A dependency rule needs allow or deny patterns." });
    }
  }
  if (layers && new Set(layers.map(({ id }) => id)).size !== layers.length) {
    ctx.addIssue({ code: "custom", path: ["layers"], message: "Layer IDs must be unique." });
  }
});
type Rule = z.output<typeof architectureSchema>["rules"][number];
type Layers = NonNullable<z.output<typeof architectureSchema>["layers"]>;
type Evidence = {
  id: string; ruleId: string; ruleName: string; severity: Rule["severity"]; kind: Rule["kind"];
  location: { file: string; line?: number; column?: number }; target?: string;
  relation?: string; evidence: string; members?: string[];
  path?: { file: string; line: number; column: number; to: string }[];
};
type Link = Relation & { imports?: string; specifier?: string };

function matches(value: string, globs?: string[]) { return !!globs?.some((glob) => posix.matchesGlob(value, glob)); }
export function architectureRuleApplies(rule: Rule, file: string) {
  return rule.kind === "dependency" ? matches(file, rule.from) :
    rule.kind === "protected" ? matches(file, rule.paths) : !rule.scope || matches(file, rule.scope);
}

export function architectureRules(root: string, scope?: string | readonly string[]) {
  const path = resolveProjectFile(root, rulesFile);
  const empty = { path: rulesFile, rules: [] as Rule[], layers: [] as Layers, hash: null };
  if (!path) return { ...empty, state: statSync(join(root, rulesFile), { throwIfNoEntry: false }) ? "invalid" as const : "missing" as const,
    error: null as string | null };
  try {
    if (statSync(path).size > 65_536) return { ...empty, state: "invalid" as const, error: "Rules exceed 64 KiB." };
    const text = readFileSync(path, "utf8");
    const checked = architectureSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/, "")));
    if (!checked.success) return { ...empty, state: "invalid" as const,
      error: checked.error.issues.slice(0, 3).map(({ path, code }) => path.join(".") + " (" + code + ")").join(", ") };
    const files = typeof scope === "string" ? [scope] : scope;
    return { path: rulesFile, state: "valid" as const, error: null, hash: contentHash(text), layers: checked.data.layers ?? [],
      rules: checked.data.rules.filter((rule) => !files || files.some((file) => architectureRuleApplies(rule, file))) };
  } catch { return { ...empty, state: "invalid" as const, error: "Rules could not be read as JSON." }; }
}

function packageName(specifier: string) {
  return specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
}

function collect(rules: Rule[], links: Link[], external: CodeGraph["external"], touched: string[]) {
  const output: Evidence[] = [];
  const exemptions: { ruleId: string; file: string; line: number; column: number; target: string; reason: string }[] = [];
  let exemptionCount = 0;
  const counts = new Map<string, number>();
  const edges = [...links, ...external.map((edge): Link => ({ ...edge, kind: edge.kind ?? "import",
    from: "file:" + edge.file, to: "package:" + packageName(edge.specifier), evidence: "TypeScript module resolution" }))];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const emit = (key: string, evidence: Omit<Evidence, "id" | "ruleId" | "ruleName" | "severity" | "kind">) => {
      const identity = rule.id + ":" + key;
      const next = (counts.get(identity) ?? 0) + 1;
      counts.set(identity, next);
      output.push({ id: contentHash(identity + ":" + next).slice(0, 24), ruleId: rule.id,
        ruleName: rule.name, severity: rule.severity, kind: rule.kind, ...evidence });
    };
    if (rule.kind === "protected") {
      for (const file of [...new Set(touched)].sort()) {
        if (matches(file, rule.paths) && !matches(file, rule.ignore)) emit(file, { location: { file }, evidence: "The protected path changed in the selected comparison." });
      }
    } else if (rule.kind === "cycle") {
      const accepted = (file: string) => (!rule.scope || matches(file, rule.scope)) && !matches(file, rule.ignore);
      const scoped = links.filter((edge) => accepted(edge.file) && accepted(edge.imports ?? ""));
      for (const group of findCycles(scoped)) {
        const members = [...group].sort();
        const allowed = new Set(members);
        const link = scoped.find((edge) => edge.kind !== "dynamic-import" && allowed.has(edge.from.slice(5)) && allowed.has(edge.to.slice(5)));
        if (link) {
          const internal = scoped.filter((edge) => edge.kind !== "dynamic-import" && allowed.has(edge.from.slice(5)) && allowed.has(edge.to.slice(5)));
          const tail = link.from === link.to ? [] : traceRelations(internal, link.to, "out", Math.min(members.length, 24))
            .find(({ id }) => id === link.from)?.chain;
          emit(members.join("|"), { location: { file: link.file, line: link.line, column: link.column },
            members: members.slice(0, 25), target: link.imports, relation: link.kind, evidence: "Compiler-resolved static module cycle.",
            ...(tail ? { path: [link, ...tail].map(({ file, line, column, to }) => ({ file, line, column, to: to.slice(5) })) } : {}) });
        }
      }
    } else {
      for (const edge of edges) {
        const target = edge.imports ?? edge.to;
        if (!matches(edge.file, rule.from) || (rule.relations && !rule.relations.some((kind) => kind === edge.kind))) continue;
        const denied = matches(target, rule.deny);
        if (!denied && (!rule.allow || matches(target, rule.allow))) continue;
        const { file, line, column } = edge;
        const exception = rule.except?.find(({ from, to }) => matches(file, [from]) && matches(target, [to]));
        if (exception) {
          exemptionCount++;
          if (exemptions.length < 50) exemptions.push({ ruleId: rule.id, file, line, column, target, reason: exception.reason });
          continue;
        }
        emit([file, target, edge.kind].join("|"), { location: { file, line, column },
          path: [{ file, line, column, to: target }],
          target, relation: edge.kind, evidence: denied ? "Compiler-resolved edge matches a denied target." :
            "Compiler-resolved edge is outside the allowed targets." });
      }
    }
  }
  return { output, exemptions, exemptionCount };
}

export function inspectArchitecture(index: IndexState, before?: Snapshot, touched: string[] = []) {
  const settings = architectureRules(index.project.root);
  const oldEdges = (before?.relations ?? []).filter((edge): edge is Link => "imports" in edge);
  const { output: active, exemptions, exemptionCount } = collect(settings.rules, index.graph.local, index.graph.external, touched);
  const previous = before ? collect(settings.rules, oldEdges, before.external ?? [], []).output : [];
  const beforeIds = new Set(previous.map(({ id }) => id));
  const currentIds = new Set(active.map(({ id }) => id));
  const layers = settings.layers.map((layer) => ({ id: layer.id, name: layer.name, files: 0 }));
  const linked = new Map<string, string>();
  for (const file of index.project.sourceNames) {
    const at = settings.layers.findIndex(({ paths }) => matches(file, paths));
    if (at < 0) continue;
    linked.set(file, layers[at].id);
    layers[at].files += 1;
  }
  const violations = new Set(active.filter(({ kind }) => kind === "dependency")
    .map(({ location, target }) => JSON.stringify([location.file, location.line, location.column, target])));
  const connections = new Map<string, { from: string; to: string; count: number; violations: number }>();
  for (const edge of index.graph.local) {
    const from = linked.get(edge.file), to = linked.get(edge.imports);
    if (!from || !to || from === to) continue;
    const key = from + ":" + to;
    const value = connections.get(key) ?? { from, to, count: 0, violations: 0 };
    value.count += 1;
    value.violations += Number(violations.has(JSON.stringify([edge.file, edge.line, edge.column, edge.imports])));
    connections.set(key, value);
  }
  const unresolved = index.graph.uncertain.filter(({ file, kind }) => kind !== "calls" && settings.rules.some((rule) =>
    rule.enabled && rule.kind !== "protected" && architectureRuleApplies(rule, file)));
  return { settings, violations: active, added: before ? active.filter(({ id }) => !beforeIds.has(id)) : [],
    existing: active.filter(({ id }) => beforeIds.has(id)), resolved: previous.filter(({ id }) => !currentIds.has(id)),
    exemptions, exemptionCount, unresolved: unresolved.slice(0, 40), unresolvedCount: unresolved.length,
    compared: !!before, policyChanged: !!before && (before.files[rulesFile]?.hash ?? null) !== settings.hash,
    externalHistory: !before || before.external !== undefined,
    diagram: { layers, connections: [...connections.values()] } };
}
