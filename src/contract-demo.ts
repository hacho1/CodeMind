import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { physicalPath } from "./contract-snapshot.ts";
import type { ContractSpecInput } from "./contract-schema.ts";

export const demoSteps = ["prepare", "normal", "outside", "protected", "architecture", "repair", "arena", "arena-repair"] as const;
const ui = "src/ui/summary.ts";
const service = "src/service/value.ts";
const types = "src/types.ts";
const api = "src/api.ts";
const safeUi = 'import { inventoryValueForDisplay } from "../service/value.ts";\n\nexport function summary(): string {\n  return "Inventory value: $" + inventoryValueForDisplay();\n}\n';
const styledUi = safeUi.replace('  return "Inventory value: $" +', '  const displayLabel = "Inventory value: $";\n  return displayLabel +');
const normalized = (text: string) => text.replaceAll("\r\n", "\n");

export function contractDemo(root: string, step: typeof demoSteps[number]) {
  const marker = join(root, physicalPath(root, ".codemind-demo"));
  const info = lstatSync(marker, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > 64 || readFileSync(marker, "utf8").trim() !== "codemind-demo-v1") {
    throw new Error("This action requires a CodeMind-managed Inventory demo copy.");
  }
  const template = (file: string) => normalized(readFileSync(new URL("../desktop/demo/" + file, import.meta.url), "utf8"));
  const originalUi = template(ui), originalService = template(service), originalTypes = template(types);
  const newPrice = originalService.replace("item.count * item.unitPrice", "item.count * item.unitPrice * 2");
  const newTypes = originalTypes.trimEnd() + "\n\n// Deliberate edit beyond the demo's approved UI scope.\n";
  const originalApi = template(api);
  const apiVariant = originalApi.replace("inventoryReport()", 'inventoryReport(_format?: "compact")');
  const variants = [
    { file: ui, expected: [originalUi, safeUi, styledUi], next: ["architecture", "arena"].includes(step) ? originalUi : ["normal", "repair", "arena-repair"].includes(step) ? styledUi : safeUi },
    { file: service, expected: [originalService, newPrice], next: ["protected", "arena"].includes(step) ? newPrice : originalService },
    { file: types, expected: [originalTypes, newTypes], next: step === "outside" ? newTypes : originalTypes },
    ...(["arena", "arena-repair"].includes(step) ? [{ file: api, expected: [originalApi, apiVariant], next: step === "arena" ? apiVariant : originalApi }] : []),
  ].map((entry) => {
    const path = join(root, physicalPath(root, entry.file));
    const raw = readFileSync(path, "utf8");
    const current = normalized(raw);
    if (!entry.expected.includes(current)) throw new Error("An example file contains custom edits. Reset from the desktop demo guide to use a fresh copy.");
    return { ...entry, path, current, raw };
  });
  for (const { file, path, current, raw, next } of variants) {
    if (current === next) continue;
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temp, raw.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next, { flag: "wx" });
      if (physicalPath(root, file) !== file || readFileSync(path, "utf8") !== raw) throw new Error("Demo source changed during the edit.");
      renameSync(temp, path);
    } finally { rmSync(temp, { force: true }); }
  }
  const spec: ContractSpecInput = {
    title: "Refine the inventory display", assignee: "codex", taskId: null,
    request: "Adjust the presentation code for the inventory summary. Keep totals and the public inventory report stable.",
    goal: "Keep pricing and public API behavior intact while updating the display code.",
    scope: { mode: "restricted", targets: [{ kind: "directory", value: "src/ui" }] },
    protected: [{ kind: "file", value: service }, { kind: "file", value: "src/data/inventory.ts" },
      { kind: "file", value: "test/inventory.test.mjs" }, { kind: "file", value: "codemind.rules.json" }],
    requirements: [
      { title: "Public inventory report signature", required: true, check: { kind: "api", rule: "public-api", symbols: ["symbol:src/api.ts#inventoryReport"] } },
      { title: "No new TypeScript errors", required: true, check: { kind: "diagnostics", rule: "no-new" } },
      { title: "No new architectural violations", required: true, check: { kind: "architecture", rule: "no-new" } },
      { title: "Existing inventory tests", required: true, check: { kind: "tests", files: ["test/inventory.test.mjs"] } },
      { title: "Presentation quality", required: true, check: { kind: "manual" } },
    ],
  };
  return { step, ...(step === "prepare" ? { spec } : {}), source: "CodeMind demo fixture" };
}
