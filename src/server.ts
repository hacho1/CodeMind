import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { Collaboration } from "./collaboration.ts";
import { registerCollaboration } from "./mcp-collaboration.ts";
import { Contracts } from "./contracts.ts";
import { registerContracts } from "./mcp-contracts.ts";
import { Arena } from "./arena.ts";
import { registerArena } from "./mcp-arena.ts";
import { Verification, verificationQuery } from "./verification.ts";
import { registerAnalysis } from "./mcp-analysis.ts";
import { containsSecret } from "./project-store.ts";
import { relatedTests, testEvidenceCurrent } from "./guardian.ts";
import { checkProject } from "./project.ts";
import { changedFiles, dependencies, inspectImpact, nodeDetails, overview, page, searchSymbols } from "./queries.ts";
import { readState, recordAgentEvent, type AgentEvent } from "./state.ts";
import { Workspace } from "./workspace.ts";
import { measured, measuredAsync, traceQuery } from "./performance.ts";
import { exposesTool, toolProfiles, type ToolProfile } from "./tool-profiles.ts";
import { changeKinds } from "./impact-ranking.ts";
import { analysisScopeSchema } from "./analysis-scope.ts";

const [directory, ...extra] = process.argv.slice(2);
const profiles = extra.filter((flag) => flag.startsWith("--profile="));
const scopes = extra.filter((flag) => flag.startsWith("--scope="));
const profile = (profiles[0]?.slice("--profile=".length) ?? "full") as ToolProfile;
if (!directory || new Set(extra).size !== extra.length || profiles.length > 1 || scopes.length > 1 || !toolProfiles.includes(profile) ||
  extra.some((flag) => flag !== "--allow-writes" && !profiles.includes(flag) && !scopes.includes(flag))) {
  throw new Error("Usage: node src/server.ts <project-directory> [--profile=essential|collaboration|full] [--allow-writes] [--scope=<JSON>]");
}
const allowWrites = extra.includes("--allow-writes");
const workspace = new Workspace(directory, undefined, { scope: scopes[0] ? analysisScopeSchema.parse(JSON.parse(scopes[0].slice(8))) : undefined });
const serverVersion: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const collaboration = new Collaboration(workspace);
const session = randomUUID();
let client: string | undefined;
let started = false;
let loggingError = false;

function record(type: AgentEvent["type"], fields: Partial<AgentEvent> = {}) {
  try {
    recordAgentEvent(workspace.root, { at: new Date().toISOString(), session, pid: process.pid, serverVersion, type, client, ...fields });
  } catch (error) {
    if (!loggingError) console.error("CodeMind activity journal unavailable:", error instanceof Error ? error.message : String(error));
    loggingError = true;
  }
}

process.once("exit", () => { if (started) record("end"); collaboration.close(); workspace.close(); });
const noArgs = z.object({});
const text = z.string().trim().min(1).max(500);
const pagination = { offset: z.number().int().min(0).max(1_000_000).optional(), limit: z.number().int().min(1).max(50).optional() };
const count = z.number().int().nonnegative();
const location = z.object({ file: z.string(), line: z.number().int().positive(), column: z.number().int().positive() });
const symbol = location.extend({ id: z.string(), name: z.string(), qualifiedName: z.string(), kind: z.string() }).passthrough();
const relation = location.extend({ from: z.string(), to: z.string(), kind: z.string(), evidence: z.string() }).passthrough();
const trail = z.object({ id: z.string(), chain: z.array(relation) });
const indexStatus = z.object({
  state: z.enum(["indexing", "stale", "ready", "error", "paused"]), revision: count, watching: z.boolean(),
}).passthrough();
const diagnostic = z.object({ code: count, category: z.string(), message: z.string(), location: location.optional() });
const pageOf = <T extends z.ZodType>(items: T) => z.object({
  total: count, offset: count, limit: count, items: z.array(items), nextOffset: count.nullable(),
}).passthrough();
const impactFile = z.object({ file: z.string(), referenceCount: count, references: z.array(location) });
const importEvidence = location.extend({ imports: z.string(), specifier: z.string(), kind: z.string().optional() });
const dependencyInput = z.object({
  id: text, depth: z.number().int().min(1).max(5).optional(), kind: text.optional(), ...pagination,
});

serveStdio(() => {
  const server = new McpServer({ name: "CodeMind", version: serverVersion }, { maxToolInputElements: 256 });
  const useClient = () => {
    const declaredName = server.server.getClientVersion()?.name;
    if (declaredName && !containsSecret(declaredName)) client ??= declaredName.slice(0, 120);
    if (!started) { started = true; record("start"); }
  };
  server.server.oninitialized = useClient;
  workspace.startWatching();

  function tool<I extends z.ZodObject, O extends z.ZodObject>(
    name: string, description: string, inputSchema: I, outputSchema: O, run: (args: z.output<I>) => object | Promise<object>, readOnly = true,
  ) {
    if (!exposesTool(profile, name) || !readOnly && !allowWrites) return;
    server.registerTool(name, {
      description, inputSchema: inputSchema as z.ZodObject, outputSchema: outputSchema as z.ZodObject,
      annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
    }, (args) => traceQuery(name, async () => {
      useClient();
      const start = performance.now();
      let status: "ok" | "error" = "error";
      let errorText: string | undefined;
      let contextBytes: number | undefined;
      try {
        const value = await measuredAsync("toolHandler", async () => run(inputSchema.parse(args)));
        const result = measured("outputValidation", () => outputSchema.parse(value)) as Record<string, unknown>;
        const serialized = measured("serialization", () => JSON.stringify(result));
        if (Buffer.byteLength(serialized) > 512 * 1024) throw new Error("Response exceeds 512 KiB. Use a smaller page or narrower scope.");
        status = "ok";
        if (name === "get_relevant_context" && typeof result.bytes === "number") contextBytes = result.bytes;
        return { content: [{ type: "text", text: serialized }], structuredContent: result };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errorText = containsSecret(message) ? "Tool operation failed" : message.slice(0, 220);
        throw new Error(errorText);
      } finally {
        measured("journal", () =>
          record("call", { tool: name, status, elapsedMs: Math.round(performance.now() - start), error: errorText, contextBytes }));
      }
    }));
  }

  tool("get_project_overview", "Summarize TypeScript files, symbols, relationship types, imported packages, and detected module cycles.", noArgs,
    z.object({ name: z.string(), index: indexStatus, fileCount: count, symbolCount: count, relationCount: count }).passthrough(),
    async () => {
      const index = await workspace.query();
      const result = measured("queryWork", () => overview(index, workspace.status));
      return {
        ...result,
        folderCount: result.folders.length, folders: result.folders.slice(0, 24),
        packageCount: result.packages.length, packages: result.packages.slice(0, 24),
      };
    });

  tool("search_symbols", "Search compiler-resolved declarations in the current project. Returns paginated symbol IDs.", z.object({
    query: text.optional(), folder: text.optional(), kind: text.optional(), ...pagination,
  }), pageOf(symbol), async (args) => {
    const index = await workspace.query();
    return { ...measured("queryWork", () => searchSymbols(index, args)), index: {
      revision: workspace.status.revision, fingerprint: index.snapshot.fingerprint, freshness: workspace.status.freshness,
    } };
  });

  tool("get_symbol_details", "Find an indexed symbol or file by ID. A short source excerpt is available on request.", z.object({
    id: text, includeCode: z.boolean().optional(), startLine: z.number().int().positive().optional(),
  }), symbol, async ({ id, includeCode, startLine }) => nodeDetails(await workspace.query(), id, includeCode, startLine));

  for (const direction of ["out", "in"] as const) {
    tool(direction === "out" ? "get_dependencies" : "get_dependents",
      "Trace compiler-confirmed " + (direction === "out" ? "outgoing dependencies" : "incoming dependents") + " from an indexed file or symbol ID.",
      dependencyInput, pageOf(trail).extend({ id: z.string(), direction: z.enum(["in", "out"]) }),
      async (query) => dependencies(await workspace.query(), query, direction));
  }

  tool("analyze_change_impact", "Find TypeScript references and downstream evidence before changing a shared symbol.", z.object({
    symbol: z.string().trim().min(1).max(200), file: text.optional(), line: z.number().int().positive().optional(),
    depth: z.number().int().min(0).max(5).optional(), includeDiagnostics: z.boolean().optional(), changeKind: z.enum(changeKinds).optional(), ...pagination,
  }), z.object({
    target: location.extend({ symbol: z.string() }), directFileCount: count, direct: z.array(impactFile),
    indirectFileCount: count, indirect: z.array(z.object({ file: z.string(), chain: z.array(importEvidence) })),
    relatedSymbols: pageOf(trail),
  }).passthrough(), async (args) => inspectImpact(await workspace.query(), args));

  tool("get_changed_files", "List tracked file changes and branch transitions observed since the MCP process started.", z.object(pagination),
    pageOf(z.object({ path: z.string(), kind: z.string(), revision: count, author: z.literal("unknown") }).passthrough()),
    (query) => { workspace.refresh(); return changedFiles(workspace, query); });

  tool("validate_changes", "Check current TypeScript pre-emit diagnostics without running project scripts.", noArgs, z.object({
    passed: z.boolean(), errorCount: count, diagnosticCount: count, diagnostics: z.array(diagnostic),
  }).passthrough(), async () => {
    const index = await workspace.query();
    return measured("diagnostics", () => checkProject(index.project));
  });

  tool("get_index_status", "Read the current index revision, freshness and file watcher status.", noArgs, indexStatus,
    async () => {
      try { await workspace.query(); } catch { /* Return the captured index error. */ }
      return workspace.status;
    });

  tool("get_related_tests", "Find statically related test files included in the project tsconfig. This does not run tests.",
    z.object({ files: z.array(text).min(1).max(20), ...pagination }),
    pageOf(z.object({ file: z.string(), related: z.boolean(), evidence: z.array(z.string()) })),
    ({ files, ...bounds }) => page(relatedTests(workspace.refresh(), files, []), bounds));

  tool("get_validation_report", "Read the saved Guardian report summary. The dashboard runs approved tests.",
    noArgs, z.object({ available: z.boolean(), at: z.string().optional(), current: z.boolean().optional() }).passthrough(),
    () => {
      const saved = readState<Awaited<ReturnType<typeof import("./guardian.ts").verify>>>(workspace.root, "validation.json", workspace.scopeKey);
      if (!saved) return { available: false };
      const current = workspace.refresh().snapshot.fingerprint === saved.fingerprint &&
        (!saved.tests?.fingerprints || testEvidenceCurrent(workspace.root, saved.tests.fingerprints));
      return {
        available: true, at: saved.at, current: current && saved.current, baselineAt: saved.baselineAt,
        diagnostics: saved.diagnostics, tests: saved.tests && { passed: saved.tests.passed, exitCode: saved.tests.exitCode },
        needsFix: saved.needsFix.slice(0, 25), review: saved.review.slice(0, 15), architecture: saved.architecture,
        unverified: saved.unverified,
      };
    });

  registerCollaboration(tool, collaboration, () => ({ channel: "mcp", label: client ?? "unknown-client", session }),
    allowWrites && profile !== "essential", profile);
  registerAnalysis(tool, workspace, collaboration);
  const contracts = new Contracts(workspace, () => collaboration.store);
  const actor = () => ({ channel: "mcp" as const, label: client ?? "unknown-client", session });
  registerContracts(tool, contracts, actor);
  const arena = new Arena(workspace, collaboration, contracts);
  registerArena(tool, arena, actor);
  const verification = new Verification(contracts, arena);
  tool("get_verification_gaps", "Read verification coverage for the active approved contract. Use gaps, coverage or detail to inspect evidence and next steps. Arena requires an authorized invitation. This tool does not execute tests.",
    verificationQuery, z.object({ available: z.boolean() }).passthrough(), (input) => verification.read(input, profile, actor()));
  return server;
});
