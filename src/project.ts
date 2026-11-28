import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export type SourceLocation = { file: string; line: number; column: number };
export type Project = {
  root: string;
  service: ts.LanguageService;
  program: ts.Program;
  sources: Map<string, ts.SourceFile>;
  sourcePath: (fileName: string) => string | undefined;
};

const ignoredFolders = new Set(["node_modules", ".git", ".codemind", ".local", ".codemind-bench", "dist", "coverage"]);
export const canonical = (path: string) => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase();

export function ignoredPath(path: string) {
  return path.split(/[\\/]/).some((part) => ignoredFolders.has(part.toLowerCase()) ||
    /^\.env(?:\.|$)|^(?:secrets?|credentials?)(?:\.|$)|\.(?:pem|pfx|key)$/i.test(part));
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
    const real = realpathSync(candidate);
    const realPath = inside(root, real);
    return realPath && !ignoredPath(realPath) && statSync(real).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

function diagnosticMessage(diagnostic: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

function readConfig(root: string) {
  const configPath = join(root, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(diagnosticMessage(config.error));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root, undefined, configPath);
  if (parsed.errors.length) throw new Error(parsed.errors.map(diagnosticMessage).join("\n"));
  if (parsed.projectReferences?.length) {
    throw new Error("Select a TypeScript project whose tsconfig.json has no project references.");
  }
  return parsed;
}

export function openProject(directory: string) {
  const root = realpathSync(directory);
  if (!statSync(root).isDirectory()) throw new Error("The project path must be a directory.");
  const cache = new Map<string, { text: string; version: string; snapshot: ts.IScriptSnapshot }>();
  let configKey = "";
  let fileNames: string[] = [];
  let options: ts.CompilerOptions = {};
  let generation = 0;
  let service: ts.LanguageService | undefined;
  let project: Project | undefined;

  function remember(file: string, value?: string) {
    if (value === undefined) {
      cache.delete(canonical(file));
      return undefined;
    }
    const previous = cache.get(canonical(file));
    if (previous?.text === value) return previous;
    const entry = { text: value, version: String(generation), snapshot: ts.ScriptSnapshot.fromString(value) };
    cache.set(canonical(file), entry);
    return entry;
  }

  function refresh(forceResolution = false): Project {
    const parsed = readConfig(root);
    const key = JSON.stringify([parsed.fileNames, parsed.options]);
    let reset = forceResolution || key !== configKey;
    generation += 1;
    let changed = reset;
    for (const source of project?.program.getSourceFiles() ?? []) {
      if (project?.program.isSourceFileDefaultLibrary(source)) continue;
      const text = ts.sys.readFile(source.fileName);
      const previous = cache.get(canonical(source.fileName));
      if (previous?.text === text) continue;
      changed = true;
      reset ||= text === undefined;
      remember(source.fileName, text);
    }
    if (project && !changed) return project;

    configKey = key;
    fileNames = parsed.fileNames;
    options = parsed.options;
    if (reset) {
      service?.dispose();
      project = undefined;
      service = ts.createLanguageService({
        ...ts.sys,
        useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
        getCompilationSettings: () => options,
        getScriptFileNames: () => fileNames,
        getScriptVersion: (file) => cache.get(canonical(file))?.version ?? "",
        getScriptSnapshot: (file) => (cache.get(canonical(file)) ?? remember(file, ts.sys.readFile(file)))?.snapshot,
        getProjectVersion: () => String(generation),
        getCurrentDirectory: () => root,
        getDefaultLibFileName: ts.getDefaultLibFilePath,
      });
    }
    const program = service?.getProgram();
    if (!program || !service) throw new Error("TypeScript could not create the project.");
    const sources = new Map<string, ts.SourceFile>();
    for (const source of program.getSourceFiles()) {
      if (program.isSourceFileDefaultLibrary(source) || program.isSourceFileFromExternalLibrary(source)) continue;
      const file = inside(root, source.fileName);
      if (file && /\.(?:tsx?|[cm]ts)$/i.test(file) && resolveProjectFile(root, file)) sources.set(file, source);
    }
    const paths = new Map([...sources.keys()].map((file) => [canonical(file), file]));
    project = {
      root, service, program, sources,
      sourcePath(fileName) {
        const path = inside(root, fileName);
        return path ? paths.get(canonical(path)) : undefined;
      },
    };
    const compilerPaths = new Set(program.getSourceFiles().map(({ fileName }) => canonical(fileName)));
    for (const path of cache.keys()) {
      if (!compilerPaths.has(path)) cache.delete(path);
    }
    return project;
  }

  return { root, refresh, close: () => service?.dispose() };
}

export function withProject<T>(directory: string, inspect: (project: Project) => T): T {
  const session = openProject(directory);
  try { return inspect(session.refresh()); } finally { session.close(); }
}

export function locate(source: ts.SourceFile, file: string, position: number): SourceLocation {
  const { line, character } = source.getLineAndCharacterOfPosition(position);
  return { file, line: line + 1, column: character + 1 };
}

export function checkProject({ program, sources, sourcePath }: Project, limit = 25) {
  const diagnostics = ts.getPreEmitDiagnostics(program);
  const errorCount = diagnostics.filter(({ category }) => category === ts.DiagnosticCategory.Error).length;
  return {
    check: "TypeScript pre-emit diagnostics",
    compilerVersion: ts.version,
    sourceFiles: sources.size,
    passed: errorCount === 0,
    errorCount,
    diagnosticCount: diagnostics.length,
    diagnostics: diagnostics.slice(0, limit).map((diagnostic) => {
      const file = diagnostic.file && sourcePath(diagnostic.file.fileName);
      return {
        code: diagnostic.code,
        category: ts.DiagnosticCategory[diagnostic.category].toLowerCase(),
        message: diagnosticMessage(diagnostic),
        location: file && diagnostic.file && diagnostic.start !== undefined
          ? locate(diagnostic.file, file, diagnostic.start)
          : undefined,
      };
    }),
  };
}

export function validateChanges(directory: string) {
  return withProject(directory, checkProject);
}
