import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "./project.ts";
import { containsSecret, relativeFile } from "./project-store.ts";
import type { IndexState } from "./workspace.ts";

export type GitFile = { path: string; status: string; former?: string; hash: string | null };
export type GitContext = {
  available: boolean;
  branch: string | null;
  commit: string | null;
  files: GitFile[];
  conflicts: string[];
  truncated: boolean;
};
const unmerged = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const shaPattern = /^[a-f0-9]{40,64}$/i;
const maximum = 150;

function git(root: string, args: string[], maxBuffer = 2_000_000) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_CONFIG_PARAMETERS"]) delete (env as NodeJS.ProcessEnv)[key];
  const run = spawnSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"),
    "-c", "core.fsmonitor=false", ...args], { cwd: root, env, encoding: "utf8", windowsHide: true, timeout: 3000, maxBuffer });
  return run.status === 0 ? run.stdout : null;
}

export function changeExcerpt(root: string, file: string, base = "HEAD") {
  const path = relativeFile(root, file);
  if (base !== "HEAD" && !shaPattern.test(base)) throw new Error("Use a valid Git base commit.");
  const diff = git(root, ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=2", base, "--", path], 64_000);
  if (!diff) return undefined;
  const lines = diff.split(/\r?\n/);
  const hunk = lines.findIndex((line) => line.startsWith("@@ "));
  if (hunk < 0) return undefined;
  const excerpt = lines.slice(hunk, hunk + 8);
  return containsSecret(excerpt.join("\n")) ? undefined : excerpt.map((line) => line.slice(0, 180)).join("\n");
}

function workingRoot(root: string) {
  const top = git(root, ["rev-parse", "--show-toplevel"])?.trim();
  if (!top) return false;
  try { return canonical(realpathSync(top)) === canonical(root); } catch { return false; }
}

function row(index: IndexState, path: string, status: string, former?: string): GitFile | undefined {
  try {
    const root = index.project.root;
    const clean = relativeFile(root, path);
    return { path: clean, status, ...(former ? { former: relativeFile(root, former) } : {}), hash: index.snapshot.files[clean]?.hash ?? null };
  } catch { return undefined; }
}

export function gitContext(index: IndexState): GitContext {
  const root = index.project.root;
  const unavailable = { available: false, branch: index.snapshot.branch, commit: null, files: [], conflicts: [], truncated: false };
  if (!existsSync(join(root, ".git")) || !workingRoot(root)) return unavailable;
  const output = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--"]);
  if (output === null) return unavailable;
  const words = output.split("\0");
  const files: GitFile[] = [];
  const conflicts: string[] = [];
  for (let i = 0; i < words.length && words[i]; ++i) {
    const status = words[i].slice(0, 2);
    const path = words[i].slice(3);
    const file = row(index, path, status, /[RC]/.test(status) ? words[++i] : undefined);
    if (file && unmerged.has(status)) conflicts.push(file.path);
    if (file) files.push(file);
  }
  const head = git(root, ["rev-parse", "--verify", "HEAD"])?.trim();
  return {
    available: true, branch: index.snapshot.branch, commit: head && shaPattern.test(head) ? head : null,
    files: files.slice(0, maximum), conflicts: conflicts.slice(0, maximum), truncated: files.length > maximum,
  };
}

function committedChanges(index: IndexState, base: string, current: string) {
  if (!shaPattern.test(base) || !shaPattern.test(current)) return [];
  const raw = git(index.project.root, ["diff", "--no-ext-diff", "--name-status", "-z", base, current, "--"]);
  if (!raw) return [];
  const parts = raw.split("\0");
  const files: GitFile[] = [];
  for (let i = 0; parts[i] && files.length < maximum;) {
    const status = parts[i++];
    const path = parts[i++];
    const moved = /^[RC]/.test(status);
    const item = moved ? row(index, parts[i++], status, path) : row(index, path, status);
    if (item) files.push(item);
  }
  return files;
}

export function changesSince(index: IndexState, initial: GitContext, current: GitContext) {
  const previous = new Map(initial.files.map((file) => [file.path, file]));
  const known = new Map<string, GitFile>();
  if (initial.commit && current.commit && initial.commit !== current.commit) {
    for (const file of committedChanges(index, initial.commit, current.commit)) known.set(file.path, file);
  }
  for (const file of current.files) {
    const old = previous.get(file.path);
    if (!old || old.status !== file.status || old.hash !== file.hash || old.former !== file.former) known.set(file.path, file);
  }
  return {
    baseCommit: initial.commit, currentCommit: current.commit, branchChanged: initial.branch !== current.branch,
    files: [...known.values()].slice(0, maximum),
    preexisting: initial.files.map(({ path }) => path),
    uncertain: initial.truncated || current.truncated || !initial.available || !current.available,
  };
}
