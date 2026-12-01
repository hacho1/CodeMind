import { resolve } from "node:path";
import ts from "typescript";
import { discoverProject, sourceLanguage, type ProjectConfig, type ProjectLayout } from "./project-discovery.ts";
import { ProjectInputs, digest, type Probe } from "./project-inputs.ts";
import { canonical, ignoredPath, inside, projectRealpath, projectStat } from "./project-paths.ts";
import { measured } from "./performance.ts";
import { defaultAnalysisScope } from "./analysis-scope.ts";

export type ProjectManifest = { layoutKey: string; probes: Probe[]; owners: [file: string, scope: string][] };
export type ProjectScope = { id: string; service: ts.LanguageService; program: ts.Program };
export type Project = {
  root: string;
  layout: ProjectLayout;
  service: ts.LanguageService;
  program: ts.Program;
  sources: Map<string, ts.SourceFile>;
  sourceNames: string[];
  scopes: ProjectScope[];
  sourcePath: (name: string) => string | undefined;
  scopeFor: (file: string) => ProjectScope;
  read: (file: string) => string | undefined;
  manifest: ProjectManifest;
  signal: string;
  update: "full" | "source-edit" | "cache";
};

type Runtime = { instance: ts.LanguageService; io: ProjectInputs; generation: number };
const codeFile = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

function runtime(item: ProjectConfig, layout: ProjectLayout, root: string, io: ProjectInputs, registry: ts.DocumentRegistry): Runtime {
  const slot = { io, generation: 0 } as Runtime;
  const snapshots = new Map<string, { version: string; value: ts.IScriptSnapshot }>();
  const configs = new Map(layout.configs.map((config) => [canonical(resolve(root, config.id)), config.config]));
  const host: ts.LanguageServiceHost & { useSourceOfProjectReferenceRedirect: () => boolean } = {
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getCompilationSettings: () => item.config.options,
    getScriptFileNames: () => item.config.fileNames,
    getProjectReferences: () => item.config.projectReferences,
    getParsedCommandLine: (file) => configs.get(canonical(resolve(root, file))),
    useSourceOfProjectReferenceRedirect: () => true,
    getProjectVersion: () => String(slot.generation),
    getScriptVersion: (file) => slot.io.version(file),
    getScriptSnapshot: (file) => {
      const version = slot.io.version(file);
      if (!version) return undefined;
      const cached = snapshots.get(file);
      if (cached?.version === version) return cached.value;
      const value = ts.ScriptSnapshot.fromString(slot.io.readFile(file)!);
      snapshots.set(file, { version, value });
      return value;
    },
    getCurrentDirectory: () => resolve(root, item.directory),
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getNewLine: () => ts.sys.newLine,
    readFile: (file) => slot.io.readFile(file),
    fileExists: (file) => slot.io.fileExists(file),
    directoryExists: (file) => slot.io.directoryExists(file),
    getDirectories: (file) => slot.io.getDirectories(file),
    realpath: (file) => slot.io.realpath(file),
    getCancellationToken: () => ({
      isCancellationRequested: () => { slot.io.check(); return false; },
    }),
  };
  slot.instance = ts.createLanguageService(host, registry);
  return slot;
}

function indexed(root: string, file: string, item: ProjectConfig, layout: ProjectLayout) {
  const path = inside(root, file);
  return path && codeFile.test(path) && !ignoredPath(path) && !layout.outputFiles.has(path) &&
    !layout.outputDirs.some((dir) => path.startsWith(dir + "/")) &&
    (sourceLanguage(path) !== "javascript" || item.config.options.allowJs !== false &&
      (item.config.options.allowJs === true || item.config.options.checkJs === true)) ? path : undefined;
}

function selectOwners(root: string, layout: ProjectLayout, scopes: ProjectScope[]) {
  const owners = new Map<string, { file: string; id: string; priority: number }>();
  for (const { id, program } of scopes) {
    const item = layout.configs.find((config) => config.id === id)!;
    const roots = new Set(item.config.fileNames.map(canonical));
    for (const source of program.getSourceFiles()) {
      if (program.isSourceFileDefaultLibrary(source) || program.isSourceFileFromExternalLibrary(source)) continue;
      const path = indexed(root, source.fileName, item, layout);
      if (!path) continue;
      const priority = (roots.has(canonical(source.fileName)) ? 1000 : 0) + item.directory.length;
      const previous = owners.get(canonical(path));
      if (!previous || previous.priority < priority) owners.set(canonical(path), { file: path, id, priority });
    }
  }
  return [...owners.values()].sort((a, b) => a.file.localeCompare(b.file)).map(({ file, id }): [string, string] => [file, id]);
}

function projectView(
  root: string, layout: ProjectLayout, io: ProjectInputs, owners: ProjectManifest["owners"],
  materialize: () => ProjectScope[], update: Project["update"], probes = io.entries(),
): Project {
  const owned = new Map(owners);
  const paths = new Map(owners.map(([path]) => [canonical(path), path]));
  const sourceNames = [...owned.keys()];
  let scopes: ProjectScope[] | undefined;
  let sources: Project["sources"] | undefined;
  const load = () => scopes ??= materialize();
  const scopeFor = (file: string) => load().find(({ id }) => id === owned.get(file)) ?? load()[0];
  const signal = digest(JSON.stringify([layout.key, probes]));
  return {
    root, layout, sourceNames, scopeFor, update, signal,
    manifest: { layoutKey: layout.key, probes, owners },
    get scopes() { return load(); },
    get program() { return load()[0].program; },
    get service() { return load()[0].service; },
    get sources() {
      return sources ??= new Map(sourceNames.flatMap((file): [string, ts.SourceFile][] => {
        const source = scopeFor(file).program.getSourceFile(resolve(root, file));
        return source ? [[file, source]] : [];
      }));
    },
    read(file) { return owned.has(file) ? io.readFile(resolve(root, file)) : undefined; },
    sourcePath(name) {
      const path = inside(root, name);
      return path ? paths.get(canonical(path)) : undefined;
    },
  };
}

export function openProject(directory: string, check = () => {}, scope = defaultAnalysisScope) {
  const root = projectRealpath(directory);
  if (!projectStat(root)?.isDirectory()) throw new Error("The project path must be a directory.");
  // TypeScript keeps separate document buckets for incompatible compiler settings.
  const registry = ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames, root);
  const runtimes = new Map<string, Runtime>();
  let current: Project | undefined;

  function close() {
    for (const slot of runtimes.values()) slot.instance.dispose();
    runtimes.clear();
  }

  function refresh(force = false, saved?: ProjectManifest, progress: (stage: "discovery" | "compiler") => void = () => {}) {
    const io = new ProjectInputs(root, check, scope);
    progress("discovery");
    const layout = measured("discoveryAndSettings", () => discoverProject(root, io, scope));
    const previous = current && current.layout.key === layout.key ? current : undefined;
    const changes = previous && measured("manifestValidation", () => io.changes(previous.manifest.probes));
    if (!force && previous && changes?.length === 0) {
      previous.layout.inventoryKey = layout.inventoryKey;
      return previous;
    }

    function compile(reset: boolean) {
      progress("compiler");
      if (reset) close();
      return measured("compilerInitialization", () => layout.configs.map((item): ProjectScope => {
        check();
        const slot = runtimes.get(item.id) ?? runtime(item, layout, root, io, registry);
        runtimes.set(item.id, slot);
        slot.io = io;
        slot.generation += 1;
        const program = slot.instance.getProgram();
        if (!program) throw new Error("TypeScript could not create " + item.id + ".");
        for (const source of program.getSourceFiles()) io.version(source.fileName);
        return { id: item.id, service: slot.instance, program };
      }));
    }

    if (!force && !current && saved?.layoutKey === layout.key && measured("manifestValidation", () => io.same(saved.probes)) &&
      saved.owners.every(([file, scope]) => layout.configs.some(({ id }) => id === scope) &&
        !ignoredPath(file) && !!inside(root, resolve(root, file)) && io.fileExists(resolve(root, file)))) {
      current = projectView(root, layout, io, saved.owners, () => compile(false), "cache", saved.probes);
    } else {
      const contentOnly = !force && !!previous && !!changes?.length && changes.every(([kind, path]) =>
        kind === "read" && !!previous.sourcePath(path) && !!io.version(path));
      const scopes = compile(!contentOnly);
      current = projectView(root, layout, io, selectOwners(root, layout, scopes), () => scopes, contentOnly ? "source-edit" : "full");
    }
    return current;
  }
  return { root, refresh, close };
}
