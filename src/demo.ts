import { readFileSync } from "node:fs";
import type { Actor, Collaboration } from "./collaboration.ts";
import { resolveProjectFile } from "./project-paths.ts";

const actor: Actor = { channel: "dashboard", label: "Demo fixture" };

export function seedDemo(root: string, records: Collaboration) {
  const marker = resolveProjectFile(root, ".codemind-demo");
  if (!marker || readFileSync(marker, "utf8").trim() !== "codemind-demo-v1") throw new Error("A CodeMind demo copy is required.");
  if (records.tasks({ limit: 1 }).total) return;
  records.recordMemory({ kind: "rule", title: "Keep UI dependencies behind the service", body: "The inventory UI should read through the service layer." }, actor);
  const task = records.start({
    title: "Route the inventory summary through the service",
    request: "Continue the prepared demo task. Keep the displayed inventory total and API output unchanged.",
    goal: "Resolve the UI-to-data dependency and verify the inventory tests.",
    owner: "codex", files: ["src/ui/summary.ts", "src/service/value.ts"],
    remaining: ["Route the UI through inventoryValueForDisplay", "Run the inventory tests and inspect resolved architecture violations"],
  }, actor);
  const saved = records.progress({ id: task.id, revision: task.revision, status: "in_progress",
    completed: ["Identified the direct UI dependency and the existing service function"], note: "Seeded example record. No model called CodeMind." }, actor);
  records.createHandoff({ taskId: saved.id, revision: saved.revision, to: "claude-code",
    next: "Use the existing service function, preserve the public result, and verify the change. This packet was created by the demo fixture." }, actor);
}
