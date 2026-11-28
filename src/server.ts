import { realpathSync, statSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { analyzeChangeImpact } from "./impact.ts";
import { validateChanges } from "./project.ts";

const [directory, ...extra] = process.argv.slice(2);
if (!directory || extra.length) {
  throw new Error("Usage: node src/server.ts <project-directory>");
}
const project = realpathSync(directory);
if (!statSync(project).isDirectory()) throw new Error("The project path must be a directory.");

function result(output: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

serveStdio(() => {
  const server = new McpServer({ name: "CodeMind", version: "0.1.0" });
  server.registerTool("analyze_change_impact", {
    description: "Find TypeScript references to a declaration and downstream import chains in this project. Call before changing a shared symbol. Supply the declaration file for duplicate names.",
    inputSchema: z.object({
      symbol: z.string().trim().min(1).max(200),
      file: z.string().min(1).max(500).optional().describe("Project-relative declaration file"),
      line: z.number().int().positive().optional().describe("1-based declaration line"),
      depth: z.number().int().min(0).max(5).optional().describe("Maximum indirect import depth, default 3"),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, (query) => result(analyzeChangeImpact(project, query)));

  server.registerTool("validate_changes", {
    description: "Run TypeScript pre-emit diagnostics on current project files. This checks types and compiler diagnostics without running project scripts.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => result(validateChanges(project)));

  return server;
});
