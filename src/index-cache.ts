import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import ts from "typescript";
import type { ProjectManifest } from "./compiler.ts";
import { canonical } from "./project-paths.ts";
import { digest } from "./project-inputs.ts";
import { graphAssembly, type CodeGraph } from "./relations.ts";
import { localStatePath } from "./state.ts";
import { measured } from "./performance.ts";

const name = (scope?: string) => "analysis-v1" + (scope ? "-" + scope : "") + ".json";
const max = 96 * 1024 * 1024;
const format = 1;
const identity = (root: string) => digest(canonical(root));
type GraphData = Pick<CodeGraph, "symbols" | "relations" | "external" | "uncertain">;
type Stored = {
  format: number; compiler: string; project: string; at: string; branch: string | null; commit: string | null;
  manifest: ProjectManifest; graph: GraphData;
};

function valid(value: Stored) {
  const { manifest, graph } = value;
  return /^[a-f0-9]{64}$/.test(manifest?.layoutKey ?? "") && Array.isArray(manifest.probes) && Array.isArray(manifest.owners) &&
    manifest.probes.length <= 150_000 && manifest.owners.length <= 75_000 &&
    manifest.probes.every(([kind, path, state]) => ["read", "file", "dir", "dirs", "real"].includes(kind) &&
      typeof path === "string" && (typeof state === "string" || state === null)) &&
    manifest.owners.every(([file, scope]) => typeof file === "string" && typeof scope === "string") &&
    [graph?.symbols, graph?.relations, graph?.external, graph?.uncertain].every((items) => Array.isArray(items));
}

export function readIndex(root: string, scope?: string) {
  try {
    const path = localStatePath(root, name(scope), false);
    const bytes = path && statSync(path, { throwIfNoEntry: false })?.size;
    if (!path || bytes === undefined) return { state: "missing" as const };
    if (!bytes || bytes > max) return { state: "rejected" as const };
    const text = measured("storedIndexFileRead", () => readFileSync(path, "utf8"));
    const separator = text.indexOf("\n");
    const body = text.slice(separator + 1);
    if (separator !== 64 || text.slice(0, separator) !== digest(body)) return { state: "rejected" as const };
    const value = JSON.parse(body) as Stored;
    if (value.format !== format || value.compiler !== ts.version || value.project !== identity(root) || !valid(value)) {
      return { state: "rejected" as const };
    }
    const { graph } = value;
    const local = graph.relations.filter((edge): edge is CodeGraph["local"][number] => "imports" in edge && "specifier" in edge);
    return { state: "found" as const, stored: value, bytes,
      graph: measured("graphRestore", () => graphAssembly(graph.symbols, graph.relations, { local, external: graph.external, uncertain: graph.uncertain })) };
  } catch { return { state: "rejected" as const }; }
}

export function writeIndex(root: string, manifest: ProjectManifest, graph: CodeGraph, branch: string | null, commit: string | null, scope?: string) {
  if (manifest.probes.length > 150_000) return 0;
  let temporary: string | undefined;
  try {
    const path = localStatePath(root, name(scope), true)!;
    const { symbols, relations, external, uncertain } = graph;
    const data: Stored = { format, compiler: ts.version, project: identity(root), at: new Date().toISOString(), branch, commit,
      manifest, graph: { symbols, relations, external, uncertain } };
    const body = JSON.stringify(data);
    const bytes = Buffer.byteLength(body) + 65;
    if (bytes > max) return 0;
    temporary = path + "." + randomUUID() + ".tmp";
    writeFileSync(temporary, digest(body) + "\n" + body, { flag: "wx" });
    renameSync(temporary, path);
    return bytes;
  } catch { return 0; }
  finally {
    if (temporary) { try { rmSync(temporary, { force: true }); } catch { /* A failed cache write remains unused. */ } }
  }
}
