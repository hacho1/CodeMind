import ts from "typescript";
import { openProject, type Project } from "./compiler.ts";
import { analyzeProjectImpact, type ImpactQuery } from "./impact.ts";
import { checkProject } from "./project.ts";
import { sourceLanguage } from "./project-discovery.ts";
import { buildGraph, type CodeGraph } from "./relations.ts";
import type { AnalysisScope } from "./analysis-scope.ts";

type Analyzer<Session, Model, Graph, Impact, Diagnostics> = {
  discoverAndOpen: (root: string, check?: () => void, scope?: AnalysisScope) => Session;
  supportsFile: (file: string) => boolean;
  graph: (project: Model, previous?: Graph, changed?: Set<string>, check?: () => void) => Graph;
  impact: (project: Model, query: ImpactQuery) => Impact;
  diagnostics: (project: Model, limit?: number) => Diagnostics;
  capabilities: () => {
    engine: string; version: string;
    languages: { id: string; level: string; extensions: string[]; coverage: string }[];
    scope: string[];
  };
};

export const typeScriptAnalyzer: Analyzer<ReturnType<typeof openProject>, Project, CodeGraph,
  ReturnType<typeof analyzeProjectImpact>, ReturnType<typeof checkProject>> = {
  discoverAndOpen: openProject,
  supportsFile: (file) => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file),
  graph: buildGraph,
  impact: analyzeProjectImpact,
  diagnostics: checkProject,
  capabilities: () => ({
    engine: "TypeScript Compiler API and Language Service", version: ts.version,
    languages: [
      { id: "typescript", level: "primary", extensions: [".ts", ".tsx", ".mts", ".cts"],
        coverage: "Configured files, checker bindings, module resolution, diagnostics and static impact." },
      { id: "javascript", level: "experimental", extensions: [".js", ".jsx", ".mjs", ".cjs"],
        coverage: "Configured allowJs/checkJs/jsconfig. Static imports and checker-resolved symbols where available. Diagnostics follow checkJs." },
    ],
    scope: ["TypeScript project references", "npm and pnpm workspace discovery", "config-defined aliases",
      "No runtime dispatch or general dynamic module resolution"],
  }),
};

export function languageCounts(project: Project) {
  const javascript = project.sourceNames.filter((file) => sourceLanguage(file) === "javascript").length;
  return { typescript: project.sourceNames.length - javascript, javascript };
}
