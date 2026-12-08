import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile, cp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { Contracts } from "../src/contracts.ts";
import { Collaboration } from "../src/collaboration.ts";
import { contractSuggestions } from "../src/contract-suggestions.ts";
import { Workspace } from "../src/workspace.ts";

const require = createRequire(import.meta.url);
const { Registry } = require("../desktop/projects.cjs");
const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const installedDemo = new URL("../desktop/demo/", import.meta.url);
const tests = ["test/inventory.test.mjs"];
const selected = "src/ui/summary.ts";
const price = "src/service/value.ts";
const options = { template: "ui", request: "", query: "", files: [] };

async function fixture(t, settings) {
  const temp = await realpath(tmpdir());
  const root = await mkdtemp(join(temp, "CodeMind smart QA "));
  await cp(installedDemo, root, { recursive: true });
  const workspace = new Workspace(root, undefined, { cache: false, scope: settings });
  const collaboration = new Collaboration(workspace);
  t.after(async () => {
    collaboration.close();
    workspace.close();
    assert.ok(root.startsWith(temp + sep + "CodeMind smart QA "));
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  return { root, workspace, contracts: new Contracts(workspace, () => collaboration.store, tests) };
}

test("locale defaults follow Windows preferences without changing an existing locale, theme, or mode", async (t) => {
  const { root } = await fixture(t);
  const registry = new Registry(root, "ko-KR");
  await registry.load();
  assert.deepEqual(registry.data.preferences, { language: "ko", theme: "dark", mode: "simple" });
  assert.deepEqual(new Registry(root, "fr-FR").data.preferences, { language: "en", theme: "dark", mode: "simple" });
  const companion = structuredClone(registry.data.companion);
  await writeFile(registry.path, JSON.stringify({ version: 1, projects: [], preferences: { language: "en", theme: "light" }, companion }));
  await registry.load();
  assert.deepEqual(registry.data.preferences, { language: "en", theme: "light", mode: "expert" });
  registry.data.preferences = registry.preferences({ mode: "simple" });
  await registry.save();
  const reopened = new Registry(root, "ko-KR");
  await reopened.load();
  assert.deepEqual(reopened.data.preferences, { language: "en", theme: "light", mode: "simple" });
  assert.deepEqual(reopened.data.companion, companion);
});

test("localization dictionaries cover literal shell and dashboard lookups and preserve intentional identifiers", async () => {
  const allow = JSON.parse(await read("test/localization-allowlist.json"));
  const dictionary = new Set([...((await read("web/i18n.js")).matchAll(/\["([^"\n]+)", "/g))].map((match) => match[1]));
  const dashboard = new URL("../web/", import.meta.url);
  let webLookups = 0;
  for (const file of (await readdir(dashboard)).filter((name) => name.endsWith(".js") && name !== "i18n.js")) {
    const source = await read("web/" + file);
    for (const [, key] of source.matchAll(/\bt\("([^"\n]+)"\)/g)) {
      assert.ok(dictionary.has(key), file + " is missing " + key);
      webLookups++;
    }
  }
  for (const [, key] of (await read("web/index.html")).matchAll(/data-i18n="([^"]+)"/g)) {
    assert.ok(dictionary.has(key), key);
    webLookups++;
  }
  assert.ok(webLookups > 250);
  const shell = (await read("desktop/strings.js")) + (await read("desktop/companion/labels.js"));
  const renderer = await read("desktop/renderer.js");
  let shellLookups = 0;
  for (const [, key] of renderer.matchAll(/\b(?:t|button|label)\("([^"\n]+)"(?:\)|,)/g)) {
    assert.ok(shell.includes(JSON.stringify(key)) || allow.desktopLookupExempt.includes(key), key);
    shellLookups++;
  }
  assert.ok(shellLookups > 35 && allow.visibleEnglish.includes("Codex"));
});

test("candidate results require existing in-scope files and keep path hints, code relationships, and test policy distinct", async (t) => {
  const { root, workspace } = await fixture(t, { config: null, exclude: ["excluded"] });
  await mkdir(join(root, "qa style"));
  await writeFile(join(root, "qa style", "theme.css"), ".row { display: block }\n");
  await writeFile(join(root, ".env"), "placeholder");
  await mkdir(join(root, "excluded"));
  await writeFile(join(root, "excluded", "view.ts"), "export const hidden = 1;\n");
  await symlink(join(root, "src"), join(root, "junction"), process.platform === "win32" ? "junction" : "dir");
  const request = 'Review src/ui/summary.ts and "qa style/theme.css", src/ui/missing.ts, ../escape.ts, .env, junction/ui/summary.ts, excluded/view.ts';
  const candidates = await contractSuggestions(workspace, { ...options, request, files: [selected] }, tests, [{ kind: "file", value: price }]);
  assert.ok(candidates.allowed.some(({ path, reasons }) => path === selected && reasons.includes("mentioned")));
  assert.ok(candidates.allowed.some(({ path, indexed }) => path === "qa style/theme.css" && !indexed));
  assert.ok(candidates.allowed.every(({ path }) => !/missing|escape|\.env|junction|excluded/.test(path)));
  assert.ok(candidates.symbols.some(({ file, id }) => file === selected && id.startsWith("symbol:")));
  assert.ok(candidates.protected.some(({ path, reasons }) => path === price && reasons.includes("previous-protection")));
  assert.ok(candidates.tests.some(({ path, runnable }) => path === tests[0] && runnable));
  const outside = await contractSuggestions(workspace, { ...options, template: "bug", query: "../outside.ts" }, tests, []);
  assert.deepEqual(outside.allowed, []);
});

test("a security draft has no writable targets and still requires explicit approval and current verification", async (t) => {
  const { root, contracts } = await fixture(t);
  const request = "  Review authentication design as text.\nRecord observed evidence.  ";
  const spec = { title: "Read-only review", request, goal: "Review only", assignee: "human", scope: { mode: "read-only", targets: [] },
    protected: [{ kind: "file", value: price }], requirements: [{ title: "No new errors", check: { kind: "diagnostics", rule: "no-new" } }] };
  assert.throws(() => contracts.preview({ ...spec, scope: { ...spec.scope, targets: [{ kind: "file", value: selected }] } }), /Only restricted scope/);
  assert.throws(() => contracts.preview({ ...spec, scope: { mode: "restricted", targets: [{ kind: "file", value: "../bad.ts" }] } }), /project-relative|project/i);
  const version = contracts.save(spec);
  const get = () => contracts.detail({ id: version.id, section: "summary", offset: 0, limit: 1 }).contract;
  assert.equal(get().status, "draft");
  assert.equal(get().approvedAt, null);
  assert.equal(get().spec.request, request);
  const updated = contracts.save({ ...spec, title: "Read-only review updated" }, version);
  assert.equal(updated.revision, 2);
  assert.equal(get().approvedAt, null);
  const approved = contracts.approve(updated, contracts.preview(spec).fingerprint);
  const active = contracts.decision({ ...approved, action: "activate" });
  assert.equal(get().status, "active");
  assert.equal(contracts.checkScope(active.id, active.revision, [selected]).paths[0].status, "outside");
  await writeFile(join(root, selected), "export const changed = 2;\n");
  const result = await contracts.validate(active, false, new AbortController().signal);
  assert.equal(result.outcome, "violated");
});
