import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { canonical, ignoredPath, inside } from "./project.ts";
import { contentHash } from "./relations.ts";
import { localStatePath } from "./state.ts";
import { containsSecret } from "./redaction.ts";
export { containsSecret } from "./redaction.ts";

type ArenaRecord = "arena-packet" | "arena-submission" | "arena-response" | "arena-decision";
export type RecordType = "memory" | "task" | "handoff" | "contract" | "contract-revision" | "contract-baseline" |
  "contract-report" | "contract-event" | "arena" | ArenaRecord | "verification-state" | "verification-event" | "guided-demo";
export type RecordInfo = {
  id: string;
  projectId: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
export type Stored<T> = T & RecordInfo;

export function cleanText(text: string) {
  if (containsSecret(text)) throw new Error("Records must not contain credentials or private keys.");
  return text;
}

export function relativeFile(root: string, input: string) {
  const normalized = input.replaceAll("\\", "/").replace(/^\.\//, "");
  const parts = normalized.split("/");
  if (normalized.length > 380 || !normalized || /[:*?<>|\x00-\x1f]/.test(normalized) ||
    parts.some((part) => !part || part === "." || part === ".." || /[. ]$/.test(part)) ||
    ignoredPath(normalized)) {
    throw new Error("Use a non-sensitive project-relative file path.");
  }
  const resolved = join(root, normalized);
  if (!inside(root, resolved)) throw new Error("File path must stay inside the project.");
  return cleanText(normalized);
}

const storageName = "collaboration.sqlite";

export class ProjectStore {
  readonly projectId: string;
  readonly #db: DatabaseSync;

  constructor(root: string) {
    this.projectId = contentHash(canonical(root).replaceAll("\\", "/")).slice(0, 32);
    const path = localStatePath(root, storageName, true)!;
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      const sidecar = lstatSync(path + suffix, { throwIfNoEntry: false });
      if (sidecar && (!sidecar.isFile() || sidecar.isSymbolicLink())) {
        throw new Error("CodeMind SQLite sidecars must be regular local files.");
      }
    }
    this.#db = new DatabaseSync(path, { timeout: 5000 });
    try {
      this.#db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records (
          kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
          data TEXT NOT NULL, PRIMARY KEY (kind, id)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS records_order ON records(kind, updated_at DESC, id);
        CREATE INDEX IF NOT EXISTS records_contract ON records(kind, json_extract(data, '$.contractId'), updated_at DESC, id)
          WHERE kind IN ('contract-revision', 'contract-baseline', 'contract-report', 'contract-event');
        CREATE INDEX IF NOT EXISTS records_arena ON records(kind, json_extract(data, '$.arenaId'), updated_at, id)
          WHERE kind IN ('arena-packet', 'arena-submission', 'arena-response', 'arena-decision');
        CREATE INDEX IF NOT EXISTS records_verification ON records(json_extract(data, '$.viewKey'), updated_at DESC, id)
          WHERE kind = 'verification-event';
      `);
      this.transaction(() => {
        this.#db.prepare("INSERT OR IGNORE INTO metadata VALUES ('project', ?)").run(this.projectId);
        this.#db.prepare("INSERT OR IGNORE INTO metadata VALUES ('schema', '1')").run();
        const owner = this.#db.prepare("SELECT value FROM metadata WHERE name = 'project'").get()?.value;
        const schema = this.#db.prepare("SELECT value FROM metadata WHERE name = 'schema'").get()?.value;
        if (owner !== this.projectId || schema !== "1") throw new Error("The record store belongs to a different project or schema.");
      });
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() { this.#db.close(); }
  version() { return Number(this.#db.prepare("SELECT coalesce(sum(revision), 0) AS version FROM records").get()?.version ?? 0); }

  transaction<T>(action: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  get<T>(kind: RecordType, id: string): Stored<T> {
    const row = this.#db.prepare("SELECT data FROM records WHERE kind = ? AND id = ?").get(kind, id);
    if (!row) throw new Error("The record was not found in this project.");
    return JSON.parse(String(row.data)) as Stored<T>;
  }

  verificationState<T>(id: string) {
    const result = this.#db.prepare("SELECT data FROM records WHERE kind = 'verification-state' AND id = ?").get(id);
    return result ? JSON.parse(String(result.data)) as Stored<T> : null;
  }

  verificationEvents<T>(viewKey: string) {
    return this.#db.prepare("SELECT data FROM records WHERE kind = 'verification-event' AND json_extract(data, '$.viewKey') = ? " +
      "ORDER BY updated_at DESC, id LIMIT 80").all(viewKey).map(({ data }) => JSON.parse(String(data)) as Stored<T>);
  }

  forContract<T>(kind: "contract-revision" | "contract-baseline" | "contract-report" | "contract-event", contractId: string,
    { offset = 0, limit = 20 } = {}) {
    const where = " WHERE kind IN ('contract-revision', 'contract-baseline', 'contract-report', 'contract-event') AND kind = ? AND json_extract(data, '$.contractId') = ?";
    const total = Number(this.#db.prepare("SELECT count(*) AS count FROM records" + where).get(kind, contractId)?.count ?? 0);
    const values = this.#db.prepare("SELECT data FROM records" + where + " ORDER BY updated_at DESC, id LIMIT ? OFFSET ?")
      .all(kind, contractId, limit, offset);
    return { total, offset, limit, nextOffset: offset + values.length < total ? offset + values.length : null,
      items: values.map(({ data }) => JSON.parse(String(data)) as Stored<T>) };
  }

  contracts<T>(taskId: string, active: boolean, offset: number, limit: number) {
    const where = " WHERE kind = 'contract' AND (? = '' OR json_extract(data, '$.taskId') = ?) AND " +
      "(? = 0 OR json_extract(data, '$.status') IN ('approved', 'active', 'pending-verification', 'revision-requested'))";
    const args = [taskId, taskId, Number(active)];
    const total = Number(this.#db.prepare("SELECT count(*) AS count FROM records" + where).get(...args)?.count ?? 0);
    const items = this.#db.prepare("SELECT data FROM records" + where + " ORDER BY updated_at DESC, id LIMIT ? OFFSET ?")
      .all(...args, limit, offset).map(({ data }) => JSON.parse(String(data)) as Stored<T>);
    return { total, offset, limit, nextOffset: offset + items.length < total ? offset + items.length : null, items };
  }

  forArena<T>(kind: ArenaRecord, arenaId: string) {
    return this.#db.prepare("SELECT data FROM records WHERE kind IN ('arena-packet', 'arena-submission', 'arena-response', 'arena-decision') " +
      "AND kind = ? AND json_extract(data, '$.arenaId') = ? ORDER BY updated_at, id")
      .all(kind, arenaId).map(({ data }) => JSON.parse(String(data)) as Stored<T>);
  }

  list<T>(kind: RecordType, { query = "", filter = "", offset = 0, limit = 20 } = {}) {
    const columns = kind === "memory" ? "$.kind" : "$.status";
    const sql = ` WHERE kind = ? AND (? = '' OR (kind = 'task' AND ? = 'active' AND json_extract(data, '$.status') NOT IN ('completed', 'cancelled')) OR json_extract(data, '${columns}') = ?)
      AND (? = '' OR instr(lower(data), lower(?)) > 0)`;
    const parameters = [kind, filter, filter, filter, query, query];
    const total = Number(this.#db.prepare("SELECT count(*) AS count FROM records" + sql).get(...parameters)?.count ?? 0);
    const values = this.#db.prepare("SELECT data FROM records" + sql + " ORDER BY updated_at DESC, id LIMIT ? OFFSET ?")
      .all(...parameters, limit, offset);
    return {
      total, offset, limit, nextOffset: offset + values.length < total ? offset + values.length : null,
      items: values.map(({ data }) => JSON.parse(String(data)) as Stored<T>),
    };
  }

  insert<T>(kind: RecordType, data: T, id: string = randomUUID()): Stored<T> {
    const at = new Date().toISOString();
    const row = { ...data, id, projectId: this.projectId, revision: 1, createdAt: at, updatedAt: at };
    this.#db.prepare("INSERT INTO records VALUES (?, ?, ?, ?, ?)")
      .run(kind, row.id, row.revision, row.updatedAt, JSON.stringify(row));
    return row;
  }

  update<T>(kind: RecordType, row: Stored<T>, expectedRevision: number): Stored<T> {
    if (row.revision !== expectedRevision) throw new Error("The record changed. Reload it before saving.");
    const next = { ...row, revision: row.revision + 1, updatedAt: new Date().toISOString() };
    const change = this.#db.prepare("UPDATE records SET revision = ?, updated_at = ?, data = ? WHERE kind = ? AND id = ? AND revision = ?")
      .run(next.revision, next.updatedAt, JSON.stringify(next), kind, row.id, expectedRevision);
    if (Number(change.changes) !== 1) throw new Error("The record changed. Reload it before saving.");
    return next;
  }
}
