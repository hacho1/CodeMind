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
