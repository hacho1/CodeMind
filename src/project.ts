import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import ts from "typescript";

export type SourceLocation = { file: string; line: number; column: number };

type Project = {
  service: ts.LanguageService;
  program: ts.Program;
  sources: Map<string, ts.SourceFile>;
  sourcePath: (fileName: string) => string | undefined;
};

function inside(root: string, file: string): string | undefined {
  const path = relative(root, file);
  if (!path || isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) {
    return undefined;
  }
  return path.split(sep).join("/");
}

function projectSource(root: string, file: string): string | undefined {
  const path = inside(root, file);
  if (!path || !/\.(?:tsx?|[cm]ts)$/i.test(path)) return undefined;
  if (path.split("/").some((part) => /^(?:node_modules|\.git)$/i.test(part))) {
    return undefined;
  }
  try {
    return inside(root, realpathSync(file)) ? path : undefined;
  } catch {
    return undefined;
  }
}

function diagnosticMessage(diagnostic: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

export function withProject<T>(directory: string, inspect: (project: Project) => T): T {
  const root = realpathSync(directory);
  const configPath = join(root, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(diagnosticMessage(config.error));

  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root, undefined, configPath);
  if (parsed.errors.length) throw new Error(parsed.errors.map(diagnosticMessage).join("\n"));
  if (parsed.projectReferences?.length) {
    throw new Error("Select a TypeScript project whose tsconfig.json has no project references.");
  }

  const service = ts.createLanguageService({
    ...ts.sys,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getCompilationSettings: () => parsed.options,
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: () => "1",
    getScriptSnapshot(file) {
      const source = ts.sys.readFile(file);
      return source === undefined ? undefined : ts.ScriptSnapshot.fromString(source);
    },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
  });

  try {
    const program = service.getProgram();
    if (!program) throw new Error("TypeScript could not create the project.");
    const sources = new Map<string, ts.SourceFile>();
    for (const source of program.getSourceFiles()) {
      if (program.isSourceFileDefaultLibrary(source) || program.isSourceFileFromExternalLibrary(source)) {
        continue;
      }
      const file = projectSource(root, source.fileName);
      if (file) sources.set(file, source);
    }
    const canonical = ts.sys.useCaseSensitiveFileNames
      ? (file: string) => file
      : (file: string) => file.toLowerCase();
    const sourcePaths = new Map(
      [...sources.keys()].map((file) => [canonical(file), file]),
    );

    return inspect({
      service,
      program,
      sources,
      sourcePath(fileName) {
        const path = inside(root, fileName);
        return path ? sourcePaths.get(canonical(path)) : undefined;
      },
    });
  } finally {
    service.dispose();
  }
}

export function locate(source: ts.SourceFile, file: string, position: number): SourceLocation {
  const { line, character } = source.getLineAndCharacterOfPosition(position);
  return { file, line: line + 1, column: character + 1 };
}

export function validateChanges(directory: string) {
  return withProject(directory, ({ program, sources, sourcePath }) => {
    const diagnostics = ts.getPreEmitDiagnostics(program);
    const errorCount = diagnostics.filter(({ category }) => category === ts.DiagnosticCategory.Error).length;
    return {
      check: "TypeScript pre-emit diagnostics",
      compilerVersion: ts.version,
      sourceFiles: sources.size,
      passed: errorCount === 0,
      errorCount,
      diagnosticCount: diagnostics.length,
      diagnostics: diagnostics.slice(0, 25).map((diagnostic) => {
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
  });
}
