import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { z } from "zod";
import { Collaboration, acceptInput, conflictInput, finishInput, handoffInput, handoffQuery, idInput, memoryQuery, progressInput, recordMemoryInput, startTaskInput, taskQuery } from "./collaboration.ts";
import { applyRegistration, bridgeAgent, bridgeApply, bridgePreview, hub, previewRegistration, probeRegistration } from "./agent-config.ts";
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
import { analysisScopeSchema, excludedByScope } from "./analysis-scope.ts";
import { compilerCompatibility } from "./compiler-compatibility.ts";
import { previewRules, readRuleDraft, saveRules } from "./rule-editor.ts";
import { seedDemo } from "./demo.ts";
import { Contracts } from "./contracts.ts";
import { contractDecision, contractDetail, contractReview, contractSpec, contractVersion } from "./contract-schema.ts";
import { contractSuggestions, smartTemplates } from "./contract-suggestions.ts";
import { contractDemo, demoSteps } from "./contract-demo.ts";
import { Arena } from "./arena.ts";
import { arenaCreate, arenaDecision, arenaId, arenaParticipantOutcome, arenaReview, arenaRotate } from "./arena-schema.ts";
import { completeArenaDemo, prepareArenaDemo } from "./arena-demo.ts";
import { arenaReport, revisionInstructions } from "./arena-report.ts";
import { Verification, verificationDecision, verificationReport, verificationSelect } from "./verification.ts";
import { GuidedDemo, demoAction } from "./guided-demo.ts";
import { companionObserver } from "./companion-observation.ts";

if (!parentPort) throw new Error("CodeMind dashboard needs an analysis worker.");
const channel = parentPort;
const { root, tests, cancellation, scope, demo, desktop } = workerData as {
  root: string; tests: string[]; cancellation: Int32Array; scope?: unknown; demo?: boolean; desktop?: boolean;
};
const serverEntry = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./server.ts" : "./server.js", import.meta.url));
const workspace = new Workspace(root, (status) => channel.postMessage({ status }), {
  scope: analysisScopeSchema.parse(scope ?? {}), cancelled: () => Atomics.load(cancellation, 0) !== 0,
});
const approved = testPolicy(workspace.root, tests.filter((file) => !excludedByScope(workspace.scope, file.replaceAll("\\", "/"))));
workspace.startWatching();
try { workspace.refresh(); } catch { /* Keep an index error visible in the dashboard. */ }

let storedError = "";
function readSaved() {
  try {
    const saved = baseline(workspace.root, workspace.scopeKey);
    return saved && { at: saved.snapshot.capturedAt, errors: saved.compiler.errorCount };
  } catch (error) {
    storedError = String(error);
    return null;
  }
}
let baselineInfo = readSaved();
let report: Awaited<ReturnType<typeof verify>> | null = null;
try { report = readState(workspace.root, "validation.json", workspace.scopeKey); } catch (error) { storedError = String(error); }
let verifying = false;
const closing = new AbortController();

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
  z.object({ name: z.literal("rules_open") }),
  z.object({ name: z.literal("rules_preview"), text: z.string().max(65_536) }),
  z.object({ name: z.literal("rules_save"), text: z.string().max(65_536), expectation: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.object({ name: z.literal("change_risks"), ...analysisPage }),
  z.object({ name: z.literal("performance"), ...analysisPage }),
  z.object({ name: z.literal("packages"), ...analysisPage }),
]);

const localUser = { channel: "dashboard", label: "local-user" } as const;
const collaboration = new Collaboration(workspace);
const contracts = new Contracts(workspace, () => collaboration.store, approved);
const arena = new Arena(workspace, collaboration, contracts);
const unified = new Verification(contracts, arena);
const observeCompanion = companionObserver(workspace, contracts, unified, arena);
const guidedDemo = demo && desktop ? new GuidedDemo(workspace.root, contracts, unified) : null;
if (demo && workspace.current) {
  try { seedDemo(workspace.root, collaboration); }
  catch (error) { storedError = String(error); }
}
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
  z.object({ name: z.literal("collab_setup_probe"), input: z.object({ agent: bridgeAgent }).strict() }),
]);

const contractOperation = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("contract_list"), taskId: z.uuid().optional(),
    offset: z.number().int().min(0).max(10_000).optional(), limit: z.number().int().min(1).max(30).optional() }),
  z.strictObject({ name: z.literal("contract_detail"), input: contractDetail }),
  z.strictObject({ name: z.literal("contract_preview"), spec: contractSpec }),
  z.strictObject({ name: z.literal("contract_save"), spec: contractSpec, from: contractVersion.optional() }),
  z.strictObject({ name: z.literal("contract_suggestions"), input: z.strictObject({
    template: z.enum(smartTemplates).optional(), request: z.string().max(1800), query: z.string().max(320),
    files: z.array(z.string().max(320)).max(16),
  }) }),
  z.strictObject({ name: z.literal("contract_approve"), input: contractVersion, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ name: z.literal("contract_decision"), input: contractDecision }),
  z.strictObject({ name: z.literal("contract_validate"), input: contractVersion, runTests: z.boolean() }),
  z.strictObject({ name: z.literal("contract_review"), input: contractReview }),
  z.strictObject({ name: z.literal("contract_demo"), step: z.enum(demoSteps) }),
]);

function handleContract(value: unknown) {
  const action = contractOperation.parse(value);
  if (action.name === "contract_list") return { ...contracts.list(action), desktop: Boolean(desktop), demo: Boolean(demo), approved };
  if (action.name === "contract_detail") return contracts.detail(action.input);
  if (!desktop) throw new Error("Use the CodeMind desktop app to approve, run, or edit contracts.");
  switch (action.name) {
    case "contract_suggestions": {
      const previous = contracts.list().items.filter(({ scopeMatches, status }) => scopeMatches && status !== "draft" && status !== "cancelled")
        .flatMap(({ id }) => contracts.detail({ id, section: "summary", offset: 0, limit: 1 })?.contract?.spec.protected ?? []);
      return contractSuggestions(workspace, action.input, approved, previous);
    }
    case "contract_preview": return contracts.preview(action.spec);
    case "contract_save": return contracts.save(action.spec, action.from);
    case "contract_approve": return contracts.approve(action.input, action.fingerprint);
    case "contract_decision": return contracts.decision(action.input);
    case "contract_validate": return contracts.validate(action.input, action.runTests, closing.signal);
    case "contract_review": return contracts.review(action.input);
    case "contract_demo": {
      if (!demo) throw new Error("Open the CodeMind-managed Inventory demo first.");
      return contractDemo(workspace.root, action.step);
    }
  }
}

const arenaOperation = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("arena_list"), offset: z.number().int().min(0).max(2000).default(0) }),
  z.strictObject({ name: z.literal("arena_create"), input: arenaCreate }),
  z.strictObject({ name: z.literal("arena_snapshot"), input: arenaId }),
  z.strictObject({ name: z.literal("arena_local_packet"), input: arenaId.extend({ level: z.enum(["summary", "evidence", "source"]),
    offset: z.number().int().min(0).max(2000).default(0) }) }),
  z.strictObject({ name: z.literal("arena_decide"), input: arenaDecision }),
  z.strictObject({ name: z.literal("arena_judge"), input: arenaReview }),
  z.strictObject({ name: z.literal("arena_rotate"), input: arenaRotate }),
  z.strictObject({ name: z.literal("arena_participant_outcome"), input: arenaParticipantOutcome }),
  z.strictObject({ name: z.literal("arena_export"), input: arenaId }),
  z.strictObject({ name: z.literal("arena_revision_brief"), input: arenaId }),
  z.strictObject({ name: z.literal("arena_demo"), step: z.enum(["prepare", "publish", "repair"]),
    id: z.uuid().optional(), runTests: z.boolean().default(false) }),
]);

function handleArena(value: unknown) {
  const action = arenaOperation.parse(value);
  if (!desktop) {
    if (action.name === "arena_list") return { desktop: false };
    throw new Error("Open Arena in CodeMind Desktop to manage review data.");
  }
  switch (action.name) {
    case "arena_list": return { ...arena.list(action.offset), desktop: true, demo: !!demo, approved, contracts: contracts.list({ limit: 30 }).items };
    case "arena_create": return arena.create(action.input);
    case "arena_snapshot": return arena.snapshot(action.input.id);
    case "arena_local_packet": return arena.localPacket(action.input.id, action.input.level, action.input.offset);
    case "arena_decide": return arena.decide(action.input);
    case "arena_judge": return arena.userReview(action.input);
    case "arena_rotate": return arena.rotate(action.input);
    case "arena_participant_outcome": return arena.participantOutcome(action.input);
    case "arena_export": return arenaReport(arena.snapshot(action.input.id));
    case "arena_revision_brief": return { text: revisionInstructions(arena.snapshot(action.input.id)) };
    case "arena_demo": {
      if (!demo) throw new Error("Open the CodeMind-managed Inventory demo first.");
      if (action.step !== "prepare" && !action.id) throw new Error("Select an Arena demo session.");
      return action.step === "publish" ? completeArenaDemo(arena, action.id!) :
        prepareArenaDemo(workspace.root, arena, contracts, action.runTests, closing.signal, action.step === "repair" ? action.id : undefined);
    }
  }
}

const verificationOperation = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("verification_snapshot"), input: verificationSelect }),
  z.strictObject({ name: z.literal("verification_diff"), input: z.strictObject({
    id: z.uuid(), revision: z.number().int().positive(), reportId: z.uuid(), path: z.string().min(1).max(380),
  }) }),
  z.strictObject({ name: z.literal("verification_decide"), input: verificationDecision }),
  z.strictObject({ name: z.literal("verification_export"), input: verificationSelect, includeNotes: z.boolean().default(false) }),
]);

function handleVerification(value: unknown) {
  if (!desktop) throw new Error("Open Unified Verification in CodeMind Desktop.");
  const action = verificationOperation.parse(value);
  if (action.name === "verification_decide") return unified.decide(action.input);
  if (action.name === "verification_diff") {
    const { id, revision, reportId, path } = action.input;
    return contracts.verificationDiff(id, revision, reportId, path);
  }
  const snapshot = unified.dashboard(action.input);
  return action.name === "verification_export" ? verificationReport(snapshot, action.includeNotes) : snapshot;
}

const guidedOperation = z.discriminatedUnion("name", [
  z.strictObject({ name: z.literal("guided_demo_status") }),
  z.strictObject({ name: z.literal("guided_demo_action"), input: demoAction }),
]);

async function handleGuidedDemo(value: unknown) {
  if (!guidedDemo) throw new Error("Open the CodeMind-managed Inventory demo first.");
  const operation = guidedOperation.parse(value);
  if (operation.name === "guided_demo_status") return guidedDemo.read();
  await guidedDemo.advance(operation.input, closing.signal);
  return guidedDemo.read();
}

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
    case "collab_agents": return hub(collaboration, workspace.root, serverEntry, workspace.scope);
    case "collab_setup_preview": return previewRegistration(workspace.root, serverEntry, action.input, workspace.scope);
    case "collab_setup_apply": return applyRegistration(collaboration, workspace.root, serverEntry, action.input, workspace.scope);
    case "collab_setup_probe": return probeRegistration(workspace.root, serverEntry, action.input.agent, workspace.scope, closing.signal);
  }
}

function collaborationVersion() {
  try { return collaboration.store.version(); }
  catch { return null; }
}

async function dispatch(value: unknown) {
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string" && value.name.startsWith("guided_demo_")) return handleGuidedDemo(value);
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string" && value.name.startsWith("verification_")) return handleVerification(value);
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string" && value.name.startsWith("contract_")) return handleContract(value);
  if (value && typeof value === "object" && "name" in value && typeof value.name === "string" && value.name.startsWith("arena_")) return handleArena(value);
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
        compiler: compilerCompatibility(workspace.root, index?.project), scope: workspace.scope,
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
        report = await verify(workspace, approved, request.tests, closing.signal);
        return report;
      } finally { verifying = false; }
    case "report": return report;
    case "architecture": return { report: architectureReport(workspace, request), rules: architectureRules(workspace.root).rules.slice(0, 30) };
    case "rules_open": return readRuleDraft(workspace.root);
    case "rules_preview": return previewRules(workspace.root, request.text);
    case "rules_save": {
      const saved = saveRules(workspace.root, request.text, request.expectation);
      workspace.refresh();
      return saved;
    }
    case "change_risks": return changeRisks(workspace, request, collaboration);
    case "performance": return structure(workspace, request);
    case "packages": return workspacePackages(workspace, request);
  }
}
const inFlight = new Set<Promise<void>>();
const statusActions = new Set(["baseline", "verify", "rules_save", "guided_demo_action", "contract_save", "contract_approve", "contract_decision",
  "contract_validate", "contract_review", "contract_demo", "arena_create", "arena_decide", "arena_participant_outcome", "arena_demo",
  "collab_start", "collab_progress", "collab_finish"]);
channel.on("message", async ({ id, operation, control, companion }) => {
  if (closing.signal.aborted) return;
  if (control === "shutdown") {
    closing.abort();
    workspace.close();
    await Promise.allSettled(inFlight);
    collaboration.close();
    channel.close();
    return;
  }
  if (control) {
    try { workspace.refresh(); } catch { /* The progress channel carries paused and failed states. */ }
    return;
  }
  const changed = desktop && statusActions.has(operation?.name);
  const request = (desktop && companion ? Promise.resolve().then(() => observeCompanion(verifying, baselineInfo?.at)) : dispatch(operation)).then(
    (data) => { if (!closing.signal.aborted) channel.postMessage({ id, data }); },
    (error) => { if (!closing.signal.aborted) channel.postMessage({ id, error: error instanceof Error ? error.message : String(error) }); },
  );
  inFlight.add(request);
  if (changed) channel.postMessage({ companionDirty: true });
  await request;
  if (changed && !closing.signal.aborted) channel.postMessage({ companionDirty: true });
  inFlight.delete(request);
});
