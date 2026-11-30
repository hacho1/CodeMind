import { z } from "zod";
import { architectureRules, architectureSchema } from "./architecture.ts";
import { architectureReport, changeRisks } from "./inspection.ts";
import type { Collaboration } from "./collaboration.ts";
import type { Register } from "./mcp-collaboration.ts";
import { page } from "./queries.ts";
import { relativeFile } from "./project-store.ts";
import { capabilities, dependencyPath, graphChanges, indexEvidence, structure, workspacePackages } from "./workspace-queries.ts";
import type { Workspace } from "./workspace.ts";

const n = z.number().int().nonnegative();
const queryText = z.string().trim().min(1).max(500);
export const analysisPage = { offset: n.max(100_000).optional(), limit: n.min(1).max(30).optional() };
const index = z.object({ revision: n, state: z.string(), fingerprint: z.string(), commit: z.string().nullable().optional() });
const paged = <T extends z.ZodType>(item: T) => z.object({ total: n, offset: n, limit: n, nextOffset: n.nullable(), items: z.array(item) });
const location = z.object({ file: z.string(), line: n.optional(), column: n.optional() });
const violation = z.object({ id: z.string(), ruleId: z.string(), ruleName: z.string(), severity: z.enum(["error", "warning", "info"]),
  kind: z.enum(["dependency", "cycle", "protected"]), location, target: z.string().optional(),
  relation: z.string().optional(), evidence: z.string(), members: z.array(z.string()).optional(),
  path: z.array(location.extend({ to: z.string() })).optional() });
const relation = location.extend({ from: z.string(), to: z.string(), kind: z.string(), evidence: z.string() }).passthrough();
const state = z.enum(["valid", "invalid", "missing"]);
const languages = z.object({ typescript: n, javascript: n });
const indexOnly = z.object({ index });

export function registerAnalysis(register: Register, workspace: Workspace, collaboration: Collaboration) {
  register("get_project_structure", "Read configured compiler scopes, detected languages and paths outside the code index.",
    z.strictObject(analysisPage), indexOnly.extend({
      languages, configs: paged(z.object({ id: z.string(), directory: z.string(), roots: n, references: n, allowJs: z.boolean(), checkJs: z.boolean() })),
      outsideScope: paged(z.string()), notes: z.array(z.string()),
    }).passthrough(), (args) => structure(workspace, args));
  register("get_workspace_packages", "List workspace packages with compiler-confirmed dependency connections and sample locations.",
    z.strictObject(analysisPage), indexOnly.extend({
      packages: paged(z.object({ name: z.string(), directory: z.string(), manifest: z.string(), configs: z.array(z.string()), files: n })),
      connections: paged(z.object({ from: z.string(), to: z.string(), count: n, file: z.string(), line: n })),
    }), (args) => workspacePackages(workspace, args));
  register("get_analyzer_capabilities", "Report language coverage, compiler version, and detected indexed languages.",
    z.strictObject({}), indexOnly.extend({ engine: z.string(), version: z.string(), detected: languages,
      scope: z.array(z.string()), languages: z.array(z.object({ id: z.string(), level: z.string(), extensions: z.array(z.string()), coverage: z.string() })),
    }), () => capabilities(workspace));
  register("get_architecture_rules", "Read user-defined architecture rules before modifying code. Scope them to project files or a saved task.",
    z.strictObject({ file: queryText.optional(), files: z.array(queryText).min(1).max(32).optional(), taskId: z.uuid().optional(), ...analysisPage }), indexOnly.extend({
      path: z.string(), state, error: z.string().nullable(), hash: z.string().nullable(),
      layers: z.array(z.object({ id: z.string(), name: z.string(), paths: z.array(z.string()) })), rules: paged(architectureSchema.shape.rules.element),
    }), async ({ file, files, taskId, ...bounds }) => {
    const view = taskId ? await collaboration.query() : undefined;
    const current = view?.index ?? await workspace.query();
    const targets = [...(file ? [file] : []), ...(files ?? []), ...(taskId ? collaboration.task(taskId, view).task.files : [])]
      .map((target) => relativeFile(workspace.root, target));
    const { rules, ...rest } = architectureRules(workspace.root, file || files || taskId ? targets : undefined);
    return { index: indexEvidence(workspace, current), ...rest, rules: page(rules, bounds) };
  });
  register("check_architecture_violations", "Check compiler-resolved dependencies, static cycles and protected changes against local rules and a saved baseline.",
    z.strictObject(analysisPage), indexOnly.extend({
      configuration: z.object({ path: z.string(), state, error: z.string().nullable(), rules: n }),
      compared: z.boolean(), policyChanged: z.boolean(), externalHistory: z.boolean(),
      diagram: z.object({ layers: z.array(z.object({ id: z.string(), name: z.string(), files: n })),
        connections: z.array(z.object({ from: z.string(), to: z.string(), count: n, violations: n })) }),
      violations: paged(violation), added: paged(violation), existing: paged(violation), resolved: paged(violation),
      exemptions: z.array(location.extend({ ruleId: z.string(), target: z.string(), reason: z.string() })), exemptionCount: n,
      unresolved: z.array(location.extend({ kind: z.string(), evidence: z.string() })), unresolvedCount: n,
    }), (args) => architectureReport(workspace, args));
  register("get_change_risks", "Review API and relation changes, static cycles, policy violations and real Guardian evidence.",
    z.strictObject(analysisPage), indexOnly.extend({
      basis: z.enum(["guardian-baseline", "live-batch", "current-git"]), files: paged(z.string()),
      publicChanges: paged(location.extend({ id: z.string(), change: z.enum(["added", "removed", "signature"]) }).passthrough()),
      removedSymbols: paged(location.extend({ id: z.string() }).passthrough()),
      changedRelations: z.object({ added: z.object({ total: n, items: z.array(relation) }), removed: z.object({ total: n, items: z.array(relation) }) }).nullable(),
      referenced: paged(z.object({ file: z.string(), total: n, examples: z.array(z.string()) })),
      newCycles: paged(z.object({ total: n, files: z.array(z.string()) })),
      architecture: z.object({ state, compared: z.boolean(), issues: paged(violation) }),
      recordsToReview: paged(z.object({ kind: z.enum(["memory", "task"]), id: z.uuid(), title: z.string(), files: z.array(z.string()) })),
      validation: z.object({ current: z.boolean(), typeErrors: n, testExit: z.number().int().nullable(), testsRun: z.boolean(), at: z.string() }).nullable(),
      unverified: z.array(z.string()),
    }), (args) => changeRisks(workspace, args, collaboration));
  register("get_dependency_path", "Find one shortest static path between two indexed file or symbol IDs.",
    z.strictObject({ from: queryText, to: queryText, kind: queryText.optional(), depth: n.min(1).max(5).optional() }),
    indexOnly.extend({ from: z.string(), to: z.string(), depth: n, found: z.boolean(), path: z.array(relation) }),
    ({ from, to, depth, kind }) => dependencyPath(workspace, from, to, depth, kind));
  register("get_graph_changes", "Read recent observed graph changes by revision. Source text is omitted.",
    z.strictObject({ ...analysisPage, revision: n.min(1).optional() }), indexOnly.extend({
      observedRevision: n.nullable(), changes: z.object({ branchChanged: z.boolean() }).passthrough().nullable(),
    }), (args) => graphChanges(workspace, args));
}
