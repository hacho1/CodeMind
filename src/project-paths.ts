import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import ts from "typescript";

export const canonical = (path: string) => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();
const ignored = new Set(["node_modules", ".git", ".codemind", ".local", ".codemind-bench", "dist", "coverage", ".next", ".turbo", ".cache"]);

export function retryWindowsRead<T>(read: () => T): T {
  try { return read(); }
  catch (error) {
    if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "UNKNOWN") throw error;
    return read();
  }
}

export const projectStat = (path: string) => retryWindowsRead(() => statSync(path, { throwIfNoEntry: false }));
export const projectRealpath = (path: string) => retryWindowsRead(() => realpathSync.native(path));

export function sensitivePath(path: string) {
  return path.split(/[\\/]/).some((part) => /^\.env(?:\.|$)|^(?:secrets?|credentials?)(?:\.|$)|\.(?:pem|pfx|key)$/i.test(part));
}

export function ignoredPath(path: string) {
  return sensitivePath(path) || path.split(/[\\/]/).some((part) => ignored.has(part.toLowerCase()));
}

export function inside(root: string, file: string): string | undefined {
  const path = relative(root, file);
  if (!path || isAbsolute(path) || path === ".." || path.startsWith(".." + sep)) return undefined;
  return path.split(sep).join("/");
}

export function resolveProjectFile(root: string, name: string): string | undefined {
  if (!name || isAbsolute(name) || /^[a-z]:/i.test(name) || name.split(/[\\/]/).includes("..")) return undefined;
  const candidate = resolve(root, name);
  const path = inside(root, candidate);
  if (!path || ignoredPath(path)) return undefined;
  try {
    const real = projectRealpath(candidate);
    const realPath = inside(root, real);
    return realPath && !ignoredPath(realPath) && projectStat(real)?.isFile() ? real : undefined;
  } catch { return undefined; }
}
