import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { setImmediate } from "node:timers/promises";
import ts from "typescript";
import { canonical, inside, projectRealpath, projectStat, sensitivePath } from "./project-paths.ts";
import { measured } from "./performance.ts";
import { defaultAnalysisScope, excludedByScope, type AnalysisScope } from "./analysis-scope.ts";

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export type Probe = [kind: "read" | "file" | "dir" | "dirs" | "real", path: string, value: string | null];
const compilerLibrary = projectRealpath(dirname(ts.getDefaultLibFilePath({})));

function within(root: string, path: string) {
  const local = inside(root, path);
  return canonical(path) === canonical(root) ||
    (local ? !sensitivePath(local) && !local.split("/").some((part) => /^\.(?:git|codemind|local|codemind-bench)$/i.test(part)) :
      canonical(path) === canonical(compilerLibrary) || !!inside(compilerLibrary, path));
}

export class ProjectInputs {
  readonly #checks = new Map<string, string | null>();
  readonly #texts = new Map<string, string | undefined>();
  readonly #paths = new Map<string, string | undefined>();
  readonly #metadata = new Map<string, ReturnType<typeof projectStat>>();
  readonly #observed = new Map<string, Probe>();
  readonly #root: string;
  readonly #scope: AnalysisScope;
  readonly check: () => void;

  constructor(root: string, check: () => void, scope = defaultAnalysisScope) {
    this.#root = root;
    this.#scope = scope;
    this.check = check;
  }

  #within(path: string) {
    const local = inside(this.#root, path);
    return (!local || !excludedByScope(this.#scope, local)) && within(this.#root, path);
  }

  #physical(path: string) {
    if (!this.#paths.has(path)) {
      let physical: string | undefined;
      try {
        if (this.#within(path)) {
          const resolved = measured("pathResolution", () => projectRealpath(path));
          if (this.#within(resolved)) physical = resolved;
        }
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
      this.#paths.set(path, physical);
    }
    return this.#paths.get(path);
  }

  #read(physical: string) {
    const span = /\.(?:json|ya?ml|lock)$/i.test(physical) ? "settingsRead" :
      /\.d\.[cm]?ts$/i.test(physical) ? "externalInputRead" : "sourceRead";
    return measured(span, () => ts.sys.readFile(physical) ?? ts.sys.readFile(physical));
  }

  #hashed(physical: string, text: string) {
    return canonical(physical) + ":" + measured("contentHash", () => digest(text));
  }

  #probe(kind: Probe[0], name: string) {
    const path = resolve(this.#root, name);
    if (!this.#within(path)) return null;
    const key = kind + ":" + path;
    if (!this.#checks.has(key)) {
      this.check();
      const physical = this.#physical(path);
      let value: string | null = null;
      if (physical) {
        const metadata = () => {
          if (!this.#metadata.has(physical)) this.#metadata.set(physical, measured("fileMetadata", () => projectStat(physical)));
          return this.#metadata.get(physical);
        };
        switch (kind) {
          case "read": {
            const file = metadata()?.isFile();
            const text = file ? this.#read(physical) : undefined;
            if (file && text === undefined) throw new Error("Unable to read a current compiler input.");
            this.#texts.set(path, text);
            value = text === undefined ? null : this.#hashed(physical, text);
            break;
          }
          case "file": value = metadata()?.isFile() ? canonical(physical) : null; break;
          case "dir": value = metadata()?.isDirectory() ? canonical(physical) : null; break;
          case "dirs":
            value = JSON.stringify(ts.sys.getDirectories(physical).filter((entry) => this.#physical(resolve(physical, entry))).sort());
            break;
          case "real": value = physical; break;
        }
      }
      this.#checks.set(key, value);
    }
    const value = this.#checks.get(key) ?? null;
    this.#observed.set(key, [kind, path, value]);
    return value;
  }

  readFile = (name: string) => {
    this.#probe("read", name);
    return this.#texts.get(resolve(this.#root, name));
  };
  version = (name: string) => this.#probe("read", name) ?? "";
  fileExists = (path: string) => this.#probe("file", path) !== null;
  directoryExists = (path: string) => this.#probe("dir", path) !== null;
  getDirectories = (path: string): string[] => JSON.parse(this.#probe("dirs", path) ?? "[]");
  realpath = (path: string) => this.#probe("real", path) ?? path;
  same(probes: Probe[]) { return probes.every(([kind, path, value]) => this.#within(path) && this.#probe(kind, path) === value); }
  async verify(probes: Probe[], unchanged: () => boolean) {
    const reads = process.platform === "win32" ? probes.filter(([kind, , value]) => kind === "read" && value !== null) : [];
    const readFiles = new Set<string>();
    for (let i = 0; i < reads.length; i++) {
      const [, path, expected] = reads[i];
      const physical = this.#physical(path);
      if (!physical || !expected?.startsWith(canonical(physical) + ":")) return false;
      // A successful regular file read on Windows also proves file existence.
      // Resolve the current path within the allowed roots before opening it.
      const text = this.#read(physical);
      if (text === undefined || this.#hashed(physical, text) !== expected) return false;
      readFiles.add(path);
      if ((i & 127) === 127) {
        await setImmediate();
        this.check();
        if (!unchanged()) return false;
      }
    }
    // Yield between bounded batches so watcher events and other requests can run.
    for (let i = 0; i < probes.length; i++) {
      const [kind, path, value] = probes[i];
      if (readFiles.has(path) && kind === "read") continue;
      if (readFiles.has(path) && kind === "file" && canonical(this.#physical(path)!) === value) continue;
      if (!this.#within(path) || this.#probe(kind, path) !== value) return false;
      if ((i & 127) === 127) {
        await setImmediate();
        this.check();
        if (!unchanged()) return false;
      }
    }
    return true;
  }
  changes(probes: Probe[]) { return probes.filter(([kind, path, value]) => this.#probe(kind, path) !== value); }
  entries() { return [...this.#observed.values()].sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y)); }
}
