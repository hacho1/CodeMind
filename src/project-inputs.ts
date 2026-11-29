import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import ts from "typescript";
import { canonical, inside, projectRealpath, projectStat, sensitivePath } from "./project-paths.ts";

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export type Probe = [kind: "read" | "file" | "dir" | "dirs" | "real", path: string, value: string | null];
const compilerLibrary = projectRealpath(dirname(ts.getDefaultLibFilePath({})));

export class ProjectInputs {
  readonly #checks = new Map<string, string | null>();
  readonly #texts = new Map<string, string | undefined>();
  readonly #paths = new Map<string, string | undefined>();
  readonly #observed = new Map<string, Probe>();
  readonly #root: string;
  readonly check: () => void;

  constructor(root: string, check: () => void) {
    this.#root = root;
    this.check = check;
  }

  #within(path: string) {
    const local = inside(this.#root, path);
    return canonical(path) === canonical(this.#root) ||
      (local ? !sensitivePath(local) && !local.split("/").some((part) => /^\.(?:git|codemind|local|codemind-bench)$/i.test(part)) :
        canonical(path) === canonical(compilerLibrary) || !!inside(compilerLibrary, path));
  }

  #physical(path: string) {
    if (!this.#paths.has(path)) {
      let physical: string | undefined;
      try {
        if (this.#within(path)) {
          const resolved = projectRealpath(path);
          if (this.#within(resolved)) physical = resolved;
        }
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
      this.#paths.set(path, physical);
    }
    return this.#paths.get(path);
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
        switch (kind) {
          case "read": {
            const file = projectStat(physical)?.isFile();
            const text = file ? ts.sys.readFile(physical) ?? ts.sys.readFile(physical) : undefined;
            if (file && text === undefined) throw new Error("Unable to read a current compiler input.");
            this.#texts.set(path, text);
            value = text === undefined ? null : canonical(physical) + ":" + digest(text);
            break;
          }
          case "file": value = projectStat(physical)?.isFile() ? canonical(physical) : null; break;
          case "dir": value = projectStat(physical)?.isDirectory() ? canonical(physical) : null; break;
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
  changes(probes: Probe[]) { return probes.filter(([kind, path, value]) => this.#probe(kind, path) !== value); }
  entries() { return [...this.#observed.values()].sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y)); }
}
