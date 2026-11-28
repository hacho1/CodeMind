import { readFileSync, watch, type FSWatcher } from "node:fs";
import { join, resolve } from "node:path";
import { ignoredPath, openProject, resolveProjectFile, type Project } from "./project.ts";
import { buildGraph, contentHash, type CodeGraph, type Relation, type SymbolNode } from "./relations.ts";

type FileState = { hash: string; text: string };
export type Snapshot = {
  capturedAt: string;
  fingerprint: string;
  branch: string | null;
  files: Record<string, FileState>;
  symbols: SymbolNode[];
  relations: Relation[];
};
export type IndexState = { snapshot: Snapshot; project: Project; graph: CodeGraph };
export type IndexStatus = {
  state: "indexing" | "stale" | "ready" | "error";
  revision: number;
  indexedAt?: string;
  branch?: string | null;
  error?: string;
  watching: boolean;
};
type FileChange = { path: string; kind: "added" | "modified" | "deleted" | "renamed"; from?: string };
export type ChangeBatch = {
  at: string;
  author: "unknown";
  revision: number;
  previousBranch: string | null;
  branch: string | null;
  before: Snapshot;
  after: Snapshot;
  changes: ReturnType<typeof compareSnapshots>;
};

function currentBranch(root: string) {
  const git = join(root, ".git");
  try {
    let head: string;
    try {
      head = readFileSync(join(git, "HEAD"), "utf8").trim();
    } catch {
      const gitdir = readFileSync(git, "utf8").trim().match(/^gitdir:\s*(.+)$/i)?.[1];
      if (!gitdir) return null;
      head = readFileSync(join(resolve(root, gitdir), "HEAD"), "utf8").trim();
    }
    if (head.startsWith("ref: ")) return head.slice(5).replace(/^refs\/heads\//, "");
    return /^[0-9a-f]{40,64}$/i.test(head) ? "detached " + head.slice(0, 12) : null;
  } catch {
    return null;
  }
}

function currentFiles(project: Project, previous?: IndexState) {
  const files = Object.fromEntries(
    [...project.sources].map(([path, source]) => [path, previous?.project.sources.get(path) === source ? previous.snapshot.files[path] : { text: source.text, hash: contentHash(source.text) }]),
  );
  for (const config of ["tsconfig.json", "package.json"]) {
    const path = resolveProjectFile(project.root, config);
    if (!path) continue;
    const text = readFileSync(path, "utf8");
    files[config] = { text, hash: contentHash(text) };
  }
  return files;
}

const edgeKey = ({ from, to, kind }: Relation) => JSON.stringify([from, to, kind]);

export function compareSnapshots(before: Snapshot, after: Snapshot) {
  const files: FileChange[] = [];
  const removed = new Map<string, string[]>();
  const added = new Map<string, string[]>();
  for (const [path, state] of Object.entries(before.files)) {
    if (after.files[path]) {
      if (after.files[path].hash !== state.hash) files.push({ path, kind: "modified" });
    } else {
      const paths = removed.get(state.hash) ?? [];
      paths.push(path);
      removed.set(state.hash, paths);
    }
  }
  for (const [path, state] of Object.entries(after.files)) {
    if (before.files[path]) continue;
    const paths = added.get(state.hash) ?? [];
    paths.push(path);
    added.set(state.hash, paths);
  }
  for (const [hash, paths] of removed) {
    const replacements = added.get(hash);
    if (paths.length === 1 && replacements?.length === 1) {
      files.push({ path: replacements[0], kind: "renamed", from: paths[0] });
      added.delete(hash);
    } else {
      files.push(...paths.map((path) => ({ path, kind: "deleted" as const })));
    }
  }
  for (const paths of added.values()) {
    files.push(...paths.map((path) => ({ path, kind: "added" as const })));
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const oldSymbols = new Map(before.symbols.map((symbol) => [symbol.id, symbol]));
  const newSymbols = new Map(after.symbols.map((symbol) => [symbol.id, symbol]));
  const oldEdges = new Map(before.relations.map((edge) => [edgeKey(edge), edge]));
  const newEdges = new Map(after.relations.map((edge) => [edgeKey(edge), edge]));
  return {
    files,
    symbols: {
      added: after.symbols.filter(({ id }) => !oldSymbols.has(id)),
      removed: before.symbols.filter(({ id }) => !newSymbols.has(id)),
      modified: after.symbols.filter(({ id, hash }) => oldSymbols.has(id) && oldSymbols.get(id)?.hash !== hash),
    },
    relations: {
      added: [...newEdges].filter(([key]) => !oldEdges.has(key)).map(([, edge]) => edge),
      removed: [...oldEdges].filter(([key]) => !newEdges.has(key)).map(([, edge]) => edge),
    },
    branchChanged: before.branch !== after.branch,
  };
}

export function compactChanges(changes: ReturnType<typeof compareSnapshots>, offset = 0, limit = 30) {
  const page = <T>(items: T[]) => ({ total: items.length, items: items.slice(offset, offset + limit) });
  return {
    files: page(changes.files),
    symbols: { added: page(changes.symbols.added), removed: page(changes.symbols.removed), modified: page(changes.symbols.modified) },
    relations: { added: page(changes.relations.added), removed: page(changes.relations.removed) },
    branchChanged: changes.branchChanged,
  };
}

export class Workspace {
  readonly root: string;
  readonly #session: ReturnType<typeof openProject>;
  readonly #notify: (status: IndexStatus) => void;
  #status: IndexStatus = { state: "indexing", revision: 0, watching: false };
  #current?: IndexState;
  #watcher?: FSWatcher;
  #poll?: NodeJS.Timeout;
  #debounce?: NodeJS.Timeout;
  #forceResolution = false;
  readonly changes: ChangeBatch[] = [];

  constructor(directory: string, notify: (status: IndexStatus) => void = () => {}) {
    this.#session = openProject(directory);
    this.root = this.#session.root;
    this.#notify = notify;
  }

  get status() { return this.#status; }
  get current() { return this.#current; }

  #update(next: Partial<IndexStatus>) {
    this.#status = { ...this.#status, ...next };
    this.#notify(this.#status);
  }

  refresh() {
    try {
      const project = this.#session.refresh(this.#forceResolution);
      this.#forceResolution = false;
      const branch = currentBranch(this.root);
      const previous = this.#current;
      const files = currentFiles(project, previous);
      const parts = Object.entries(files).map(([path, state]) => [path, state.hash]).sort(([a], [b]) => a.localeCompare(b));
      const fingerprint = contentHash(JSON.stringify([branch, parts]));
      if (previous?.project === project && previous.snapshot.fingerprint === fingerprint) {
        if (this.#status.state !== "ready") this.#update({ state: "ready", error: undefined });
        return previous;
      }
      const graph = previous?.project === project ? previous.graph : buildGraph(project);
      const snapshot: Snapshot = {
        capturedAt: new Date().toISOString(), fingerprint, branch, files,
        symbols: graph.symbols, relations: graph.relations,
      };
      const revision = this.#status.revision + 1;
      this.#current = { snapshot, project, graph };
      if (previous) {
        const details = compareSnapshots(previous.snapshot, snapshot);
        if (details.files.length || details.branchChanged) {
          this.changes.push({
            at: snapshot.capturedAt, revision, author: "unknown", previousBranch: previous.snapshot.branch,
            branch, before: previous.snapshot, after: snapshot, changes: details,
          });
          if (this.changes.length > 12) this.changes.shift();
        }
      }
      this.#update({ state: "ready", revision, indexedAt: snapshot.capturedAt, branch, error: undefined });
      return this.#current;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (this.#status.state !== "error" || this.#status.error !== message) this.#update({ state: "error", error: message });
      throw error;
    }
  }

  #reconcile = () => {
    try { this.refresh(); } catch { /* Keep the last good graph visible until the configuration recovers. */ }
  };

  startWatching() {
    if (this.#poll) return;
    try {
      this.#watcher = watch(this.root, { recursive: true, persistent: false }, (_event, name) => {
        if (name && (ignoredPath(name) || !/\.(?:tsx?|[cm]ts|json)$/i.test(name))) return;
        if (!name || name.endsWith("package.json")) this.#forceResolution = true;
        if (this.#status.state === "ready") this.#update({ state: "stale" });
        clearTimeout(this.#debounce);
        this.#debounce = setTimeout(() => {
          this.#debounce = undefined;
          this.#reconcile();
        }, 170);
        this.#debounce.unref();
      });
      this.#watcher.on("error", () => {
        this.#watcher?.close();
        this.#update({ watching: false });
      });
      this.#update({ watching: true });
    } catch {
      this.#update({ watching: false });
    }
    this.#poll = setInterval(() => {
      if (!this.#debounce) this.#reconcile();
    }, 1500);
    this.#poll.unref();
  }

  close() {
    this.#watcher?.close();
    clearTimeout(this.#debounce);
    clearInterval(this.#poll);
    this.#session.close();
  }
}
