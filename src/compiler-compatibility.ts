import { readFileSync, statSync } from "node:fs";
import ts from "typescript";
import type { Project } from "./compiler.ts";
import { inside, projectRealpath } from "./project-paths.ts";
import { resolve } from "node:path";

export function compilerCompatibility(root: string, project?: Project) {
  let detected: string | null = null;
  try {
    const manifest = projectRealpath(resolve(root, "node_modules/typescript/package.json"));
    if (inside(root, manifest) && statSync(manifest).size <= 64_000) {
      const version = JSON.parse(readFileSync(manifest, "utf8")).version;
      if (typeof version === "string" && /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][\w.+-]+)?$/.test(version)) detected = version;
    }
  } catch { /* The project compiler is optional and is never imported. */ }
  const configs = project?.layout.configs ?? [];
  return {
    analyzer: ts.version,
    projectCompiler: detected,
    projectDiagnostics: "unverified" as const,
    versionDiffers: detected !== null && detected !== ts.version,
    configurations: configs.map(({ id }) => id),
    references: configs.reduce((sum, { config }) => sum + (config.projectReferences?.length ?? 0), 0),
    implicitRootDirs: configs.filter(({ config }) => !config.options.rootDir).map(({ id }) => id),
    partial: !!project?.layout.scope.config || Boolean(project?.layout.scope.exclude.length),
  };
}
