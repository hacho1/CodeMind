import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, type Stats } from "node:fs";
import { createHash } from "node:crypto";
import { join, posix } from "node:path";
import ts from "typescript";
import { excludedByScope } from "./analysis-scope.ts";
import type { ContractSpec, ContractTarget } from "./contract-schema.ts";
import { canonical, ignoredPath, inside, projectRealpath, sensitivePath } from "./project-paths.ts";
import { relativeFile } from "./project-store.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash, declarationName, type SymbolNode } from "./relations.ts";
import { compareSnapshots, type IndexState, type Snapshot, type Workspace } from "./workspace.ts";

const maxFileBytes = 8 * 1024 * 1024;
const maxTotalBytes = 160 * 1024 * 1024;
const maxEntries = 18_000;
const maxFiles = 6_000;

type Hole = { path: string; reason: "excluded" | "link" | "unreadable" | "limit" };
export type FileManifest = {
  files: Record<string, string>; holes: Hole[]; holeCount: number; sensitive: number; limited: boolean; hash: string;
};
export type ContractObservation = {
  index: IndexState; manifest: FileManifest; fingerprint: string; scope: string;
};

function sameFile(left: Stats, right: Stats) {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function readHash(root: string, full: string, expected: Stats) {
  const real = projectRealpath(full);
  if (!inside(root, real) || canonical(real) !== canonical(full)) throw new Error("Project file alias");
  const descriptor = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(descriptor);
    if (!before.isFile() || !sameFile(before, expected) || before.size > maxFileBytes) throw new Error("Project file changed");
    const bytes = Buffer.alloc(before.size);
    let count = 0;
    while (count < bytes.length) {
      const read = readSync(descriptor, bytes, count, bytes.length - count, count);
      if (!read) throw new Error("Project file changed while hashing");
      count += read;
    }
    if (!sameFile(before, fstatSync(descriptor)) || canonical(projectRealpath(full)) !== canonical(real)) {
      throw new Error("Project file changed while hashing");
    }
    return createHash("sha256").update(bytes).digest("hex");
  } finally { closeSync(descriptor); }
}

function scanFiles(workspace: Workspace): FileManifest {
  const { root, scope } = workspace;
  const rows: [string, string][] = [];
  const holes: Hole[] = [];
  let holeCount = 0, sensitive = 0, seen = 0, bytes = 0, limited = false;
  const skip = (path: string, reason: Hole["reason"]) => {
    holeCount++;
    if (holes.length < 128) holes.push({ path, reason });
  };
  const directories = [""];
  while (directories.length && !limited) {
    const directory = directories.pop()!;
    const abs = join(root, directory);
    let entries;
    try {
      if (directory && canonical(projectRealpath(abs)) !== canonical(abs)) { skip(directory, "link"); continue; }
      entries = readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
    } catch { skip(directory || ".", "unreadable"); continue; }
    for (const entry of entries) {
      const path = directory ? directory + "/" + entry.name : entry.name;
      if (sensitivePath(path) || containsSecret(path)) { sensitive++; continue; }
      if (ignoredPath(path)) continue;
      if (++seen > maxEntries || rows.length >= maxFiles) { limited = true; break; }
      if (excludedByScope(scope, path)) { skip(path, "excluded"); continue; }
      if (entry.isSymbolicLink()) { skip(path, "link"); continue; }
      if (entry.isDirectory()) { directories.push(path); continue; }
      if (!entry.isFile()) { skip(path, "unreadable"); continue; }
      const full = join(root, path);
      try {
        const stat = lstatSync(full);
        if (!stat.isFile() || stat.isSymbolicLink()) { skip(path, "link"); continue; }
        if (stat.size > maxFileBytes || bytes + stat.size > maxTotalBytes) { skip(path, "limit"); continue; }
        bytes += stat.size;
        rows.push([path, readHash(root, full, stat)]);
      } catch { skip(path, "unreadable"); }
    }
  }
  rows.sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1);
  const hash = contentHash(JSON.stringify([rows, holes, holeCount, limited, sensitive]));
  return { files: Object.fromEntries(rows), holes, holeCount, sensitive, limited, hash };
}

export function observeContract(workspace: Workspace): ContractObservation {
  const index = workspace.refresh();
  const manifest = scanFiles(workspace);
  const scope = workspace.scopeKey ?? "default";
  const fingerprint = contentHash(JSON.stringify([scope, index.snapshot.fingerprint, manifest.hash,
    index.snapshot.branch, index.snapshot.commit ?? null]));
  return { index, manifest, scope, fingerprint };
}

export function changedContractFiles(before: FileManifest, after: FileManifest) {
  const input = (manifest: FileManifest): Snapshot => ({
    capturedAt: "", fingerprint: manifest.hash, branch: null, symbols: [], relations: [],
    files: Object.assign(Object.create(null), Object.fromEntries(Object.entries(manifest.files).map(([path, hash]) => [path, { hash, text: "" }]))),
  });
  return compareSnapshots(input(before), input(after)).files;
}

export function fileHash(manifest: FileManifest, path: string) {
  if (Object.hasOwn(manifest.files, path)) return manifest.files[path];
  if (process.platform === "win32") {
    const actual = Object.keys(manifest.files).find((file) => canonical(file) === canonical(path));
    if (actual) return manifest.files[actual];
  }
  return undefined;
}

export function physicalPath(root: string, path: string) {
  const clean = relativeFile(root, path);
  let current = root;
  for (const part of clean.split("/")) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break;
    if (entry.isSymbolicLink() || !inside(root, projectRealpath(current))) {
      throw new Error("Contract targets must stay inside the project and may not use links or junctions.");
    }
  }
  return clean;
}

export function globPath(root: string, path: string) {
  const value = path.replaceAll("\\", "/");
  const parts = value.split("/");
  if (/[:<>|\u0000-\u001f]/.test(value) || ignoredPath(value) ||
    parts.some((part) => !part || part === "." || part === ".." || /[. ]$/.test(part))) {
    throw new Error("Use a non-sensitive project-relative glob.");
  }
  const firstGlob = parts.findIndex((part) => /[*?[\]{}()!+@]/.test(part));
  const prefix = parts.slice(0, firstGlob < 0 ? parts.length : firstGlob).join("/");
  if (prefix) physicalPath(root, prefix);
  return value;
}

export function matchesPath(target: ContractTarget, path: string, packages: ReturnType<typeof packagePaths>) {
  const candidate = canonical(path);
  const value = canonical(target.value);
  switch (target.kind) {
    case "file": return candidate === value;
    case "directory": return candidate === value || candidate.startsWith(value + "/");
    case "glob": return posix.matchesGlob(candidate, value);
    case "package": {
      if (!Object.hasOwn(packages.names, target.value)) return false;
      const owner = packages.roots.find((root) => root === "." || candidate === root || candidate.startsWith(root + "/"));
      return owner === canonical(packages.names[target.value]);
    }
    case "symbol": return false;
  }
}

export function missingCoverage(manifest: FileManifest, path: string) {
  const at = canonical(path);
  return manifest.limited || manifest.holeCount > manifest.holes.length || manifest.holes.some(({ path: gap }) =>
    gap === "." || at === canonical(gap) || at.startsWith(canonical(gap) + "/"));
}

export function packagePaths(index: IndexState, manifest: FileManifest) {
  const locations = new Map<string, string[]>();
  for (const { name, directory } of index.project.layout.packages) {
    locations.set(name, [...(locations.get(name) ?? []), directory]);
  }
  const names = Object.fromEntries([...locations].filter(([, paths]) => paths.length === 1).map(([name, [directory]]) => [name, directory]));
  const roots = [...new Set([...index.project.layout.packages.map(({ directory }) => canonical(directory || ".")),
    ...Object.keys(manifest.files).filter((path) => canonical(posix.basename(path)) === "package.json")
      .map((path) => canonical(posix.dirname(path)))])].sort((a, b) => b.length - a.length);
  return { names, roots };
}

type SymbolStamp = Pick<SymbolNode, "id" | "file" | "line" | "column" | "hash" | "signature" | "exported">;
export function contractSymbols(index: IndexState, draft: ContractSpec) {
  const select = new Set([...draft.protected, ...draft.scope.targets].filter(({ kind }) => kind === "symbol").map(({ value }) => value));
  const api = draft.requirements.flatMap(({ check }) => check.kind === "api" ? [check] : []);
  for (const check of api) for (const id of check.symbols) select.add(id);
  const all = api.some(({ symbols }) => !symbols.length);
  const stamps: SymbolStamp[] = index.graph.symbols.filter(({ id, exported }) => select.has(id) || all && exported)
    .map(({ id, file, line, column, hash, signature, exported }) => ({ id, file, line, column, hash, signature, exported }));
  return { items: stamps.slice(0, 15_000), limited: stamps.length > 15_000 };
}

export function outsideAllowedSymbols(index: IndexState, draft: ContractSpec) {
  const ids = new Set(draft.scope.targets.filter(({ kind }) => kind === "symbol").map(({ value }) => value));
  const groups = new Map<string, SymbolNode[]>();
  for (const symbol of index.graph.symbols) {
    if (ids.has(symbol.id)) groups.set(symbol.file, [...(groups.get(symbol.file) ?? []), symbol]);
  }
  const result: [string, string][] = [];
  for (const [file, symbols] of groups) {
    const text = index.snapshot.files[file]?.text;
    if (text === undefined) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const points = new Set(symbols.map(({ line, column }) => source.getPositionOfLineAndCharacter(line - 1, column - 1)));
    const spans: { from: number; to: number }[] = [];
    const visit = (node: ts.Node) => {
      const name = declarationName(node);
      if (name && points.delete(name.getStart(source))) spans.push({ from: node.getStart(source), to: node.end });
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (points.size) continue;
    let end = 0;
    const outside: string[] = [];
    for (const { from, to } of spans.sort((a, b) => a.from - b.from)) {
      if (from >= end) outside.push(text.slice(end, from));
      end = Math.max(end, to);
    }
    outside.push(text.slice(end));
    result.push([file, contentHash(JSON.stringify([symbols.map(({ id }) => id).sort(), outside]))]);
  }
  return Object.fromEntries(result);
}
