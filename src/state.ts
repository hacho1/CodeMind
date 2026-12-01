import {
  appendFileSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync,
  renameSync, rmSync, writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const maxStateBytes = 48 * 1024 * 1024;
const names = ["baseline.json", "validation.json", "agent-events.jsonl"] as const;
type StateName = typeof names[number];

function stat(path: string) {
  try { return lstatSync(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export function localStatePath(root: string, name: string, create: boolean) {
  if (!/^[a-z0-9][a-z0-9.-]{0,100}$/i.test(name)) throw new Error("Invalid local state file name.");
  const directory = join(root, ".codemind");
  if (!stat(directory) && create) {
    try { mkdirSync(directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const folder = stat(directory);
  if (!folder) return undefined;
  if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error("CodeMind state requires a local .codemind directory.");
  const path = join(directory, name);
  const file = stat(path);
  if (file && (!file.isFile() || file.isSymbolicLink())) throw new Error("CodeMind state requires regular files.");
  return path;
}

const scopedName = (name: StateName, scope?: string) => scope ? name.replace(/\.json$/, "-" + scope + ".json") : name;

export function readState<T>(root: string, name: StateName, scope?: string): T | null {
  const path = localStatePath(root, scopedName(name, scope), false);
  const file = path && stat(path);
  if (!path || !file) return null;
  if (file.size > maxStateBytes) throw new Error("CodeMind state exceeds 48 MiB.");
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function saveState(root: string, name: StateName, value: unknown, scope?: string) {
  const path = localStatePath(root, scopedName(name, scope), true)!;
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > maxStateBytes) throw new Error("CodeMind state exceeds 48 MiB.");
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, data, { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export type AgentEvent = {
  at: string;
  session: string;
  pid: number;
  type: "start" | "call" | "end";
  serverVersion: string;
  client?: string;
  tool?: string;
  status?: "ok" | "error";
  elapsedMs?: number;
  error?: string;
  contextBytes?: number;
};

export function recordAgentEvent(root: string, event: AgentEvent) {
  const path = localStatePath(root, "agent-events.jsonl", true)!;
  appendFileSync(path, JSON.stringify(event) + "\n");
}

function processExists(pid: number) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export function agentActivity(root: string) {
  try {
    const path = localStatePath(root, "agent-events.jsonl", false);
    const events: AgentEvent[] = [];
    if (path && stat(path)) {
      const fd = openSync(path, "r");
      try {
        const size = fstatSync(fd).size;
        const offset = Math.max(0, size - 192_000);
        const bytes = Buffer.alloc(size - offset);
        const read = readSync(fd, bytes, 0, bytes.length, offset);
        const rows = bytes.subarray(0, read).toString("utf8").split("\n");
        for (const row of rows.slice(offset ? 1 : 0)) {
          if (!row) continue;
          try {
            const event = JSON.parse(row) as Partial<AgentEvent>;
            if (typeof event.session === "string" && typeof event.pid === "number" &&
              typeof event.at === "string" && ["start", "call", "end"].includes(event.type ?? "")) {
              events.push(event as AgentEvent);
            }
          } catch { /* A concurrent writer may still be appending the last line. */ }
        }
      } finally {
        closeSync(fd);
      }
    }
    const latest = new Map<string, AgentEvent>();
    const clients = new Map<string, string>();
    for (const event of events) {
      latest.set(event.session, event);
      if (event.client) clients.set(event.session, event.client);
    }
    const sessions = [...latest.values()].reverse().slice(0, 20).map((event) => ({
      session: event.session,
      lastEvent: event.at,
      client: clients.get(event.session) ?? null,
      state: event.type !== "end" && processExists(event.pid) ? "running" : "stopped",
    }));
    return { sessions, calls: events.filter(({ type }) => type === "call").slice(-40).reverse(), error: null };
  } catch (error) {
    return { sessions: [], calls: [], error: error instanceof Error ? error.message : String(error) };
  }
}
