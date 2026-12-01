import { createHash } from "node:crypto";
import { basename } from "node:path";
import { z } from "zod";

const relativePath = z.string().trim().min(1).max(320).transform((value) => value.replaceAll("\\", "/").replace(/\/+$/, ""))
  .refine((path) => !/[:\u0000-\u001f]/u.test(path) && path.split("/").every((part) => part && part !== "." && part !== ".."),
    "Use project-relative paths.");
export const analysisScopeSchema = z.object({
  config: relativePath.refine((path) => /^(?:tsconfig(?:\.[\w.-]+)?|jsconfig)\.json$/i.test(basename(path))).nullable().optional(),
  exclude: z.array(relativePath).max(20).optional(),
}).strict().transform(({ config, exclude }) => ({ config: config ?? null, exclude: [...new Set(exclude ?? [])].sort() }));
export type AnalysisScope = z.output<typeof analysisScopeSchema>;
export const defaultAnalysisScope: AnalysisScope = { config: null, exclude: [] };

export function scopeKey(scope: AnalysisScope) {
  return scope.config || scope.exclude.length ? createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24) : undefined;
}

export function excludedByScope(scope: AnalysisScope, file: string) {
  const candidate = process.platform === "win32" ? file.toLowerCase() : file;
  return scope.exclude.some((entry) => {
    const folder = process.platform === "win32" ? entry.toLowerCase() : entry;
    return candidate === folder || candidate.startsWith(folder + "/");
  });
}
