import { readFileSync, watch, type FSWatcher } from "node:fs";
import { join, resolve } from "node:path";
import { ignoredPath, openProject, resolveProjectFile, type Project } from "./project.ts";
import { contentHash, safeBodyEdit, type CodeGraph, type Relation, type SymbolNode } from "./relations.ts";
import { readIndex, writeIndex } from "./index-cache.ts";
import { typeScriptAnalyzer } from "./analyzer.ts";
import { currentInventoryKey } from "./project-discovery.ts";
import { ProjectInputs } from "./project-inputs.ts";
import { measured, measuredAsync } from "./performance.ts";
import { defaultAnalysisScope, excludedByScope, scopeKey, type AnalysisScope } from "./analysis-scope.ts";

type FileState = { hash: string; text: string };
export type Snapshot = {
  capturedAt: string;
  fingerprint: string;
  branch: string | null;
  commit?: string | null;
  files: Record<string, FileState>;
  symbols: SymbolNode[];
  relations: Relation[];
  external?: CodeGraph["external"];
  scopeKey?: string;
};
export type IndexState = { snapshot: Snapshot; project: Project; graph: CodeGraph };
export type IndexStatus = {
  state: "indexing" | "stale" | "ready" | "error" | "paused";
  stage?: "discovery" | "compiler" | "relations" | "save";
  update?: "full" | "partial" | "unchanged";
  revision: number;
  indexedAt?: string;
  branch?: string | null;
  commit?: string | null;
  error?: string;
  watching: boolean;
  freshness?: { state: "Fresh" | "Updating" | "Stale" | "Unavailable"; verifiedAt?: string;
    method?: "full" | "inputs"; generation: number };
  metrics?: { mode: "full" | "incremental" | "cache"; cache: "missing" | "hit" | "invalidated" | "disabled" | "written" | "unsaved";
    durationMs: number; bytes: number; indexedFiles: number; excludedFiles: number; reanalyzedFiles: number;
    configs: number; packages: number; symbols: number; relations: number; rssMiB: number };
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

function currentGit(root: string) {
  let git = join(root, ".git");
  const empty = { branch: null, commit: null };
  try {
    let head: string;
    try {
      head = readFileSync(join(git, "HEAD"), "utf8").trim();
    } catch {
      const gitdir = readFileSync(git, "utf8").trim().match(/^gitdir:\s*(.+)$/i)?.[1];
      if (!gitdir) return empty;
      git = resolve(root, gitdir);
      head = readFileSync(join(git, "HEAD"), "utf8").trim();
    }
    const sha = (text: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(text) ? text : null;
    const detached = sha(head);
    if (detached) return { branch: "detached " + detached.slice(0, 12), commit: detached };
    const ref = head.match(/^ref: (refs\/[^\r\n]+)$/)?.[1];
    if (!ref || /[\p{C}\\:*?"<>|]/u.test(ref) || ref.split("/").some((part) => part === ".." || part === "." || !part)) return empty;
    let common = git;
    try { common = resolve(git, readFileSync(join(git, "commondir"), "utf8").trim()); } catch { /* A normal checkout has no commondir. */ }
    let commit: string | null = null;
    try { commit = sha(readFileSync(join(common, ref), "utf8").trim()); }
    catch {
      try {
        const match = readFileSync(join(common, "packed-refs"), "utf8").split(/\r?\n/).find((line) => line.endsWith(" " + ref));
        commit = sha(match?.split(" ")[0] ?? "");
      } catch { /* An unborn branch has no commit. */ }
    }
    return { branch: ref.replace(/^refs\/heads\//, ""), commit };
  } catch {
    return empty;
  }
}

function currentFiles(project: Project, previous?: IndexState) {
  const files = Object.fromEntries(
    project.sourceNames.map((path) => {
      const text = project.read(path);
      if (text === undefined) throw new Error("A project source changed while the index was being read.");
      const earlier = previous?.snapshot.files[path];
      return [path, earlier?.text === text ? earlier : { text, hash: contentHash(text) }];
    }),
  );
  for (const config of new Set([...project.layout.settings, "codemind.rules.json"])) {
    const path = resolveProjectFile(project.root, config);
    if (!path) continue;
    const text = readFileSync(path, "utf8");
    files[config] = { text, hash: contentHash(text) };
  }
  return files;
}

const edgeKey = ({ from, to, kind, use, typeOnly }: Relation & { typeOnly?: boolean }) =>
  JSON.stringify([from, to, kind, use ?? null, typeOnly ?? false]);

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
  readonly scope: AnalysisScope;
  readonly scopeKey?: string;
  readonly #session: ReturnType<typeof openProject>;
  readonly #notify: (status: IndexStatus) => void;
  #status: IndexStatus = { state: "indexing", revision: 0, watching: false };
  #current?: IndexState;
  #watcher?: FSWatcher;
  #poll?: NodeJS.Timeout;
  #debounce?: NodeJS.Timeout;
  #forceResolution = false;
  #generation = 0;
  #verified?: { verifiedAt: string; method: "full" | "inputs" };
  #query?: Promise<IndexState>;
  #closed = false;
  readonly #options: { cache?: boolean; cancelled?: () => boolean };
  readonly changes: ChangeBatch[] = [];

  constructor(directory: string, notify: (status: IndexStatus) => void = () => {},
    options: { cache?: boolean; cancelled?: () => boolean; scope?: AnalysisScope } = {}) {
    this.#options = options;
    this.scope = options.scope ?? defaultAnalysisScope;
    this.scopeKey = scopeKey(this.scope);
    this.#session = typeScriptAnalyzer.discoverAndOpen(directory, this.#checkpoint, this.scope);
    this.root = this.#session.root;
    this.#notify = notify;
  }

  get status(): IndexStatus {
    const state = this.#status.state;
    const freshness = state === "indexing" || this.#query && state === "ready" ? "Updating" :
      state === "ready" ? "Fresh" : this.#current ? "Stale" : "Unavailable";
    return { ...this.#status, freshness: { state: freshness, generation: this.#generation, ...this.#verified } };
  }
  get current() { return this.#current; }

  #update(next: Partial<IndexStatus>) {
    this.#status = { ...this.#status, ...next };
    this.#notify(this.status);
  }

  #checkpoint = () => {
    if (this.#closed || this.#options.cancelled?.()) throw new AnalysisPaused();
  };

  #markVerified(method: "full" | "inputs") {
    this.#verified = { verifiedAt: new Date().toISOString(), method };
  }

  /** Verify every recorded input for read queries without reparsing unchanged configuration. */
  query(): Promise<IndexState> {
    if (!this.#query) this.#query = this.#audit().finally(() => {
      this.#query = undefined;
      if (!this.#closed && this.#status.state === "ready") this.#notify(this.status);
    });
    return this.#query;
  }

  async #audit() {
    this.#checkpoint();
    const candidate = this.#current;
    if (!candidate || this.#status.state !== "ready" || this.#forceResolution) return this.refresh();
    const generation = this.#generation;
    const { snapshot, project } = candidate;
    const matchesGit = () => {
      const { branch, commit } = measured("gitIdentity", () => currentGit(this.root));
      return snapshot.branch === branch && (snapshot.commit ?? null) === commit;
    };
    const matchesInventory = () =>
      measured("inventory", () => currentInventoryKey(this.root, this.#checkpoint, this.scope)) === project.layout.inventoryKey;
    try {
      if (matchesGit() && matchesInventory()) {
        const io = new ProjectInputs(this.root, this.#checkpoint, this.scope);
        const unchanged = () => this.#current === candidate && this.#generation === generation && this.#status.state === "ready";
        const equal = await measuredAsync("manifestValidation", () =>
          io.verify(project.manifest.probes, unchanged));
        this.#checkpoint();
        const rules = measured("settingsRead", () => {
          const path = resolveProjectFile(this.root, "codemind.rules.json");
          return path ? contentHash(readFileSync(path, "utf8")) : undefined;
        });
        if (equal && rules === snapshot.files["codemind.rules.json"]?.hash && unchanged() && matchesGit() && matchesInventory()) {
          this.#markVerified("inputs");
          return candidate;
        }
      }
    } catch (error) {
      if (error instanceof AnalysisPaused) throw error;
      // The normal refresh retries transient Windows reads and records index errors.
    }
    if (this.#status.state === "ready") this.#update({ state: "stale" });
    return this.refresh();
  }

  refresh() {
    const start = performance.now();
    try {
      this.#checkpoint();
      const previous = this.#current;
      const { branch, commit } = measured("gitIdentity", () => currentGit(this.root));
      const saved = !previous && this.#options.cache !== false ? measured("storedIndexReadAndDecode", () => readIndex(this.root, this.scopeKey)) : undefined;
      const cacheCandidate = saved?.state === "found" && saved.stored.branch === branch && saved.stored.commit === commit ? saved : undefined;
      const force = this.#forceResolution || !!previous && previous.snapshot.branch !== branch;
      const project = this.#session.refresh(force, cacheCandidate?.stored.manifest, (stage) => {
        if (stage !== "discovery" || !previous || this.#status.state !== "ready") this.#update({ state: "indexing", stage,
          update: stage === "compiler" || !previous ? "full" : "partial" });
      });
      this.#forceResolution = false;
      const files = measured("snapshotFilesAndSettings", () => currentFiles(project, previous));
      const parts = Object.entries(files).map(([path, state]) => [path, state.hash]).sort(([a], [b]) => a.localeCompare(b));
      const fingerprint = contentHash(JSON.stringify([branch, commit, project.signal, parts]));
      if (previous?.project === project && previous.snapshot.fingerprint === fingerprint) {
        this.#markVerified("full");
        if (this.#status.state !== "ready") this.#update({ state: "ready", stage: undefined, update: "unchanged", error: undefined });
        return previous;
      }
      const changed = new Set(project.sourceNames.filter((file) => previous?.snapshot.files[file]?.hash !== files[file]?.hash));
      const incremental = previous && project.update === "source-edit" && project.sourceNames.length === previous.project.sourceNames.length &&
        changed.size > 0 && [...changed].every((file) => {
          const old = previous.snapshot.files[file];
          return !!old && safeBodyEdit(file, old.text, files[file].text);
        });
      const cacheHit = !previous && project.update === "cache" && !!cacheCandidate;
      const sameGraph = previous?.project === project;
      if (!sameGraph && !cacheHit) this.#update({ state: "indexing", stage: "relations", update: incremental ? "partial" : "full" });
      const graph = sameGraph ? previous.graph : cacheHit ? cacheCandidate.graph :
        measured("graphBuild", () => typeScriptAnalyzer.graph(project, incremental ? previous?.graph : undefined, changed, this.#checkpoint));
      this.#checkpoint();
      const snapshot: Snapshot = {
        capturedAt: new Date().toISOString(), fingerprint, branch, commit, files,
        ...(this.scopeKey ? { scopeKey: this.scopeKey } : {}),
        symbols: graph.symbols, relations: graph.relations, external: graph.external,
      };
      const revision = this.#status.revision + 1;
      let bytes = cacheHit ? cacheCandidate.bytes : 0;
      if (this.#options.cache !== false && !cacheHit) {
        this.#update({ state: "indexing", stage: "save" });
        bytes = measured("storedIndexWrite", () => writeIndex(this.root, project.manifest, graph, branch, commit, this.scopeKey));
      }
      this.#current = { snapshot, project, graph };
      if (previous) {
        const details = compareSnapshots(previous.snapshot, snapshot);
        if (details.files.length || details.branchChanged || details.relations.added.length || details.relations.removed.length) {
          this.changes.push({
            at: snapshot.capturedAt, revision, author: "unknown", previousBranch: previous.snapshot.branch,
            branch, before: previous.snapshot, after: snapshot, changes: details,
          });
          if (this.changes.length > 12) this.changes.shift();
        }
      }
      const found = new Set(project.sourceNames);
      const metrics: NonNullable<IndexStatus["metrics"]> = {
        mode: cacheHit ? "cache" : incremental || sameGraph ? "incremental" : "full",
        cache: cacheHit ? "hit" : this.#options.cache === false ? "disabled" : !bytes ? "unsaved" :
          saved?.state === "found" || saved?.state === "rejected" ? "invalidated" : "written",
        durationMs: Math.round(performance.now() - start), bytes, indexedFiles: found.size,
        excludedFiles: project.layout.inventory.filter((file) => !found.has(file)).length,
        reanalyzedFiles: cacheHit || sameGraph ? 0 : incremental ? changed.size : found.size,
        configs: project.layout.configs.length, packages: project.layout.packages.length,
        symbols: graph.symbols.length, relations: graph.relations.length, rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
      };
      this.#markVerified("full");
      this.#update({ state: "ready", stage: undefined, update: incremental || sameGraph ? "partial" : "unchanged",
        revision, indexedAt: cacheHit ? cacheCandidate.stored.at : snapshot.capturedAt, branch, commit, metrics, error: undefined });
      return this.#current;
    } catch (error) {
      if (error instanceof AnalysisPaused) {
        if (this.#status.state !== "paused") this.#update({ state: "paused", stage: undefined, error: undefined });
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (this.#status.state !== "error" || this.#status.error !== message) this.#update({ state: "error", error: message });
      throw error;
    }
  }

  #reconcile = () => this.query().catch(() => { /* Keep the last good graph visible until the configuration recovers. */ });

  startWatching() {
    if (this.#poll) return;
    try {
      this.#watcher = watch(this.root, { recursive: true, persistent: false }, (event, name) => {
        if (name && (ignoredPath(name) || excludedByScope(this.scope, name.replaceAll("\\", "/")))) return;
        if (name && event === "change" && !/\.(?:[cm]?[jt]sx?|json|ya?ml|lock)$/i.test(name)) return;
        this.#generation++;
        if (!name || /(?:package\.json|[-.]lock\.)$/i.test(name)) this.#forceResolution = true;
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
        this.#generation++;
        this.#update({ watching: false, ...(this.#current && this.#status.state === "ready" ? { state: "stale" } : {}) });
      });
      this.#update({ watching: true });
    } catch {
      this.#update({ watching: false });
    }
    const schedule = () => {
      this.#poll = setTimeout(() => {
        if (!this.#debounce) this.#reconcile();
        schedule();
      }, 1500);
      this.#poll.unref();
    };
    schedule();
  }

  close() {
    this.#closed = true;
    this.#watcher?.close();
    clearTimeout(this.#debounce);
    clearTimeout(this.#poll);
    this.#session.close();
  }
}

class AnalysisPaused extends Error {
  constructor() { super("The index update is paused."); }
}
