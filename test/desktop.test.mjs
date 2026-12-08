import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { _electron as electron } from "playwright-core";
import { parse as parseToml } from "smol-toml";

async function press(control) {
  const until = Date.now() + 18_000;
  while (Date.now() < until) {
    if (await control.evaluate((element) => {
      if (element.matches(":disabled")) return false;
      element.click();
      return true;
    })) return;
    await delay(50);
  }
  throw new Error("Control remained disabled: " + control);
}

const repo = resolve(fileURLToPath(new URL("../", import.meta.url)));
const require = createRequire(import.meta.url);
const packaged = process.env.CODEMIND_TEST_EXE;

test("desktop opens isolated workspaces, verifies MCP and exercises the bundled demo", { skip: process.platform !== "win32", timeout: 300_000 }, async (t) => {
  const workarea = resolve(process.env.CODEMIND_TEST_ROOT ?? tmpdir());
  const fixture = await mkdtemp(join(workarea, "CodeMind 설치 QA "));
  const userData = join(fixture, "desktop profile");
  const project = join(fixture, "워크스페이스 one");
  const unsupported = join(fixture, "Unsupported");
  const output = process.env.CODEMIND_TEST_SCREENSHOTS;
  const info = {};
  let app, window, backendURL;
  async function save(name) {
    if (!output) return;
    await mkdir(output, { recursive: true });
    await delay(500);
    const encoded = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      return new Promise((done, fail) => {
        const cleanup = () => { clearTimeout(timer); clearInterval(redraw); contents.removeListener("paint", painted); };
        const painted = (_event, _region, frame) => {
          if (frame.isEmpty() || frame.getSize().width < 600) return;
          const png = frame.toPNG();
          if (png.length < 1000) return;
          cleanup(); done(png.toString("base64"));
        };
        const timer = setTimeout(() => { cleanup(); fail(new Error("No complete off-screen frame")); }, 6500);
        const redraw = setInterval(() => contents.invalidate(), 100);
        contents.on("paint", painted);
      });
    });
    assert.ok(encoded.length > 1000, "The Electron window did not produce a screenshot");
    await writeFile(join(output, name + ".png"), Buffer.from(encoded, "base64"));
  }
  await mkdir(project);
  await mkdir(unsupported);
  await mkdir(userData);
  await writeFile(join(userData, "workspaces.json"), JSON.stringify({ version: 1, projects: [], preferences: { language: "en", theme: "dark" } }));
  async function file(path, body) {
    const target = join(project, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
  }
  await file("tsconfig.json", '{"compilerOptions":{"strict":true},"include":["src/**/*.ts","hidden/**/*.ts"]}\n');
  await file("package.json", '{"name":"desktop-fixture","devDependencies":{"typescript":"5.9.3"}}\n');
  await file("src/core.ts", "export function fee(amount: number): number { return amount * 2; }\n");
  await file("src/view.ts", 'import { fee } from "./core.js";\nexport const view = fee(4);\n');
  await file("hidden/excluded.ts", "export const excluded = 20;\n");
  await writeFile(join(unsupported, "Main.java"), "class Main {}\n");

  const failures = [];
  async function launch() {
    const env = { ...process.env, CODEMIND_DESKTOP_NO_SHOW: "1", CODEMIND_USER_DATA: userData };
    if (packaged) {
      for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
      env.Path = join(process.env.SystemRoot, "System32");
    }
    app = await electron.launch({
      executablePath: packaged ? resolve(packaged) : require("electron"),
      args: packaged ? [] : [repo],
      cwd: repo,
      timeout: 25_000,
      env,
    });
    window = await app.firstWindow({ timeout: 25_000 });
    window.setDefaultTimeout(18_000);
    window.on("pageerror", (error) => failures.push(error.message));
    window.on("dialog", (dialog) => { void dialog.accept(); });
    const options = await app.evaluate(({ BrowserWindow }) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return { sandbox: prefs.sandbox, isolated: prefs.contextIsolation, integration: prefs.nodeIntegration, security: prefs.webSecurity,
        sqlite: typeof process.getBuiltinModule("node:sqlite").DatabaseSync, node: process.versions.node };
    });
    const { node, ...permissions } = options;
    assert.match(node, /^24\./);
    assert.deepEqual(permissions, { sandbox: true, isolated: true, integration: false, security: true, sqlite: "function" });
    await window.getByRole("heading", { level: 1, name: "Your code, connected." }).waitFor();
  }
  const click = (name) => press(window.getByRole("button", { name, exact: true }));
  const view = () => window.frameLocator("iframe");
  const navigate = (name) => press(view().locator("nav").getByRole("button", { name, exact: true }));
  const frameHeading = (name) => view().getByRole("heading", { name }).first();
  const show = async (root) => {
    // Test the real shell from the native selection result onward without moving the user's pointer.
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, root);
    await click("Open Project");
    await window.getByRole("heading", { name: "Project setup" }).waitFor();
  };
  const ready = async () => {
    await window.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 50_000 });
    backendURL = new URL(await window.locator("iframe").getAttribute("src")).origin;
    const status = await fetch(backendURL + "/api/status");
    assert.equal(status.status, 403, "Desktop backend must reject local callers outside Electron");
  };
  async function query(name, args = {}) {
    return view().locator("html").evaluate(async (_, { name, args }) => {
      const response = await fetch("/api", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, ...args }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    }, { name, args });
  }
  try {
    await launch();
    await save("welcome");
    await show(unsupported);
    assert.equal(await window.getByRole("button", { name: "Analyze project" }).isDisabled(), true);
    await click("Cancel");
    await show(project);
    await window.getByText("Dependencies are not installed.", { exact: false }).waitFor();
    await window.getByLabel("Select an analysis scope").selectOption("tsconfig.json");
    await window.getByLabel("Exclude directories").fill("hidden");
    await click("Analyze project");
    await ready();
    await frameHeading("Guided Workflow").waitFor();
    await assert.rejects(query("guided_demo_status"), /managed Inventory demo/);
    await press(view().locator("main").getByRole("button", { name: "New change contract", exact: true }));
    await frameHeading("New change contract").waitFor();
    await press(view().getByRole("button", { name: "Close draft editor", exact: true }));
    await navigate("Code Map");
    await frameHeading("Code Map").waitFor();
    const scope = await query("workspace");
    assert.equal(scope.overview.fileCount, 2);
    assert.deepEqual(scope.scope, { config: "tsconfig.json", exclude: ["hidden"] });
    assert.equal(scope.compiler.analyzer, "6.0.3");
    assert.equal(scope.compiler.projectDiagnostics, "unverified");
    assert.equal((await query("baseline")).errors, 0, "A clean project must load the bundled TypeScript standard library");
    assert.equal((await query("collab_handoffs", { input: { limit: 1 } })).items.length, 0);
    await press(view().getByRole("button", { name: "Symbols", exact: true }));
    await view().locator('button[aria-pressed="true"]').filter({ hasText: /^Symbols$/ }).waitFor();
    const search = view().getByRole("searchbox", { name: "Search files or symbols" });
    await search.fill("fee");
    await press(view().getByRole("button", { name: "Find", exact: true }));
    await press(view().getByRole("button", { name: "fee, src/core.ts", exact: true }));
    await press(view().getByRole("button", { name: "Zoom in", exact: true }));
    await press(view().getByRole("button", { name: "Fit", exact: true }));
    await press(view().getByRole("button", { name: "Analyze impact", exact: true }));
    await press(view().getByRole("button", { name: "Run impact analysis", exact: true }));
    await frameHeading(/Direct symbol references/).waitFor();
    await navigate("Agent Hub");
    await frameHeading("Connect your agents").waitFor();
    const localProbe = view().getByRole("button", { name: "Verify local MCP", exact: true });
    assert.ok(await localProbe.isDisabled());
    await view().getByText("Choose an MCP profile, then preview and apply project registration.", { exact: true }).waitFor();
    await press(view().getByText("Configuration and registration", { exact: true }));
    assert.equal(await view().getByRole("combobox", { name: "MCP tool profile" }).inputValue(), "essential");
    await press(view().getByRole("button", { name: "Preview registration", exact: true }));
    await view().getByText("Awaiting configuration approval", { exact: true }).waitFor();
    assert.ok(await localProbe.isDisabled());
    await press(view().getByRole("button", { name: "Apply reviewed change", exact: true }));
    await view().getByText("Configured for project", { exact: true }).waitFor();
    const configPath = join(project, ".codex", "config.toml");
    const config = (await readFile(configPath, "utf8"));
    const { command, args } = parseToml(config).mcp_servers.codemind;
    assert.equal(basename(command).toLowerCase(), "node.exe");
    assert.equal(await realpath(args[1]), await realpath(project));
    assert.ok(args.includes("--profile=essential") && !args.includes("--allow-writes"));
    assert.deepEqual(JSON.parse(args.find((argument) => argument.startsWith("--scope=")).slice(8)), scope.scope);
    await view().getByText("Project registration is ready. Verify the local MCP connection here.", { exact: true }).waitFor();
    await press(localProbe);
    await view().getByText("Local MCP verified", { exact: true }).waitFor({ timeout: 55_000 });
    await view().getByText(/^16 tools · /).waitFor();
    assert.equal(await view().getByText("Agent tool call observed", { exact: true }).count(), 0);
    await press(window.getByRole("button", { name: "Home", exact: true }));
    const row = window.locator(".project-row").filter({ hasText: "워크스페이스 one" });
    await press(row.getByRole("button", { name: "Favorite", exact: true }));
    await press(row.getByRole("button", { name: "Rename", exact: true }));
    await window.getByLabel("Project name").fill("QA project");
    await press(window.getByRole("button", { name: "Save", exact: true }));
    await row.getByText("QA project", { exact: true }).waitFor();
    const firstURL = backendURL;
    await click("Try Demo");
    await ready();
    await frameHeading("Guided Workflow").waitFor();
    await assert.rejects(fetch(firstURL + "/api/status"));
    assert.equal(await readFile(configPath, "utf8"), config, "Workspace switches must preserve registered MCP targets");
    const demo = await query("workspace");
    assert.notEqual(demo.root, scope.root);
    assert.ok(demo.overview.fileCount >= 5);
    assert.equal(await view().locator("html").evaluate(() => typeof window.codeMind), "undefined");
    await save("workspace");
    await navigate("Architecture Guardian");
    await view().getByRole("button", { name: "Current violations 1", exact: true }).waitFor();
    await save("guardian");
    await press(view().getByRole("button", { name: "Edit rules", exact: true }));
    const editor = view().getByRole("textbox", { name: "Architecture rules JSON" });
    const original = await editor.inputValue();
    await editor.fill("{invalid");
    await press(view().getByRole("button", { name: "Preview rule changes", exact: true }));
    await view().getByText("The proposed rules are not valid JSON.", { exact: true }).waitFor();
    await editor.fill(original);
    await view().getByRole("combobox", { name: "Rule template" }).selectOption("Protected Files");
    await press(view().getByRole("button", { name: "Add template", exact: true }));
    await press(view().getByRole("button", { name: "Preview rule changes", exact: true }));
    await press(view().getByRole("button", { name: "Save reviewed rules", exact: true }));
    await view().getByText(/^Rules saved · /).waitFor();
    const rules = JSON.parse(await readFile(join(demo.root, "codemind.rules.json"), "utf8"));
    assert.equal(rules.rules.find(({ id }) => id === "protected-files").enabled, false);
    await navigate("Change Guardian");
    await press(view().getByRole("button", { name: "Capture baseline", exact: true }));
    await view().getByRole("button", { name: "Replace baseline", exact: true }).waitFor();
    await press(window.getByText("Demo guide", { exact: true }));
    await click("Apply demo fix");
    await window.getByText("Demo fix saved. Check Architecture Guardian after indexing.", { exact: true }).waitFor();
    await navigate("Architecture Guardian");
    await view().getByRole("button", { name: "Resolved violations 1", exact: true }).waitFor({ timeout: 28_000 });
    await navigate("Change Guardian");
    await press(view().getByRole("button", { name: "Approve and run listed tests", exact: true }));
    await view().getByText("Tests passed", { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal((await query("report")).tests.exitCode, 0);
    await navigate("Handoff Center");
    await view().getByText("Prepared demo record. No model ran this task.", { exact: true }).waitFor();
    const html = view().locator("html");
    await html.evaluate(() => { navigator.clipboard.writeText = async (value) => { document.body.dataset.copied = value; }; });
    await press(view().getByRole("button", { name: "Copy handoff ID", exact: true }));
    const pasted = await view().locator("body").getAttribute("data-copied");
    assert.match(pasted, /^[0-9a-f-]{36}$/);
    await press(window.getByText("Demo guide", { exact: true }));
    await navigate("Change Contract");
    await frameHeading("Change Contract").waitFor();
    const contractButton = (name) => press(view().getByRole("button", { name, exact: true }));
    await contractButton("Prepare contract demo");
    await frameHeading("New change contract").waitFor();
    await contractButton("Preview contract");
    await contractButton("Save draft");
    await frameHeading("Refine the inventory display").waitFor();
    await contractButton("Preview approval");
    await contractButton("Approve baseline");
    await contractButton("Activate contract");
    await contractButton("Apply allowed UI change");
    await contractButton("Approve and run contract tests");
    await view().getByText("Approved tests passed.", { exact: true }).waitFor({ timeout: 35_000 });
    await view().getByText("Manual review required", { exact: true }).waitFor();
    await contractButton("Apply out-of-scope change");
    await contractButton("Validate contract");
    await view().getByText("1 change(s) outside the authorized scope.", { exact: true }).waitFor();
    await contractButton("Change protected pricing");
    await contractButton("Approve and run contract tests");
    await view().getByText("Protected content changed.", { exact: true }).waitFor();
    await view().getByText("Approved tests returned a non-zero exit code.", { exact: true }).waitFor();
    await view().locator("#contract-validation-results").evaluate((element) => element.scrollIntoView({ block: "start" }));
    await save("contract-violation");
    const protection = view().locator(".contract-finding").filter({ hasText: "Protected content changed." });
    await press(protection.getByRole("button", { name: "Review evidence", exact: true }));
    await view().locator("#contract-evidence").getByText("src/service/value.ts", { exact: true }).first().waitFor();
    await contractButton("Introduce architecture violation");
    await contractButton("Validate contract");
    await view().getByText("1 new architecture violation(s).", { exact: true }).waitFor();
    await contractButton("Repair demo changes");
    await contractButton("Approve and run contract tests");
    await view().getByText("No new violation under the approved architecture policy.", { exact: true }).waitFor();
    await contractButton("Preview export");
    await frameHeading("Review export data").waitFor();
    const readExport = async (name, extension) => {
      const exportPath = join(fixture, "contract-export." + extension);
      await app.evaluate(({ BrowserWindow }, target) => {
        BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => item.setSavePath(target));
      }, exportPath);
      await contractButton(name);
      for (let retry = 0; retry < 30; retry++) {
        try { return await readFile(exportPath, "utf8"); }
        catch { await delay(100); }
      }
      throw new Error("The contract report export was not written.");
    };
    const exported = JSON.parse(await readExport("Download JSON", "json"));
    const exportedMarkdown = await readExport("Download Markdown", "md");
    assert.equal(exported.status, "review-required");
    assert.ok(exported.evidence.length > 0);
    assert.match(exportedMarkdown, /^# Change Contract\n[\s\S]*## Evidence/);
    assert.doesNotMatch(JSON.stringify(exported), /export function summary|codemind-demo-v1/);
    const reviewDisclosure = view().getByText("Record user review", { exact: true });
    await press(reviewDisclosure);
    await view().getByLabel("Review note").fill("The display uses the approved label and layout.");
    await contractButton("Mark passed");
    await contractButton("Accept verified result");
    await view().getByText("The user accepted the verified report.", { exact: true }).waitFor();
    await contractButton("Show history");
    await frameHeading("Revision and decision history").waitFor();

    await navigate("Arena");
    await frameHeading("Arena").waitFor();
    await press(view().getByRole("checkbox", { name: "Approve node --test test/inventory.test.mjs for demo verification" }));
    await contractButton("Prepare Inventory review demo");
    await frameHeading("Independent reports are sealed").waitFor({ timeout: 55_000 });
    const sealedId = await view().getByRole("combobox", { name: "Arena session" }).inputValue();
    assert.equal((await query("arena_snapshot", { input: { id: sealedId } })).findings.length, 0);
    await contractButton("Publish scripted reviewer reports");
    await frameHeading("Review board").waitFor();
    const apiFinding = view().locator(".arena-finding").filter({ hasText: "Public API signature changed" });
    await apiFinding.getByText("Confirmed", { exact: true }).waitFor();
    await apiFinding.getByText("Disputed", { exact: true }).waitFor();
    await view().locator(".arena-finding").filter({ hasText: "Inventory storage file changed" })
      .getByText("Contradicted", { exact: true }).waitFor();
    await view().locator(".arena-finding").filter({ hasText: "Simultaneous updates could duplicate inventory" })
      .getByText("Unverified", { exact: true }).waitFor();
    await frameHeading("Review board").evaluate((item) => {
      item.style.scrollMarginTop = "72px";
      item.scrollIntoView({ block: "start" });
    });
    await save("arena-review");
    await contractButton("Review evidence and decide");
    await contractButton("Request additional test");
    await contractButton("Request revision");
    await contractButton("Show revision instructions");
    await view().getByText(/Revision brief for Arena/).waitFor();
    await contractButton("Preview final report");
    const arenaExport = await query("arena_export", { input: { id: sealedId } });
    assert.match(arenaExport.markdown, /Public API signature changed/);
    assert.equal(arenaExport.report.session.recordedStatus, "revision-requested");
    assert.ok(arenaExport.report.submissions.every(({ author }) => author.origin === "demo-fixture"));
    await contractButton("Repair demo and open follow-up");
    await frameHeading("Independent reports are sealed").waitFor({ timeout: 55_000 });
    const followId = await view().getByRole("combobox", { name: "Arena session" }).inputValue();
    assert.notEqual(followId, sealedId);
    assert.equal((await query("arena_snapshot", { input: { id: sealedId } })).session.status, "stale");
    await contractButton("Publish scripted reviewer reports");
    await frameHeading("Review board").waitFor();
    assert.equal((await query("arena_snapshot", { input: { id: followId } })).verification.outcome, "review-required");
    await navigate("Unified Verification");
    await frameHeading("Unified Verification").waitFor();
    await contractButton("Prepare missed-test demo");
    const missingTest = view().locator(".verification-gap").filter({ hasText: "Required test not run" });
    await missingTest.getByText("Blocking", { exact: true }).waitFor({ timeout: 30_000 });
    await missingTest.evaluate((element) => element.scrollIntoView({ block: "nearest" }));
    await save("verification-gap");
    await press(missingTest.getByRole("button", { name: "Inspect evidence", exact: true }));
    await frameHeading("Evidence and next action").waitFor();
    await contractButton("Record judgment");
    await view().getByLabel("Decision reason").fill("Accept this demo exception before running the test.");
    await contractButton("Accept exception");
    await missingTest.getByText("Accepted exception", { exact: true }).waitFor();
    await contractButton("Revalidate contract");
    await missingTest.getByText("Verification required", { exact: true }).waitFor();
    await press(missingTest.getByRole("button", { name: "Review approved tests" }));
    await contractButton("Run approved contract tests");
    await missingTest.waitFor({ state: "hidden", timeout: 30_000 });
    await press(view().getByText("Resolved gaps and user judgments", { exact: true }));
    await view().locator("summary").filter({ hasText: "Resolved gaps and user judgments" }).locator("..").getByText("Resolved", { exact: true }).first().waitFor();
    await contractButton("Preview unified report");
    await view().getByText(/^# Unified verification/).waitFor();
    const selectedContract = (await query("contract_list")).items.find(({ title }) => title === "Verify the inventory display change");
    const unified = await query("verification_export", { input: { id: selectedContract.id, revision: selectedContract.revision } });
    assert.equal(unified.report.arena, null);
    assert.ok(unified.report.gaps.some(({ status, kind }) => status === "resolved" && kind === "test-not-run"));
    assert.ok(unified.report.evidence.some(({ kind, cases }) => kind === "test-execution" && cases?.some(({ counts }) => counts.passed > 0)));
    await app.close();
    app = undefined;
    await assert.rejects(fetch(backendURL + "/api/status"), "Project server must exit with its desktop owner");
    await launch();
    const recent = window.locator(".project-row").filter({ hasText: "QA project" });
    assert.equal(await recent.getByRole("button", { name: "Unfavorite", exact: true }).count(), 1);
    await press(recent.getByRole("button", { name: "Open", exact: true }));
    await ready();
    const reopenedURL = new URL(await window.locator("iframe").getAttribute("src")).origin;
    assert.equal((await query("workspace")).status.metrics.cache, "hit");
    await press(window.locator(".workspace-bar").getByRole("button", { name: "Close project", exact: true }));
    await window.getByRole("heading", { level: 1, name: "Your code, connected." }).waitFor();
    // The home screen appears while the old worker is still stopping. Read state through the serialized shell IPC.
    await window.evaluate(() => window.codeMind.request("state"));
    await assert.rejects(fetch(reopenedURL + "/api/status"));
    const moved = join(fixture, "moved project");
    const ownedRoot = await realpath(fixture);
    assert.ok((await realpath(project)).startsWith(ownedRoot + sep) && resolve(moved).startsWith(resolve(fixture) + sep));
    await rename(project, moved);
    await press(recent.getByRole("button", { name: "Open", exact: true }));
    await window.getByText("The project folder is unavailable. Use Locate to choose its new location.", { exact: true }).waitFor();
    await click("Settings");
    await window.getByLabel("Language").selectOption("ko");
    await window.getByLabel("테마").selectOption("light");
    await press(window.getByRole("button", { name: "시작 화면으로 돌아가기", exact: true }));
    await window.getByRole("heading", { name: "최근 프로젝트", exact: true }).waitFor();
    await press(window.locator(".project-row").filter({ hasText: "인벤토리 데모" }).getByRole("button", { name: "열기", exact: true }));
    await window.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 40_000 });
    await frameHeading("안내형 작업 흐름").waitFor();
    await navigate("코드 맵");
    await frameHeading("코드 맵").waitFor();
    assert.equal(await view().locator("html").getAttribute("lang"), "ko");
    assert.equal(await view().locator("html").getAttribute("data-theme"), "light");
    assert.equal(await view().getByRole("button", { name: "코드 맵", exact: true }).count(), 1);
    assert.equal((await query("architecture", { limit: 4, offset: 0 })).report.violations.total, 0);
    await save("korean-light");
    await navigate("변경 계약");
    await frameHeading("변경 계약").waitFor();
    await navigate("AI 교차 검토");
    await view().getByRole("button", { name: "새 Arena 검토", exact: true }).waitFor();
    await navigate("통합 검증");
    await frameHeading("요구사항별 검증 매트릭스").waitFor();
    await save("verification-korean-light");
    const copiedDemoURL = await window.locator("iframe").getAttribute("src");
    await press(window.getByText("데모 가이드", { exact: true }));
    await press(window.getByRole("button", { name: "데모 초기화", exact: true }));
    await window.waitForFunction((previous) => document.querySelector("iframe")?.src && document.querySelector("iframe").src !== previous, copiedDemoURL);
    await window.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 40_000 });
    await frameHeading("안내형 작업 흐름").waitFor();
    await navigate("코드 맵");
    await frameHeading("코드 맵").waitFor();
    assert.equal((await query("architecture", { limit: 4, offset: 0 })).report.violations.total, 1);
    info.scopeFiles = scope.overview.fileCount;
    info.demoFiles = demo.overview.fileCount;
    info.projectData = userData;
    info.mcpFixture = join(fixture, "moved project");
    info.installed = Boolean(packaged);
    assert.deepEqual(failures, []);
    t.diagnostic(JSON.stringify(info));
  } catch (error) {
    if (window) t.diagnostic(JSON.stringify({ rendererErrors: failures,
      workspace: await window.locator("#desktop-stage").textContent({ timeout: 1000 }).catch(() => null),
      shell: await window.locator("#message, #screen").allTextContents().then((parts) => parts.join(" · ").slice(0, 500)).catch(() => null),
      dashboard: await view().locator("main").innerText({ timeout: 1500 }).then((body) => body.slice(0, 700)).catch(() => null) }));
    throw error;
  } finally {
    if (app) await app.close();
    if (process.env.CODEMIND_TEST_KEEP !== "1" && resolve(fixture).startsWith(workarea + sep) && basename(fixture).startsWith("CodeMind 설치 QA ")) {
      await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});
