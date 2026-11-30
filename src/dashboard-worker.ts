import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { z } from "zod";
import { Collaboration, acceptInput, conflictInput, finishInput, handoffInput, handoffQuery, idInput, memoryQuery, progressInput, recordMemoryInput, startTaskInput, taskQuery } from "./collaboration.ts";
import { applyRegistration, bridgeApply, bridgePreview, hub, previewRegistration } from "./agent-config.ts";
import { contextInput, relevantContext } from "./context.ts";
import { changeKinds } from "./impact-ranking.ts";
import { baseline, captureBaseline, snapshotDiff, testEvidenceCurrent, testPolicy, verify } from "./guardian.ts";
import { dependencies, graphView, inspectImpact, liveHistory, nodeDetails, overview, searchSymbols } from "./queries.ts";
import { agentActivity, readState } from "./state.ts";
import { Workspace } from "./workspace.ts";
import { architectureRules } from "./architecture.ts";
import { architectureReport, changeRisks } from "./inspection.ts";
import { structure, workspacePackages } from "./workspace-queries.ts";
import { analysisPage } from "./mcp-analysis.ts";

if (!parentPort) throw new Error("CodeMind dashboard needs an analysis worker.");
const channel = parentPort;
const { root, tests, cancellation } = workerData as { root: string; tests: string[]; cancellation: Int32Array };
const serverEntry = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./server.ts" : "./server.js", import.meta.url));
const workspace = new Workspace(root, (status) => channel.postMessage({ status }), { cancelled: () => Atomics.load(cancellation, 0) !== 0 });
const approved = testPolicy(workspace.root, tests);
workspace.startWatching();
try { workspace.refresh(); } catch { /* Keep an index error visible in the dashboard. */ }

let storedError = "";
function readSaved() {
  try {
    const saved = baseline(workspace.root);
    return saved && { at: saved.snapshot.capturedAt, errors: saved.compiler.errorCount };
  } catch (error) {
    storedError = String(error);
    return null;
  }
}
let baselineInfo = readSaved();
let report: Awaited<ReturnType<typeof verify>> | null = null;
try { report = readState(workspace.root, "validation.json"); } catch (error) { storedError = String(error); }
let verifying = false;

const text = z.string().max(500);
const id = text.min(1);
const operation = z.discriminatedUnion("name", [
  z.object({ name: z.literal("workspace") }),
  z.object({ name: z.literal("map"), mode: z.enum(["files", "symbols"]), id: id.optional(), query: text.optional(), folder: text.optional(), taskId: z.uuid().optional(),
    offset: z.number().int().min(0).max(75_000).optional(), depth: z.number().int().min(1).max(4).optional(),
    kind: text.optional(), scope: z.enum(["project", "changes", "task", "impact"]).optional(), impactFiles: z.array(text).max(70).optional() }),
  z.object({ name: z.literal("details"), id, startLine: z.number().int().positive().optional() }),
  z.object({ name: z.literal("search"), query: text.optional() }),
  z.object({ name: z.literal("impact"), symbol: id, file: id, line: z.number().int().positive(),
    includeDiagnostics: z.boolean().optional(), changeKind: z.enum(changeKinds).optional(), ...analysisPage }),
  z.object({ name: z.literal("diff"), revision: z.number().int().positive(), file: id }),
  z.object({ name: z.literal("baseline") }),
  z.object({ name: z.literal("verify"), tests: z.boolean() }),
  z.object({ name: z.literal("report") }),
  z.object({ name: z.literal("architecture"), ...analysisPage }),
  z.object({ name: z.literal("change_risks"), ...analysisPage }),
  z.object({ name: z.literal("performance"), ...analysisPage }),
  z.object({ name: z.literal("packages"), ...analysisPage }),
]);

const localUser = { channel: "dashboard", label: "local-user" } as const;
const collaboration = new Collaboration(workspace);
const collaborationOperation = z.discriminatedUnion("name", [
  z.object({ name: z.literal("collab_memory"), input: memoryQuery }),
  z.object({ name: z.literal("collab_record_memory"), input: recordMemoryInput }),
  z.object({ name: z.literal("collab_tasks"), input: taskQuery }),
  z.object({ name: z.literal("collab_task"), input: idInput }),
  z.object({ name: z.literal("collab_start"), input: startTaskInput }),
  z.object({ name: z.literal("collab_progress"), input: progressInput }),
  z.object({ name: z.literal("collab_finish"), input: finishInput }),
  z.object({ name: z.literal("collab_handoffs"), input: handoffQuery }),
  z.object({ name: z.literal("collab_handoff"), input: idInput }),
  z.object({ name: z.literal("collab_create_handoff"), input: handoffInput }),
  z.object({ name: z.literal("collab_accept"), input: acceptInput }),
  z.object({ name: z.literal("collab_context"), input: contextInput }),
  z.object({ name: z.literal("collab_conflicts"), input: conflictInput }),
  z.object({ name: z.literal("collab_agents") }),
  z.object({ name: z.literal("collab_setup_preview"), input: bridgePreview }),
  z.object({ name: z.literal("collab_setup_apply"), input: bridgeApply }),
]);

async function handleCollaboration(value: unknown) {
  const action = collaborationOperation.parse(value);
  switch (action.name) {
    case "collab_memory": return collaboration.memory(action.input);
    case "collab_record_memory": return collaboration.recordMemory(action.input, localUser);
    case "collab_tasks": return collaboration.tasks(action.input);
    case "collab_task": return collaboration.task(action.input.id);
    case "collab_start": return collaboration.start(action.input, localUser);
    case "collab_progress": return collaboration.progress(action.input, localUser);
    case "collab_finish": return collaboration.finish(action.input, localUser);
    case "collab_handoffs": return collaboration.handoffs(action.input);
    case "collab_handoff": return collaboration.handoff(action.input.id);
    case "collab_create_handoff": return collaboration.createHandoff(action.input, localUser);
    case "collab_accept": return collaboration.accept(action.input, localUser);
    case "collab_context": {
      const start = performance.now();
      return relevantContext(collaboration, action.input, approved, await collaboration.query(), start);
    }
    case "collab_conflicts": return collaboration.conflicts(action.input);
    case "collab_agents": return hub(collaboration, workspace.root, serverEntry);
    case "collab_setup_preview": return previewRegistration(workspace.root, serverEntry, action.input);
    case "collab_setup_apply": return applyRegistration(collaboration, workspace.root, serverEntry, action.input);
  }
}

function collaborationVersion() {
  try { return collaboration.store.version(); }
  catch { return null; }
}

async function dispatch(value: unknown) {
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string" && value.name.startsWith("collab_")) return handleCollaboration(value);
  const request = operation.parse(value);
  const index = workspace.current;
  switch (request.name) {
    case "workspace": {
      const activeReport = report && {
        at: report.at, errors: report.compiler.errorCount,
        newErrors: report.diagnostics.introduced.total,
        current: report.current && baselineInfo?.at === report.baselineAt && workspace.status.state === "ready" &&
          index?.snapshot.fingerprint === report.fingerprint &&
          (!report.tests?.fingerprints || testEvidenceCurrent(workspace.root, report.tests.fingerprints)),
      };
      return {
        root: workspace.root, name: basename(workspace.root), status: workspace.status, serverEntry,
        overview: index && overview(index, workspace.status), live: liveHistory(workspace),
        baseline: baselineInfo, collaborationVersion: collaborationVersion(), report: activeReport, activity: agentActivity(workspace.root), verifying, storedError,
        testPolicy: { files: approved, command: approved.length ? [process.execPath, "--test", ...approved] : null, cwd: workspace.root },
      };
    }
    case "map": {
      const edited = new Set(workspace.changes.at(-1)?.changes.files.map(({ path }) => path));
      const relevant = request.taskId ? collaboration.task(request.taskId).task.files : [];
      const only = request.scope === "changes" ? [...edited] : request.scope === "task" ? relevant : request.scope === "impact" ? request.impactFiles ?? [] : undefined;
      const map = graphView(index ?? workspace.refresh(), { ...request, only });
      return { ...map, nodes: map.nodes.map((node) => ({
        ...node, modified: edited.has(node.file), taskTarget: relevant.includes(node.file),
      })) };
    }
    case "details": {
      const current = index ?? workspace.refresh();
      return {
        node: nodeDetails(current, request.id, true, request.startLine),
        outgoing: dependencies(current, { id: request.id, depth: 2, limit: 18 }, "out"),
        incoming: dependencies(current, { id: request.id, depth: 2, limit: 18 }, "in"),
      };
    }
    case "search": return searchSymbols(index ?? workspace.refresh(), { query: request.query, limit: 30 });
    case "impact": return inspectImpact(await workspace.query(), request);
    case "diff": {
      const batch = workspace.changes.find(({ revision }) => revision === request.revision);
      const file = batch?.changes.files.find(({ path }) => path === request.file);
      if (!batch || !file) throw new Error("The change no longer appears in this session.");
      return snapshotDiff(batch.before, batch.after, file.path, file.from);
    }
    case "baseline": {
      if (verifying) throw new Error("Wait for the current verification.");
      const saved = captureBaseline(workspace);
      baselineInfo = { at: saved.capturedAt, errors: saved.errors };
      storedError = "";
      return saved;
    }
    case "verify":
      if (verifying) throw new Error("Verification is already running.");
      verifying = true;
      try {
        report = await verify(workspace, approved, request.tests);
        return report;
      } finally { verifying = false; }
    case "report": return report;
    case "architecture": return { report: architectureReport(workspace, request), rules: architectureRules(workspace.root).rules.slice(0, 30) };
    case "change_risks": return changeRisks(workspace, request, collaboration);
    case "performance": return structure(workspace, request);
    case "packages": return workspacePackages(workspace, request);
  }
}
channel.on("message", async ({ id, operation, control }) => {
  if (control) {
    try { workspace.refresh(); } catch { /* The progress channel carries paused and failed states. */ }
    return;
  }
  try { channel.postMessage({ id, data: await dispatch(operation) }); }
  catch (error) { channel.postMessage({ id, error: error instanceof Error ? error.message : String(error) }); }
});
