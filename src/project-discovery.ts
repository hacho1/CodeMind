import { readdirSync } from "node:fs";
import { basename, dirname, matchesGlob, resolve } from "node:path";
import ts from "typescript";
import { parse as readYaml } from "yaml";
import { canonical, ignoredPath, inside, resolveProjectFile, retryWindowsRead } from "./project-paths.ts";
import { digest, type ProjectInputs } from "./project-inputs.ts";
import { defaultAnalysisScope, excludedByScope, scopeKey, type AnalysisScope } from "./analysis-scope.ts";

const sources = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const buildSettings = /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-workspace\.yaml|pnpm-lock\.yaml|yarn\.lock)$/i;
const maxEntries = 75_000;
const maxConfigs = 80;
export const sourceLanguage = (file: string) => /\.(?:[cm]?js|jsx)$/i.test(file) ? "javascript" : "typescript";
const relative = (root: string, name: string) => inside(root, name) ?? ".";

export type ProjectConfig = { id: string; directory: string; config: ts.ParsedCommandLine };
export type WorkspacePackage = { name: string; directory: string; manifest: string; configs: string[] };
export type ProjectLayout = {
  key: string;
  inventoryKey: string;
  configs: ProjectConfig[];
  packages: WorkspacePackage[];
  inventory: string[];
  settings: string[];
  notes: string[];
  outputDirs: string[];
  outputFiles: Set<string>;
  scope: AnalysisScope;
};

type Entries = { files: string[]; directories: string[] };
const empty: Entries = { files: [], directories: [] };
class ConfigUnavailable extends Error {}
// The pinned compiler uses this matcher for include/exclude semantics. Supplying
// our inventory keeps it from walking symlinks or excluded directories.
const matchFiles = (ts as typeof ts & { matchFiles: (
  path: string, extensions: readonly string[] | undefined, excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined, caseSensitive: boolean, currentDirectory: string,
  depth: number | undefined, directory: (path: string) => Entries, realpath: (path: string) => string,
) => string[] }).matchFiles;

function inventory(root: string, check: () => void, scope: AnalysisScope) {
  const found: string[] = [];
  const tree = new Map<string, Entries>();
  const directories = [""];
  let count = 0;
  while (directories.length) {
    check();
    const folder = directories.pop()!;
    const entries = retryWindowsRead(() => readdirSync(resolve(root, folder), { withFileTypes: true }));
    const index: Entries = { files: [], directories: [] };
    tree.set(canonical(resolve(root, folder)), index);
    for (const entry of entries) {
      const file = folder ? folder + "/" + entry.name : entry.name;
      if (ignoredPath(file) || excludedByScope(scope, file) || entry.isSymbolicLink()) continue;
      if (++count > maxEntries) throw new Error("Workspace discovery exceeded 75,000 entries. Select a narrower project root.");
      if (entry.isDirectory()) {
        directories.push(file);
        index.directories.push(entry.name);
      } else if (entry.isFile()) {
        index.files.push(entry.name);
        if (sources.test(file) || /^(?:tsconfig(?:\.[\w.-]+)?|jsconfig)\.json$/i.test(entry.name) || buildSettings.test(entry.name)) found.push(file);
      }
    }
  }
  const inventoryKey = digest(JSON.stringify([...tree].sort(([a], [b]) => a.localeCompare(b))
    .map(([path, { files, directories }]) => [path, files.sort(), directories.sort()])));
  return { entries: found.sort(), tree, inventoryKey };
}

export function currentInventoryKey(root: string, check: () => void, scope = defaultAnalysisScope) {
  return inventory(root, check, scope).inventoryKey;
}

function manifest(text?: string): { name?: unknown; workspaces?: unknown } {
  if (!text) return {};
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function workspacePatterns(files: Set<string>, root: string, io: ProjectInputs, notes: string[]) {
  if (files.has("pnpm-workspace.yaml")) {
    const text = io.readFile(resolve(root, "pnpm-workspace.yaml")) ?? "";
    try {
      if (text.length > 128_000) throw new Error();
      const value = readYaml(text, { maxAliasCount: 0, strict: true }) as { packages?: unknown } | null;
      return Array.isArray(value?.packages) ? value.packages as unknown[] : ["**"];
    } catch {
      notes.push("pnpm-workspace.yaml could not be parsed. Only explicit TypeScript configs will be used.");
      return [];
    }
  }
  const configured = manifest(io.readFile(resolve(root, "package.json"))).workspaces;
  if (Array.isArray(configured)) return configured;
  const packages = (configured as { packages?: unknown } | null)?.packages;
  return Array.isArray(packages) ? packages : [];
}

function packageFolders(files: string[], patterns: unknown[], notes: string[]) {
  const globs = patterns.filter((value): value is string => typeof value === "string" && value.length > 0 && value.length <= 200)
    .slice(0, 120).map((value) => value.replace(/^(!?)\.\//, "$1").replace(/\/$/, ""));
  if (patterns.length !== globs.length) notes.push("Some workspace patterns exceeded the discovery limits.");
  return [".", ...files.filter((file) => file !== "package.json" && basename(file) === "package.json").map((file) => dirname(file).replaceAll("\\", "/"))
    .filter((folder) => globs.some((pattern) => !pattern.startsWith("!") && matchesGlob(folder, pattern)) &&
      !globs.some((pattern) => pattern.startsWith("!") && matchesGlob(folder, pattern.slice(1))))];
}

export function discoverProject(root: string, io: ProjectInputs, scope = defaultAnalysisScope): ProjectLayout {
  const { entries, tree, inventoryKey } = inventory(root, io.check, scope);
  const known = new Set(entries);
  const notes: string[] = [];
  const folders = packageFolders(entries, workspacePatterns(known, root, io, notes), notes);
  const settings = new Set(entries.filter((path) => buildSettings.test(basename(path))));
  const configs = new Map<string, ProjectConfig>();
  const host: ts.ParseConfigFileHost = {
    ...ts.sys, readFile: (file) => {
      const text = io.readFile(file);
      const path = inside(root, file);
      if (text !== undefined && path && !ignoredPath(path) && /\.json$/i.test(path)) settings.add(path);
      return text;
    },
    fileExists: io.fileExists,
    directoryExists: io.directoryExists,
    getDirectories: io.getDirectories,
    realpath: io.realpath,
    readDirectory: (folder, ext, exclude, include, depth) =>
      matchFiles(folder, ext, exclude, include, ts.sys.useCaseSensitiveFileNames, root, depth,
        (path) => tree.get(canonical(resolve(root, path))) ?? empty, io.realpath),
    onUnRecoverableConfigFileDiagnostic: () => {},
  };

  function add(full: string) {
    io.check();
    const path = inside(root, full);
    const physical = path && resolveProjectFile(root, path);
    if (!physical || excludedByScope(scope, inside(root, physical)!)) throw new ConfigUnavailable("A TypeScript project reference is missing, excluded, or outside the selected root.");
    const id = inside(root, physical)!;
    if (configs.has(canonical(id))) return;
    if (configs.size >= maxConfigs) throw new Error("Workspace discovery exceeded 80 TypeScript configs.");
    let parseError: string | undefined;
    const config = ts.getParsedCommandLineOfConfigFile(physical, {}, { ...host,
      onUnRecoverableConfigFileDiagnostic: ({ messageText }) => { parseError = ts.flattenDiagnosticMessageText(messageText, "\n"); } });
    const configErrors = config?.errors.filter(({ code }) => code !== 18003 || !config.projectReferences?.length) ?? [];
    if (!config || configErrors.length || parseError) {
      const issue = configErrors[0] ? ts.flattenDiagnosticMessageText(configErrors[0].messageText, "\n") : parseError;
      throw new ConfigUnavailable(id + ": " + (issue ?? "Unable to read the project configuration.")
        .replaceAll(root, ".").replaceAll(root.replaceAll("\\", "/"), "."));
    }
    config.fileNames = config.fileNames.filter((name) => {
      const file = inside(root, name);
      return !!file && !ignoredPath(file) && io.fileExists(name);
    });
    configs.set(canonical(id), { id, directory: relative(root, dirname(physical)), config });
    settings.add(id);
    for (const reference of config.projectReferences ?? []) add(ts.resolveProjectReferencePath(reference));
  }

  if (scope.config) {
    add(resolve(root, scope.config));
    notes.push("Scoped analysis starts at " + scope.config + " and includes reachable references and dependencies.");
  }
  if (scope.exclude.length) notes.push("Excluded directories: " + scope.exclude.join(", "));
  for (const folder of scope.config ? [] : folders) {
    const dir = resolve(root, folder);
    const names = ["tsconfig.json", "jsconfig.json"].map((file) => resolve(dir, file));
    const choice = names.find((name) => io.fileExists(name));
    if (!choice) continue;
    if (folder === ".") { add(choice); continue; }
    const prior = new Set(configs.keys());
    try { add(choice); }
    catch (error) {
      if (!(error instanceof ConfigUnavailable)) throw error;
      for (const key of configs.keys()) if (!prior.has(key)) configs.delete(key);
      if (notes.length < maxConfigs) notes.push("Optional workspace configuration skipped: " + error.message);
    }
  }
  if (!configs.size && !folders.slice(1).length) {
    for (const file of entries.filter((path) => basename(path) === "tsconfig.json" || basename(path) === "jsconfig.json")) add(resolve(root, file));
  }
  if (!configs.size) throw new Error("No tsconfig.json, jsconfig.json, or configured workspace projects were found in the selected directory.");

  const configsList = [...configs.values()];
  const packageList = [...new Set([...(scope.config ? [] : folders), ...configsList.map(({ directory }) => directory)])].flatMap((directory) => {
    const manifestPath = directory === "." ? "package.json" : directory + "/package.json";
    if (!known.has(manifestPath) && directory !== ".") return [];
    const name = manifest(io.readFile(resolve(root, manifestPath))).name;
    return [{ name: typeof name === "string" ? name.slice(0, 160) : directory === "." ? basename(root) : directory, directory,
      manifest: known.has(manifestPath) ? manifestPath : "", configs: configsList.filter((config) => config.directory === directory).map(({ id }) => id) }];
  });
  const outputDirs = configsList.flatMap(({ config }) => [config.options.outDir, config.options.declarationDir].flatMap((path) => path && inside(root, path) || []));
  const outputFiles = new Set(configsList.flatMap(({ config }) => config.options.outFile && inside(root, config.options.outFile) || []));
  const settingsList = [...settings].sort();
  const sourceInventory = entries.filter((path) => sources.test(path));
  return {
    inventoryKey, scope,
    key: digest(JSON.stringify([ts.version, settingsList.map((path) => [path, digest(io.readFile(resolve(root, path)) ?? "")]),
      configsList.map(({ id, config }) => [id, config.fileNames, config.projectReferences, config.options]), sourceInventory,
      ...(scopeKey(scope) ? [scopeKey(scope)] : [])])),
    configs: configsList, packages: packageList, inventory: sourceInventory, settings: settingsList,
    notes, outputDirs, outputFiles,
  };
}
