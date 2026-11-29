import ts from "typescript";
import { openProject, type Project } from "./compiler.ts";
import { containsSecret } from "./redaction.ts";

export { openProject, type Project, type ProjectManifest } from "./compiler.ts";
export { canonical, ignoredPath, inside, resolveProjectFile } from "./project-paths.ts";
export type SourceLocation = { file: string; line: number; column: number };
const diagnosticMessage = (diagnostic: ts.Diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");

export function withProject<T>(directory: string, inspect: (project: Project) => T): T {
  const session = openProject(directory);
  try { return inspect(session.refresh()); } finally { session.close(); }
}

export function locate(source: ts.SourceFile, file: string, position: number): SourceLocation {
  const { line, character } = source.getLineAndCharacterOfPosition(position);
  return { file, line: line + 1, column: character + 1 };
}

export function checkProject({ scopes, sourceNames, sourcePath }: Project, limit = 25) {
  const distinct = new Map<string, ts.Diagnostic>();
  for (const { program } of scopes) {
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      const key = JSON.stringify([diagnostic.file?.fileName, diagnostic.start, diagnostic.length, diagnostic.code, diagnosticMessage(diagnostic)]);
      if (!distinct.has(key)) distinct.set(key, diagnostic);
    }
  }
  const diagnostics = [...distinct.values()];
  const errorCount = diagnostics.filter(({ category }) => category === ts.DiagnosticCategory.Error).length;
  return {
    check: "TypeScript pre-emit diagnostics",
    compilerVersion: ts.version,
    sourceFiles: sourceNames.length,
    passed: errorCount === 0,
    errorCount,
    diagnosticCount: diagnostics.length,
    diagnostics: diagnostics.slice(0, limit).map((diagnostic) => {
      const file = diagnostic.file && sourcePath(diagnostic.file.fileName);
      return {
        code: diagnostic.code,
        category: ts.DiagnosticCategory[diagnostic.category].toLowerCase(),
        message: containsSecret(diagnosticMessage(diagnostic)) ? "Diagnostic text contained a credential-like value." : diagnosticMessage(diagnostic),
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
