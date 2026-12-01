import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import { analysisScopeSchema, defaultAnalysisScope, scopeKey, type AnalysisScope } from "./analysis-scope.ts";
import { agentForClient, type Collaboration } from "./collaboration.ts";
import { canonical } from "./project.ts";
import { containsSecret } from "./project-store.ts";
import { contentHash } from "./relations.ts";
import { agentActivity, localStatePath } from "./state.ts";
import { toolProfiles, type ToolProfile } from "./tool-profiles.ts";

export const bridgeAgent = z.enum(["codex", "claude-code", "antigravity"]);
type Agent = z.output<typeof bridgeAgent>;
type AgentEntry = { command: string; args: string[]; cwd?: string; type?: string };
type Document = { mcpServers?: Record<string, unknown>; mcp_servers?: Record<string, unknown>; [key: string]: unknown };
export const bridgePreview = z.object({ agent: bridgeAgent, action: z.enum(["register", "update", "remove"]),
  writes: z.boolean().optional(), profile: z.enum(toolProfiles).optional() }).strict();
export const bridgeApply = bridgePreview.extend({ expectation: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

const adapter = {
  codex: { name: "Codex", file: ".codex/config.toml", format: "toml", commands: ["codex"],
    docs: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli",
    advice: "Open a trusted project in a new Codex session or use the explicit CodeMind launcher." },
  "claude-code": { name: "Claude Code", file: ".mcp.json", format: "json", commands: ["claude"],
    docs: "https://code.claude.com/docs/en/mcp",
    advice: "Approve this project-scoped server in Claude Code and check /mcp." },
  antigravity: { name: "Antigravity", file: ".agents/mcp_config.json", format: "json", commands: ["agy", "antigravity"],
    docs: "https://antigravity.google/docs/mcp",
    advice: "Reload workspace servers in the Antigravity MCP manager and check the client permissions." },
} as const;
const entrySchema = z.object({ command: z.string(), args: z.array(z.string()), cwd: z.string().optional(), type: z.string().optional() });
const installation = fileURLToPath(new URL("../", import.meta.url));
const tomlStart = "# CodeMind managed entry";
const tomlEnd = "# End CodeMind managed entry";

function commandDetected(agent: Agent) {
  const supplied = { codex: process.env.CODEMIND_CODEX, "claude-code": process.env.CODEMIND_CLAUDE, antigravity: process.env.CODEMIND_AGY };
  const local = {
    codex: process.platform === "win32" ? ".local/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe" : "",
    "claude-code": process.platform === "win32" ? ".local/claude/node_modules/@anthropic-ai/claude-code-win32-x64/claude.exe" : "",
    antigravity: process.platform === "win32" ? ".local/antigravity/agy.exe" : ".local/antigravity/agy",
  }[agent];
  if (supplied[agent] && existsSync(supplied[agent])) return true;
  if (local && existsSync(join(installation, local))) return true;
  if (agent === "codex" && process.env.CODEX_APP_RUNTIME_CLI_PATH && existsSync(process.env.CODEX_APP_RUNTIME_CLI_PATH)) return true;
  const suffixes = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  const separator = process.platform === "win32" ? ";" : ":";
  const dirs = (process.env.PATH ?? "").split(separator).filter(Boolean);
  const profile = process.env.USERPROFILE ?? process.env.HOME;
  if (profile) dirs.push(join(profile, ".local", "bin"));
  return dirs.some((dir) => adapter[agent].commands.some((command) =>
    suffixes.some((suffix) => existsSync(join(dir.replace(/^"|"$/g, ""), command + suffix)))));
}

function configPath(root: string, agent: Agent, create = false) {
  const file = join(root, adapter[agent].file);
  const parent = dirname(file);
  if (parent !== root) {
    const folder = lstatSync(parent, { throwIfNoEntry: false });
    if (folder && (!folder.isDirectory() || folder.isSymbolicLink())) throw new Error("The project configuration directory must be a regular directory.");
    if (!folder && create) mkdirSync(parent);
  }
  const present = lstatSync(file, { throwIfNoEntry: false });
  if (present && (!present.isFile() || present.isSymbolicLink())) throw new Error("The project configuration must be a regular file.");
  if (present && present.size > 256_000) throw new Error("Configuration is larger than the supported preview limit.");
  return { file, present: !!present };
}

function loadConfig(root: string, agent: Agent) {
  const { file, present } = configPath(root, agent);
  const text = present ? readFileSync(file, "utf8") : "";
  const parsed = text.trim() ? (adapter[agent].format === "toml" ? parseToml(text) : JSON.parse(text)) as Document : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The agent configuration is not an object.");
  const entries = adapter[agent].format === "toml" ? parsed.mcp_servers : parsed.mcpServers;
  if (entries !== undefined && (!entries || typeof entries !== "object" || Array.isArray(entries))) throw new Error("The MCP server map is not an object.");
  return { file, present, text, parsed, entry: entries?.codemind };
}

function trimmedPath(path: string) { return path.replaceAll("\\", "/"); }
function makeEntry(root: string, serverEntry: string, agent: Agent, writes: boolean, profile: ToolProfile, scope: AnalysisScope): AgentEntry {
  return {
    command: trimmedPath(process.execPath),
    args: [trimmedPath(serverEntry), trimmedPath(root), ...(profile !== "full" ? ["--profile=" + profile] : []),
      ...(writes && profile !== "essential" ? ["--allow-writes"] : []), ...(scopeKey(scope) ? ["--scope=" + JSON.stringify(scope)] : [])],
    ...(agent === "codex" ? { cwd: trimmedPath(root) } : {}),
    ...(agent === "claude-code" ? { type: "stdio" } : {}),
  };
}

function displayEntry(agent: Agent, entry: AgentEntry) {
  if (adapter[agent].format !== "toml") return JSON.stringify({ mcpServers: { codemind: entry } }, null, 2);
  return [
    "[mcp_servers.codemind]",
    "command = " + JSON.stringify(entry.command),
    "args = " + JSON.stringify(entry.args),
    "cwd = " + JSON.stringify(entry.cwd),
  ].join("\n");
}

function receiptPath(root: string, agent: Agent, write: boolean) {
  return localStatePath(root, "bridge-" + agent + ".json", write);
}

function managed(root: string, agent: Agent, entry: unknown) {
  const path = receiptPath(root, agent, false);
  try {
    if (!path || !existsSync(path) || entry === undefined) return false;
    return JSON.parse(readFileSync(path, "utf8")).hash === contentHash(JSON.stringify(entry));
  } catch { return false; }
}

function validateEntry(root: string, raw: unknown, scope: AnalysisScope) {
  const parsed = entrySchema.safeParse(raw);
  const invalid = { valid: false, writeTools: false, profile: null, scopeMatches: false };
  if (!parsed.success) return invalid;
  const entry = parsed.data;
  const cwd = entry.cwd ? resolve(root, entry.cwd) : root;
  const command = entry.command.split(/[\\/]/).at(-1)?.toLowerCase();
  const extra = entry.args.slice(2);
  const selected = extra.filter((flag) => flag.startsWith("--profile="));
  const scoped = extra.filter((flag) => flag.startsWith("--scope="));
  const profile = z.enum(toolProfiles).safeParse(selected[0]?.slice("--profile=".length) ?? "full");
  try {
    const defined = analysisScopeSchema.safeParse(scoped[0] ? JSON.parse(scoped[0].slice("--scope=".length)) : {});
    return {
      valid: (command === "node" || command === "node.exe") && (!isAbsolute(entry.command) || existsSync(entry.command)) &&
        profile.success && selected.length < 2 && defined.success && scoped.length < 2 && new Set(extra).size === extra.length &&
        extra.every((flag) => flag === "--allow-writes" || selected.includes(flag) || scoped.includes(flag)) &&
        entry.args.length >= 2 && /(?:^|[\\/])server\.(?:ts|js)$/.test(entry.args[0]) && existsSync(resolve(cwd, entry.args[0])) &&
        canonical(realpathSync(resolve(cwd, entry.args[1]))) === canonical(root),
      writeTools: profile.success && profile.data !== "essential" && entry.args.includes("--allow-writes"),
      profile: profile.success ? profile.data : null,
      scopeMatches: defined.success && scopeKey(defined.data) === scopeKey(scope),
    };
  } catch { return invalid; }
}

function credentialConfigured(document: unknown): boolean {
  if (!document || typeof document !== "object") return false;
  for (const [key, value] of Object.entries(document)) {
    if (typeof value === "string" && /(?:^|[-_])(?:authorization|api[-_]?key|token|password|client[-_]?secret|private[-_]?key|cookie)$/i.test(key) &&
      !/^\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}$/.test(value) && value.trim().length > 0) return true;
    if (credentialConfigured(value)) return true;
  }
  return false;
}

function mutation(root: string, serverEntry: string, input: z.output<typeof bridgePreview>, scope: AnalysisScope) {
  const { agent, action, writes = false, profile = "full" } = input;
  const previous = loadConfig(root, agent);
  if (containsSecret(previous.text) || credentialConfigured(previous.parsed)) {
    throw new Error("This file contains credentials. Use the copyable entry and edit it in the agent.");
  }
  if (action === "register" && previous.entry !== undefined) throw new Error("A CodeMind entry already exists and was preserved.");
  if (action === "remove" && !managed(root, agent, previous.entry)) throw new Error("Only an unchanged entry registered by this dashboard may be removed.");
  if (action === "update" && !managed(root, agent, previous.entry)) throw new Error("Only an unchanged entry registered by this dashboard may be updated.");
  const entry = makeEntry(root, serverEntry, agent, writes, profile, scope);
  const snippet = displayEntry(agent, (action === "remove" ? entrySchema.parse(previous.entry) : entry));
  let content;
  if (adapter[agent].format === "toml") {
    if (action === "register") content = previous.text.trimEnd() + (previous.text.trim() ? "\n\n" : "") + tomlStart + "\n" + snippet + "\n" + tomlEnd + "\n";
    else {
      const start = previous.text.indexOf(tomlStart + "\n");
      const end = previous.text.indexOf(tomlEnd + "\n", start);
      if (start < 0 || end < 0) throw new Error("The registered TOML block changed.");
      content = previous.text.slice(0, start) + (action === "update" ? tomlStart + "\n" + snippet + "\n" + tomlEnd + "\n" : "") +
        previous.text.slice(end + tomlEnd.length + 1);
    }
    parseToml(content);
  } else {
    const servers = { ...previous.parsed.mcpServers };
    if (action !== "remove") servers.codemind = entry;
    else delete servers.codemind;
    content = JSON.stringify({ ...previous.parsed, mcpServers: servers }, null, 2) + "\n";
  }
  return {
    previous, entry, content, snippet,
    expectation: contentHash(JSON.stringify([agent, action, previous.present, previous.text, content])),
  };
}

export function previewRegistration(root: string, serverEntry: string, input: z.output<typeof bridgePreview>, scope = defaultAnalysisScope) {
  const plan = mutation(root, serverEntry, input, scope);
  return { path: adapter[input.agent].file, action: input.action, backup: plan.previous.present, entry: plan.snippet,
    expectation: plan.expectation, change: { register: "CodeMind 서버 등록", update: "CodeMind 연결 설정 갱신", remove: "CodeMind 등록 해제" }[input.action] };
}

export function applyRegistration(local: Collaboration, root: string, serverEntry: string, input: z.output<typeof bridgeApply>, scope = defaultAnalysisScope) {
  return local.store.transaction(() => {
    const plan = mutation(root, serverEntry, input, scope);
    if (plan.expectation !== input.expectation) throw new Error("Configuration changed since preview. Review the fresh preview.");
    let backup: string | null = null;
    if (plan.previous.present) {
      backup = "bridge-" + input.agent + "-" + randomUUID() + ".bak";
      writeFileSync(localStatePath(root, backup, true)!, plan.previous.text, { flag: "wx" });
    }
    const { file } = configPath(root, input.agent, true);
    if (!plan.previous.present) writeFileSync(file, plan.content, { flag: "wx" });
    else {
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        writeFileSync(temp, plan.content, { flag: "wx" });
        if (loadConfig(root, input.agent).text !== plan.previous.text) throw new Error("Configuration changed during apply.");
        renameSync(temp, file);
      } finally { rmSync(temp, { force: true }); }
    }
    if (input.action !== "remove") {
      const installed = loadConfig(root, input.agent).entry;
      writeFileSync(receiptPath(root, input.agent, true)!, JSON.stringify({ hash: contentHash(JSON.stringify(installed)) }));
    }
    return { registered: input.action !== "remove", path: adapter[input.agent].file, backup };
  });
}

export function hub(local: Collaboration, root: string, serverEntry: string, scope = defaultAnalysisScope) {
  const activity = agentActivity(root);
  const tasks = local.tasks({ limit: 30 }).items;
  const profiles = bridgeAgent.options.map((agent) => {
    let configuration = { registered: false, valid: false, managed: false, writeTools: false, scopeMatches: false, profile: null as ToolProfile | null, error: null as string | null };
    try {
      const loaded = loadConfig(root, agent);
      configuration = {
        registered: loaded.entry !== undefined, ...validateEntry(root, loaded.entry, scope),
        managed: managed(root, agent, loaded.entry), error: null,
      };
    } catch { configuration.error = "The project MCP configuration could not be parsed or opened."; }
    const calls = activity.calls.filter(({ client }) => agentForClient(client) === agent);
    const running = activity.sessions.filter(({ client, state }) => state === "running" && agentForClient(client ?? undefined) === agent);
    const succeeded = calls.filter(({ status }) => status === "ok");
    return {
      id: agent, name: adapter[agent].name, installed: commandDetected(agent), configPath: adapter[agent].file,
      docs: adapter[agent].docs, advice: adapter[agent].advice, configuration,
      snippet: displayEntry(agent, makeEntry(root, serverEntry, agent, false, "full", scope)),
      lastCall: calls[0]?.at ?? null, lastSuccess: succeeded[0]?.at ?? null,
      lastError: calls.find(({ status }) => status === "error")?.error ?? null,
      recentCalls: calls.length, successfulCalls: succeeded.length, failedCalls: calls.length - succeeded.length,
      connected: running.some(({ session }) => succeeded.some((call) => call.session === session)),
      recentTask: tasks.find(({ owner }) => owner === agent) ?? null,
    };
  });
  return { profiles, calls: activity.calls, sessions: activity.sessions, error: activity.error, root, scope };
}

export async function probeRegistration(root: string, serverEntry: string, agent: Agent, scope: AnalysisScope, signal: AbortSignal) {
  const { entry: raw } = loadConfig(root, agent);
  const entry = entrySchema.safeParse(raw);
  const checked = validateEntry(root, raw, scope);
  if (!entry.success || !checked.valid || !checked.profile || !checked.scopeMatches || !managed(root, agent, raw)) {
    throw new Error("Register or update the CodeMind entry for this scope before testing it.");
  }
  const expected = makeEntry(root, serverEntry, agent, checked.writeTools, checked.profile, scope);
  if (JSON.stringify(entry.data) !== JSON.stringify(expected)) {
    throw new Error("The entry belongs to a different installation. Preview an update before testing it.");
  }
  const client = new Client({ name: "codemind-desktop-probe", version: "0.5.0" });
  const transport = new StdioClientTransport({ command: expected.command, args: expected.args, cwd: root, stderr: "ignore" });
  const running = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  const onAbort = () => { void transport.close().catch(() => {}); };
  running.addEventListener("abort", onAbort, { once: true });
  const start = performance.now();
  try {
    running.throwIfAborted();
    await client.connect(transport);
    const { tools } = await client.listTools({}, { signal: running });
    const result = await client.callTool({ name: "get_index_status", arguments: {} }, { signal: running });
    if (result.isError || !result.structuredContent) throw new Error("CodeMind did not return an index status.");
    return { at: new Date().toISOString(), milliseconds: Math.round(performance.now() - start), tools: tools.length,
      profile: checked.profile, root, status: result.structuredContent };
  } finally {
    running.removeEventListener("abort", onAbort);
    await transport.close();
  }
}
