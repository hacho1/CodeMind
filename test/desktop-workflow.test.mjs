import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const packaged = process.env.CODEMIND_TEST_EXE;
const screenshots = process.env.CODEMIND_TEST_SCREENSHOTS;
const testRoot = process.env.CODEMIND_TEST_ROOT ?? tmpdir();

async function press(locator) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await locator.evaluate((control) => {
      if (control.disabled) return false;
      control.click();
      return true;
    })) return;
    await delay(60);
  }
  assert.fail("The UI action remained disabled");
}

async function capture(app, name) {
  if (!screenshots) return;
  await mkdir(screenshots, { recursive: true });
  const encoded = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const contents = window.webContents;
    return new Promise((done, fail) => {
      const cleanup = () => { clearTimeout(timer); clearInterval(redraw); contents.off("paint", frame); };
      const frame = (_event, _dirty, image) => {
        if (image.isEmpty() || image.getSize().width < 760) return;
        const data = image.toPNG();
        if (data.length < 1000) return;
        cleanup();
        done(data.toString("base64"));
      };
      const timer = setTimeout(() => { cleanup(); fail(new Error("No off-screen frame captured")); }, 8000);
      const redraw = setInterval(() => contents.invalidate(), 120);
      contents.on("paint", frame);
    });
  });
  await writeFile(join(screenshots, name + ".png"), Buffer.from(encoded, "base64"));
}

test("Windows desktop guides the user through observed changes and tests, resumes, and recovers a corrupt index",
  { skip: process.platform !== "win32", timeout: 180_000 }, async (t) => {
    const temporary = await realpath(testRoot);
    const profile = await mkdtemp(join(temporary, "CodeMind 0.9 워크플로 "));
    await writeFile(join(profile, "workspaces.json"), JSON.stringify({ version: 1, projects: [], preferences: { language: "en", theme: "dark" } }));
    const demo = join(profile, "demo-workspace");
    const env = { ...process.env, CODEMIND_USER_DATA: profile, CODEMIND_DESKTOP_NO_SHOW: "1" };
    if (packaged) {
      for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
      env.Path = join(process.env.SystemRoot, "System32");
    }
    const executablePath = packaged ? resolve(packaged) : require("electron");
    const args = packaged ? [] : [repo];
    const heldPort = createServer();
    await new Promise((done, fail) => { heldPort.on("error", fail); heldPort.listen(0, "127.0.0.1", done); });
    const failures = [];
    let app, win;
    const frame = () => win.frameLocator("iframe");
    const body = () => frame().locator("html");
    const shellButton = (name) => press(win.getByRole("button", { name, exact: true }));
    const click = (name) => press(frame().getByRole("button", { name, exact: true }));
    const ready = () => win.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 60_000 });
    const call = (name, args = {}) => body().evaluate(async (_, input) => {
      const response = await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data;
    }, { name, ...args });
    const heading = (name) => frame().getByRole("heading", { name, exact: true, level: 1 }).waitFor();
    async function launch() {
      app = await electron.launch({ executablePath, args, env, cwd: repo, timeout: 30_000 });
      assert.equal(await app.evaluate(({ app }) => app.getVersion()), require("../package.json").version);
      win = await app.firstWindow({ timeout: 30_000 });
      win.setDefaultTimeout(24_000);
      win.on("pageerror", (error) => failures.push(error.message));
      await win.locator(".landing").first().waitFor();
    }
    async function stop() {
      const origin = new URL(await win.locator("iframe").getAttribute("src")).origin;
      await app.close();
      app = undefined;
      await assert.rejects(fetch(origin + "/api/status"));
    }
    try {
      await launch();
      await shellButton("Try Demo");
      await ready();
      await heading("Guided Workflow");
      const firstUrl = new URL(await win.locator("iframe").getAttribute("src"));
      assert.notEqual(Number(firstUrl.port), heldPort.address().port);
      const duplicate = spawn(executablePath, args, { cwd: repo, env, windowsHide: true, stdio: "ignore" });
      try {
        const [exitCode] = await once(duplicate, "exit", { signal: AbortSignal.timeout(12_000) });
        assert.equal(exitCode, 0, "Duplicate instance did not exit normally");
      } finally { if (duplicate.exitCode === null && !duplicate.signalCode) duplicate.kill(); }
      assert.equal(new URL(await win.locator("iframe").getAttribute("src")).port, firstUrl.port);
      const nativeScale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 700));
      const cdp = await win.context().newCDPSession(win);
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 820, height: 700, deviceScaleFactor: 1.5, mobile: false });
      const dpr = await win.evaluate(() => devicePixelRatio);
      assert.equal(dpr, 1.5);
      const layout = await body().evaluate(() => ({
        inner: innerWidth, total: document.querySelector("#view").scrollWidth, visible: document.querySelector("#view").clientWidth,
      }));
      assert.ok(layout.inner < 900 && layout.total <= layout.visible + 4, JSON.stringify(layout));
      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await cdp.detach();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1390, 940));
      await press(frame().locator("#analysis-control"));
      await frame().locator('#index-status[data-state="paused"]').waitFor();
      await press(frame().locator("#analysis-control"));
      await frame().locator('#index-status[data-state="ready"]').waitFor({ timeout: 40_000 });
      await click("Start guided demo");
      await click("Protect pricing");
      const beforeApproval = await call("guided_demo_status");
      assert.equal(beforeApproval.contract.approvedAt, null);
      await click("Approve walkthrough contract");
      await click("Apply sample TypeScript edit");
      await click("Check actual changes");
      await frame().getByText("Required test not executed · test/inventory.test.mjs", { exact: true }).waitFor();
      assert.ok(await frame().locator(".workflow-demo").getByRole("button", { name: "src/ui/summary.ts", exact: true }).isVisible());
      assert.equal((await call("guided_demo_status")).snapshot.evidence[0].executed, false);
      await capture(app, "0.9-guided-workflow");
      await click("Open walkthrough evidence");
      await frame().getByRole("heading", { name: "What needs attention", exact: true }).waitFor();
      await frame().getByText("No execution recorded for test/inventory.test.mjs", { exact: true }).waitFor();
      await capture(app, "0.9-verification");
      await click("Review test approval");
      const confirmation = frame().getByRole("button", { name: "Run approved contract tests", exact: true });
      assert.equal(await confirmation.evaluate((control) => {
        control.focus();
        return control.tabIndex === 0 && control.ownerDocument.activeElement === control;
      }), true);
      await click("Guided Workflow");
      await frame().getByRole("button", { name: "Review required test", exact: true }).waitFor();
      await stop();

      const price = await readFile(join(demo, "src/service/value.ts"), "utf8");
      await launch();
      const recent = win.locator(".project-row").filter({ hasText: "Inventory demo" });
      await press(recent.getByRole("button", { name: "Open", exact: true }));
      await ready();
      await heading("Guided Workflow");
      assert.equal((await call("workspace")).status.metrics.cache, "hit");
      assert.equal((await call("guided_demo_status")).contract.id, beforeApproval.contract.id);
      assert.equal(await readFile(join(demo, "src/service/value.ts"), "utf8"), price);
      await click("Review required test");
      assert.equal((await call("guided_demo_status")).snapshot.evidence[0].executed, false);
      await click("Authorize and run test");
      await frame().getByText("Missing-test gap resolved", { exact: true }).waitFor();
      const executed = (await call("guided_demo_status")).snapshot.evidence.find(({ executed }) => executed);
      assert.equal(executed.exitCode, 0);
      assert.ok(executed.cases[0].counts.passed > 0);
      await click("Review verification result");
      await click("Accept walkthrough result");
      await frame().getByText("Your decision was recorded.", { exact: true }).waitFor();
      await click("Start protected-edit demo");
      await click("Protect pricing");
      await click("Open walkthrough contract");
      await click("Preview approval");
      await click("Approve baseline");
      await click("Guided Workflow");
      await frame().getByRole("button", { name: "Activate walkthrough contract", exact: true }).waitFor();
      assert.equal(await frame().getByRole("button", { name: "Approve walkthrough contract", exact: true }).count(), 0);
      assert.equal(await frame().getByRole("button", { name: "Activate approved contract", exact: true }).count(), 0);
      await capture(app, "1.0.1-guided-activation");
      await click("Activate walkthrough contract");
      await click("Apply sample TypeScript edit");
      await click("Check actual changes");
      await frame().getByText("A protected pricing change was observed.", { exact: true }).waitFor();
      assert.notEqual(await readFile(join(demo, "src/service/value.ts"), "utf8"), price);
      await capture(app, "0.9-protected-edit");
      await click("Open walkthrough evidence");
      const current = frame().locator(".verification-overview");
      await current.getByText("Verification blocked", { exact: true }).waitFor();
      await current.getByText("0 Failed", { exact: true }).waitFor();
      await current.getByRole("button", { name: "Required checks not run · 1", exact: true }).waitFor();
      await capture(app, "1.0.1-verification-blocked");
      await click("Protected violations · 1");
      await click("View verified diff · src/service/value.ts");
      const diff = frame().locator("#verification-diff");
      await diff.getByRole("heading", { name: "Verified file change", exact: true }).waitFor();
      await diff.getByText(/item\.count \* item\.unitPrice \* 2/).waitFor();
      const opened = await diff.evaluate((panel) => {
        const rect = panel.getBoundingClientRect();
        return { focused: panel.ownerDocument.activeElement === panel, active: panel.ownerDocument.activeElement?.id, top: rect.top };
      });
      assert.ok(opened.focused && opened.top >= 0 && opened.top < 180,
        "The opened diff must move both the viewport and keyboard focus " + JSON.stringify(opened));
      await capture(app, "1.0.1-verification-diff");
      await click("Guided Workflow");
      await click("Repair protected pricing edit");
      await frame().getByRole("button", { name: "Authorize and run test", exact: true }).waitFor();
      assert.equal(await readFile(join(demo, "src/service/value.ts"), "utf8"), price);

      await click("Settings");
      await win.getByLabel("Theme").selectOption("light");
      await win.locator('html[data-theme="light"]').waitFor();
      await win.getByLabel("Language").selectOption("ko");
      await win.locator('html[lang="ko"]').waitFor();
      await shellButton("워크스페이스로 돌아가기");
      await heading("안내형 작업 흐름");
      await frame().getByRole("heading", { name: "Inventory 안내형 데모", exact: true }).waitFor();
      await frame().locator('html[data-theme="light"][lang="ko"]').waitFor();
      await capture(app, "0.9-guided-ko-light");
      const previous = await call("guided_demo_status");
      await stop();

      const indexDir = join(demo, ".codemind");
      const cached = (await readdir(indexDir)).find((file) => /^analysis-v1.*\.json$/.test(file));
      assert.ok(cached, "Missing persistent cache");
      await writeFile(join(indexDir, cached), "corrupt QA cache");
      await launch();
      await press(win.locator(".project-row").filter({ hasText: "인벤토리 데모" }).getByRole("button", { name: "열기", exact: true }));
      await ready();
      await heading("안내형 작업 흐름");
      assert.equal((await call("workspace")).status.metrics.cache, "invalidated");
      const restored = await call("guided_demo_status");
      assert.equal(restored.version, previous.version);
      assert.equal(restored.contract.id, previous.contract.id);
      assert.equal(await readFile(join(demo, "src/service/value.ts"), "utf8"), price);
      assert.equal((await call("contract_detail", { input: { id: beforeApproval.contract.id } })).contract.accepted.exception, false);
      await stop();
      assert.deepEqual(failures, []);
      t.diagnostic(JSON.stringify({ app: packaged ? "packaged" : "development", nativeScale, emulatedRendererScale: dpr, testCases: executed.cases[0].counts,
        verifiedRecovery: "invalidated", profile: process.env.CODEMIND_TEST_KEEP === "1" ? profile : undefined }));
    } catch (error) {
      if (win) t.diagnostic(JSON.stringify({ failures, shell: await win.locator("#screen").innerText({ timeout: 1000 }).catch(() => null),
        dashboard: await frame().locator("main").innerText({ timeout: 1000 }).then((value) => value.slice(0, 900)).catch(() => null) }));
      throw error;
    } finally {
      heldPort.close();
      if (app) await app.close();
      if (process.env.CODEMIND_TEST_KEEP !== "1" && profile.startsWith(temporary + sep + "CodeMind 0.9 워크플로 ")) {
        await rm(profile, { recursive: true, force: true, maxRetries: 4 });
      }
    }
  });

test("Simple Mode preserves draft and project state across locale and mode changes and exposes actionable evidence",
  { skip: process.platform !== "win32", timeout: 180_000 }, async (t) => {
    const temporary = await realpath(testRoot);
    const profile = await mkdtemp(join(temporary, "CodeMind smart desktop "));
    const env = { ...process.env, CODEMIND_USER_DATA: profile, CODEMIND_DESKTOP_NO_SHOW: "1" };
    if (packaged) {
      for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
      env.Path = join(process.env.SystemRoot, "System32");
    }
    let app, win;
    const events = [];
    const errors = [];
    const frame = () => win.frameLocator("iframe");
    const page = () => frame().locator("html");
    const ui = () => frame().locator("#view");
    const button = (name) => frame().getByRole("button", { name, exact: true });
    const click = (name) => press(button(name));
    const edit = (name, value) => frame().getByLabel(name, { exact: true }).fill(value);
    const shell = (name) => press(win.getByRole("button", { name, exact: true }));
    const view = (name) => ui().getByRole("heading", { name, exact: true, level: 1 }).waitFor();
    const api = (name, args = {}) => page().evaluate(async (_, input) => {
      const response = await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    }, { name, ...args });
    const stats = [];
    const action = async (label, perform) => {
      await perform();
      stats.push(label);
    };
    const openDemo = async (label) => {
      await shell(label);
      await win.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 65_000 });
    };
    async function launch() {
      app = await electron.launch({ executablePath: packaged ? resolve(packaged) : require("electron"), args: packaged ? [] : [repo],
        env, cwd: repo, timeout: 30_000 });
      win = await app.firstWindow({ timeout: 30_000 });
      win.setDefaultTimeout(24_000);
      win.on("pageerror", (error) => errors.push(error.message));
      await win.locator(".landing").first().waitFor();
    }
    try {
      await launch();
      const systemLocale = await app.evaluate(({ app }) => app.getPreferredSystemLanguages()[0] ?? app.getLocale());
      const expectedLocale = /^ko(?:-|$)/i.test(systemLocale) ? "ko" : "en";
      assert.equal(await win.locator("html").getAttribute("lang"), expectedLocale);
      await shell(expectedLocale === "ko" ? "설정" : "Settings");
      assert.equal(await win.locator("#preference-mode").inputValue(), "simple");
      if (expectedLocale === "ko") {
        await win.getByLabel("언어", { exact: true }).selectOption("en");
        await win.locator('html[lang="en"]').waitFor();
      }
      await shell("Back to home");
      await openDemo("Try Demo");
      await view("Home");
      const workspace = await win.locator("iframe").getAttribute("src");
      await ui().getByRole("heading", { name: "Inventory walkthrough", exact: true }).waitFor();
      await capture(app, "1.0.2-simple-en-dark");
      assert.equal(await frame().locator("#expert-nav").isVisible(), false);
      const smallScreen = await win.context().newCDPSession(win);
      await smallScreen.send("Emulation.setDeviceMetricsOverride", { width: 620, height: 650, deviceScaleFactor: 1.5, mobile: false });
      const compact = await page().evaluate((root) => {
        const button = root.querySelector("#simple-new-task").getBoundingClientRect();
        return { width: innerWidth, client: root.clientWidth, content: root.scrollWidth, button: button.right };
      });
      assert.ok(compact.width <= 620 && compact.content <= compact.client + 3 && compact.button <= compact.width, JSON.stringify(compact));
      await smallScreen.send("Emulation.clearDeviceMetricsOverride");
      await smallScreen.detach();
      const begin = Date.now();
      const title = "Refine the Inventory display";
      const request = "Update src/ui/summary.ts. Keep src/service/value.ts unchanged. Run test/inventory.test.mjs before accepting.";
      const goal = "Update the inventory summary while preserving price calculations.";
      await action("open new task", () => click("New task"));
      await action("write title", () => edit("Contract title", title));
      await action("paste request", () => edit("Original request", request));
      await action("write goal", () => edit("Change goal", goal));
      await action("choose UI template", () => frame().getByLabel("Starter template").selectOption("ui"));
      await action("apply draft template", () => click("Apply draft template"));
      const candidates = ui().getByRole("heading", { name: "Project candidates", exact: true }).locator("..");
      const candidate = (path) => candidates.locator(".trace-card").filter({ has: frame().locator("code").getByText(path, { exact: true }) });
      await action("allow existing UI file", () => press(candidate("src/ui/summary.ts").getByRole("button", { name: "Allow file", exact: true })));
      await candidate("src/ui/summary.ts").getByText("Selected", { exact: true }).waitFor();
      let resumeRender;
      let requested;
      const rendering = new Promise((resolve) => { requested = resolve; });
      const holdRender = new Promise((resolve) => { resumeRender = resolve; });
      let held = false;
      const holdContractList = async (route) => {
        if (!held && route.request().postDataJSON()?.name === "contract_list") {
          held = true;
          requested();
          await holdRender;
        }
        await route.continue();
      };
      await win.route("**/api", holdContractList);
      try {
        await action("protect existing price file", () => press(candidate("src/service/value.ts").getByRole("button", { name: "Protect file", exact: true })));
        await Promise.race([rendering, delay(18_000, undefined, { ref: false }).then(() => assert.fail("The draft did not refresh after protecting a file"))]);
        await action("open test candidates", () => press(candidates.getByText("Test candidates", { exact: true })));
      } finally {
        resumeRender();
      }
      await action("add configured test check", () => press(candidate("test/inventory.test.mjs").getByRole("button", { name: "Add test check", exact: true })));
      await win.unrouteAll({ behavior: "wait" });
      assert.equal((await api("contract_list")).items.length, 0);
      await action("preview draft", () => click("Preview contract"));
      await action("save draft", () => click("Save draft"));
      const draft = (await api("contract_list")).items[0];
      const describe = async () => (await api("contract_detail", { input: { id: draft.id } })).contract;
      assert.equal((await describe()).status, "draft");
      assert.equal((await describe()).approvedAt, null);
      await action("preview approval", () => click("Preview approval"));
      await action("approve baseline", () => click("Approve baseline"));
      const approved = await describe();
      const elapsedMs = Date.now() - begin;
      assert.equal(approved.status, "approved");
      assert.equal(approved.spec.request, request);
      assert.deepEqual(approved.spec.scope.targets, [{ kind: "file", value: "src/ui/summary.ts" }]);
      assert.deepEqual(approved.spec.protected, [{ kind: "file", value: "src/service/value.ts" }]);
      assert.equal(approved.spec.requirements.filter(({ check }) => check.kind === "tests").length, 1);

      await click("Create new revision");
      await edit("Change goal", "Keep this unsaved goal through preferences.");
      await shell("Settings");
      await win.getByLabel("Workspace mode", { exact: true }).selectOption("expert");
      await win.getByLabel("Language", { exact: true }).selectOption("ko");
      await win.locator('html[lang="ko"]').waitFor();
      await win.getByLabel("테마", { exact: true }).selectOption("light");
      await win.locator('html[data-theme="light"]').waitFor();
      await shell("워크스페이스로 돌아가기");
      await view("변경 계약");
      assert.equal(await frame().getByLabel("변경 목표", { exact: true }).inputValue(), "Keep this unsaved goal through preferences.");
      assert.equal(await win.locator("iframe").getAttribute("src"), workspace);
      assert.equal(await win.locator("#desktop-scope").textContent(), "설정 전체 범위");
      assert.equal(await frame().locator("#project-name").textContent(), "demo-workspace");
      assert.equal(await frame().locator("#expert-nav").isVisible(), true);
      const allow = JSON.parse(await readFile(join(repo, "test", "localization-allowlist.json"), "utf8")).visibleEnglish;
      const labels = await frame().locator("#expert-nav button:visible, #view button:visible, #view h1, #view h2").allTextContents();
      const unexpected = labels.map((label) => label.replace(/^[^A-Za-z가-힣]+/, "").trim())
        .filter((label) => /^[A-Za-z][A-Za-z ]+$/.test(label) && !allow.includes(label));
      assert.deepEqual(unexpected, []);
      await capture(app, "1.0.2-expert-ko-light");
      await click("편집 닫기");
      await shell("설정");
      await win.getByLabel("워크스페이스 모드", { exact: true }).selectOption("simple");
      await win.getByLabel("언어", { exact: true }).selectOption("en");
      await win.locator('html[lang="en"]').waitFor();
      await shell("Back to workspace");
      await view("Change scope");
      assert.equal((await describe()).baseline.id, approved.baseline.id);
      await click("Activate contract");
      await press(frame().locator("#simple-nav").getByRole("button", { name: "Home", exact: true }));
      await view("Home");
      await page().evaluate(() => {
        Object.defineProperty(navigator.clipboard, "writeText", { value: async (value) => { window.qaClipboard = value; }, configurable: true });
      });
      await click("Copy development instructions");
      assert.match(await page().evaluate(() => window.qaClipboard), /get_active_contract/);
      await frame().getByLabel("Development instruction language").selectOption("ko");
      await click("Copy development instructions");
      assert.match(await page().evaluate(() => window.qaClipboard), /수정 허용 범위/);

      const pricePath = join(profile, "demo-workspace", "src", "service", "value.ts");
      const original = await readFile(pricePath, "utf8");
      await writeFile(pricePath, original + "\n// " + "long_reference_".repeat(130) + "\n");
      await click("Revalidate without tests");
      await ui().getByText(/scope or protection violations/).waitFor();
      await click("Open Unified Verification");
      await view("Verification results");
      await button("Protected violations · 1").waitFor();
      await button("Required checks not run · 1").waitFor();
      await ui().getByText(/Blocking items include protected files/).waitFor();
      await click("Copy revision instructions");
      assert.match(await page().evaluate(() => window.qaClipboard), /Confirmed failures on this source[\s\S]*Evidence [\da-f-]+[\s\S]*test\/inventory\.test\.mjs/);
      await frame().getByLabel("Revision instruction language").selectOption("ko");
      await click("Copy revision instructions");
      assert.match(await page().evaluate(() => window.qaClipboard), /현재 소스에서 확인된 실패[\s\S]*검증 근거 [\da-f-]+/);
      await click("Compare file change");
      const diff = frame().locator("#verification-diff");
      await diff.getByRole("heading", { name: "Verified file change", exact: true }).waitFor();
      assert.equal(await diff.evaluate((node) => node.ownerDocument.activeElement === node), true);
      const wrap = diff.getByLabel("Wrap long lines");
      const added = diff.locator("#diff-panel-added");
      await added.getByText(/long_reference/).waitFor();
      assert.equal(await added.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true);
      await capture(app, "1.0.2-verification-wrap-en");
      await wrap.evaluate((node) => { node.focus(); node.click(); });
      await diff.locator('.diff-panels[data-wrap="false"]').waitFor();
      const layout = await added.evaluate(async (node) => {
        await new Promise(requestAnimationFrame);
        return { content: node.scrollWidth, visible: node.clientWidth };
      });
      assert.ok(layout.content > layout.visible, JSON.stringify(layout));
      await click("Refresh verification");
      assert.equal(await wrap.evaluate((node) => node.ownerDocument.activeElement === node && !node.checked), true);
      await capture(app, "1.0.2-verification-diff-en");

      await writeFile(pricePath, original + "\n// Changed after the recorded verification\n");
      await ui().getByText("This report and the current source no longer match. Revalidate to view a current diff.", { exact: true }).waitFor();
      assert.equal(await diff.locator(".diff-line").count(), 0);
      await app.close();
      app = undefined;
      await launch();
      const preferences = JSON.parse(await readFile(join(profile, "workspaces.json"), "utf8")).preferences;
      assert.deepEqual(preferences, { language: "en", theme: "light", mode: "simple" });
      const recent = win.locator(".project-row").filter({ hasText: "Inventory demo" });
      await press(recent.getByRole("button", { name: "Open", exact: true }));
      await view("Home");
      assert.equal((await describe()).baseline.id, approved.baseline.id);
      assert.equal((await describe()).revision, approved.revision);
      assert.deepEqual(errors, []);
      events.push({ systemLocale, approvedActions: stats.length, approvalMs: elapsedMs, steps: stats, packaged: Boolean(packaged) });
      t.diagnostic(JSON.stringify(events[0]));
    } finally {
      await app?.close();
      assert.ok(profile.startsWith(temporary + sep + "CodeMind smart desktop "));
      if (process.env.CODEMIND_TEST_KEEP !== "1") await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
  });
