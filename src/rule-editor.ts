import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { architectureSchema, rulesFile } from "./architecture.ts";
import { containsSecret } from "./redaction.ts";
import { contentHash } from "./relations.ts";
import { localStatePath } from "./state.ts";

const limit = 65_536;

export function readRuleDraft(root: string) {
  const path = join(root, rulesFile);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.isSymbolicLink() || info.size > limit)) {
    throw new Error("Rules must be a regular project file of at most 64 KiB.");
  }
  const before = info ? readFileSync(path, "utf8") : null;
  if (before && containsSecret(before)) throw new Error("The rules file may contain sensitive data. Edit it in your local editor.");
  return { path: rulesFile, text: before ?? "{\n  \"version\": 1,\n  \"rules\": []\n}\n", before };
}

export function previewRules(root: string, text: string) {
  if (Buffer.byteLength(text) > limit || containsSecret(text)) throw new Error("Keep rules under 64 KiB and omit credential values.");
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("The proposed rules are not valid JSON."); }
  const result = architectureSchema.safeParse(parsed);
  if (!result.success) throw new Error(result.error.issues.slice(0, 4).map((issue) => issue.path.join(".") + " · " + issue.message).join(" / "));
  const { before } = readRuleDraft(root);
  const after = JSON.stringify(result.data, null, 2) + "\n";
  return { before, after, expectation: contentHash(JSON.stringify([before, after])), count: result.data.rules.length };
}

export function saveRules(root: string, text: string, expectation: string) {
  const plan = previewRules(root, text);
  if (plan.expectation !== expectation) throw new Error("Architecture rules changed after the preview. Review the new diff before saving.");
  const path = join(root, rulesFile);
  const temporary = path + "." + randomUUID() + ".tmp";
  const backup = plan.before === null ? null : "rules-" + randomUUID() + ".bak";
  try {
    writeFileSync(temporary, plan.after, { flag: "wx" });
    if (readRuleDraft(root).before !== plan.before) throw new Error("The existing rules changed during the save.");
    if (backup) writeFileSync(localStatePath(root, backup, true)!, plan.before!, { flag: "wx" });
    if (plan.before === null) writeFileSync(path, plan.after, { flag: "wx" });
    else renameSync(temporary, path);
    return { path: rulesFile, backup, count: plan.count };
  } finally { rmSync(temporary, { force: true }); }
}
