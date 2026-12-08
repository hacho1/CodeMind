import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { _electron as electron } from "playwright-core";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const packaged = process.env.CODEMIND_TEST_EXE;
const screenshots = process.env.CODEMIND_TEST_SCREENSHOTS;

async function until(check, message, milliseconds = 25_000) {
  const expires = Date.now() + milliseconds;
  while (Date.now() < expires) {
    const value = await check();
    if (value) return value;
    await delay(80);
  }
  assert.fail(message);
}

async function press(locator) {
  await until(() => locator.evaluate((node) => {
    if (node.disabled) return false;
    node.click();
    return true;
  }), "The selected desktop control remained disabled");
}

async function screenshot(app, host, name) {
  if (!screenshots) return;
  const image = await app.evaluate(({ BrowserWindow }, host) => {
    const contents = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL() === host).webContents;
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timeout); clearInterval(redraw); contents.off("paint", capture); };
      const capture = (_event, _dirty, frame) => {
        const data = frame.toPNG();
        if (data.length < 1500) return;
        cleanup();
        resolve(data.toString("base64"));
      };
      const timeout = setTimeout(() => { cleanup(); reject(new Error("No actual off-screen renderer frame")); }, 8000);
      const redraw = setInterval(() => contents.invalidate(), 120);
      contents.on("paint", capture);
    });
  }, host);
  await mkdir(screenshots, { recursive: true });
  await writeFile(join(screenshots, name + ".png"), Buffer.from(image, "base64"));
}

test("Mindy uses real Inventory evidence, restricted windows and restart-safe user PNG skins",
  { skip: process.platform !== "win32", timeout: 230_000 }, async (t) => {
    const root = await realpath(process.env.CODEMIND_TEST_ROOT ?? tmpdir());
    const profile = await mkdtemp(join(root, "CodeMind Mindy 검증 "));
    await writeFile(join(profile, "workspaces.json"), JSON.stringify({ version: 1, projects: [], preferences: { language: "en", theme: "dark" } }));
    const demo = join(profile, "demo-workspace");
    const env = { ...process.env, CODEMIND_USER_DATA: profile, CODEMIND_DESKTOP_NO_SHOW: "1" };
    if (packaged) {
      for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
      env.Path = join(process.env.SystemRoot, "System32");
    }
    let app, win, pet;
    let metrics;
    const petHost = "codemind://companion/";
    const mainHost = "codemind://app/";
    const registry = async () => JSON.parse(await readFile(join(profile, "workspaces.json"), "utf8"));
    const shell = (name) => press(win.getByRole("button", { name, exact: true }));
    const change = (name) => press(win.getByRole("checkbox", { name, exact: true }));
    const frame = () => win.frameLocator("iframe");
    const ready = () => win.locator("#desktop-stage[data-state=ready]").waitFor({ timeout: 55_000 });
    const call = (name, args = {}) => frame().locator("html").evaluate(async (_, input) => {
      const response = await fetch("/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    }, { name, ...args });
    async function mindy(reason) {
      let last;
      try {
        return await until(async () => {
          last = await pet.evaluate(() => window.mindy.state());
          return last?.reason === reason && last;
        }, "Mindy did not report " + reason);
      } catch (error) {
        assert.fail(error.message + ". Last received state: " + JSON.stringify(last));
      }
    }
    const findPet = async () => {
      pet = await until(() => app.windows().find((page) => page.url() === petHost), "The separate Mindy window did not open");
      await pet.locator("#pet").waitFor();
    };
    const heading = (name) => frame().getByRole("heading", { name, exact: true, level: 1 }).waitFor();
    async function launch() {
      app = await electron.launch({ executablePath: packaged ? resolve(packaged) : require("electron"),
        args: packaged ? [] : [repo], env, cwd: repo, timeout: 35_000 });
      assert.equal(await app.evaluate(({ app }) => app.getVersion()), require("../package.json").version);
      win = await until(() => app.windows().find((page) => page.url() === mainHost), "The CodeMind window did not open");
      win.setDefaultTimeout(25_000);
      await win.locator(".landing").first().waitFor();
    }
    const sample = () => app.evaluate(({ app, BrowserWindow }) => {
      const pet = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL() === "codemind://companion/");
      const result = app.getAppMetrics();
      return {
        count: BrowserWindow.getAllWindows().length,
        workingMiB: Number((result.reduce((total, item) => total + item.memory.workingSetSize, 0) / 1024).toFixed(1)),
        cpu: Number(result.reduce((total, item) => total + item.cpu.percentCPUUsage, 0).toFixed(2)),
        pet: pet ? (result.find(({ pid }) => pid === pet.webContents.getOSProcessId())?.memory.workingSetSize ?? null) : null,
      };
    });
    async function performanceSample() {
      await sample();
      await delay(2600);
      return sample();
    }
    async function selectPng(name) {
      const source = join(profile, name);
      await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, source);
      return source;
    }
    async function installPng(name, mode) {
      const source = await selectPng(name);
      await shell(mode === "sheet" ? "Import pose sheet" : "Import PNG");
      return source;
    }
    let beforeShutdown;
    try {
      await launch();
      assert.equal(app.windows().length, 1);
      await shell("Settings");
      assert.equal(await win.getByRole("checkbox", { name: "Enable Mindy" }).isChecked(), false);
      await shell("Back to home");
      await shell("Try Demo");
      await ready();
      await shell("Settings");
      const disabled = process.env.CODEMIND_TEST_COMPANION_METRICS ? await performanceSample() : null;
      await change("Enable Mindy");
      await findPet();
      await mindy("task");
      const config = await app.evaluate(({ BrowserWindow, screen }) => {
        const item = BrowserWindow.getAllWindows().find((item) => item.getTitle() === "CodeMind Mindy");
        const options = item.webContents.getLastWebPreferences();
        return { bounds: item.getBounds(), focus: item.isFocusable(), onTop: item.isAlwaysOnTop(),
          resizable: item.isResizable(), sandbox: options.sandbox, isolation: options.contextIsolation, node: options.nodeIntegration,
          screens: screen.getAllDisplays().map(({ workArea, scaleFactor }) => ({ workArea, scaleFactor })) };
      });
      assert.deepEqual([config.focus, config.onTop, config.resizable, config.sandbox, config.isolation, config.node], [false, false, false, true, true, false]);
      assert.equal(await pet.locator("body").evaluate((element) => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
      assert.deepEqual(await pet.evaluate(() => ({ bridge: Object.keys(window.mindy).sort(), main: typeof window.codeMind, require: typeof require })),
        { bridge: ["menu", "open", "state", "subscribe"], main: "undefined", require: "undefined" });
      const active = disabled ? await performanceSample() : null;
      if (disabled) metrics = { disabled, active };
      await change("Always on top");
      await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((item) =>
        item.getTitle() === "CodeMind Mindy" && item.isAlwaysOnTop())), "The always-on-top setting was not applied");
      await win.getByLabel("Character size").selectOption("large");
      const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((item) => item.getTitle() === "CodeMind Mindy").getBounds());
      // Windows can round a transparent window's physical edges differently when it moves between DIP coordinates.
      const large = (rectangle) => Math.abs(rectangle.width - 280) <= 6 && Math.abs(rectangle.height - 294) <= 6;
      await until(async () => large(await bounds()), "Selected size did not apply");
      await change("Reduce motion");
      await pet.locator("body[data-motion='off']").waitFor();
      await change("Reduce motion");
      await change("Animate character");
      await pet.locator("body[data-motion='off']").waitFor();
      await change("Animate character");

      const colors = await app.evaluate(({ nativeImage }) => {
        const encode = (width, height, sheet, opaque = false) => {
          const pixels = Buffer.alloc(width * height * 4);
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const localX = x % 32, localY = y % 32;
            const cell = sheet ? Math.floor(x / 32) + 4 * Math.floor(y / 32) : 0;
            const p = (y * width + x) * 4;
            if (!opaque && (localX < 3 || localX > 28 || localY < 3 || localY > 28)) continue;
            pixels.set([210 - cell * 16, 41 + cell * 25, 104 + cell * 20, 255], p);
          }
          return nativeImage.createFromBitmap(pixels, { width, height, scaleFactor: 1 }).toPNG().toString("base64");
        };
        return { png: encode(32, 32, false), opaque: encode(48, 32, false, true), sheet: encode(128, 64, true),
          wrongRatio: encode(128, 96, false), smallCells: encode(32, 16, false) };
      });
      const original = Buffer.from(colors.png, "base64");
      const sheet = Buffer.from(colors.sheet, "base64");
      await writeFile(join(profile, "portrait.png"), original);
      await writeFile(join(profile, "opaque.png"), Buffer.from(colors.opaque, "base64"));
      await writeFile(join(profile, "poses.png"), sheet);
      await writeFile(join(profile, "rejected.png"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
      await installPng("opaque.png", "image");
      await until(() => pet.locator("#uploaded").evaluate((image) => image.naturalWidth === 48), "The opaque PNG did not reach Mindy");
      await installPng("portrait.png", "image");
      await win.locator(".mindy-preview[data-mode=image] img").waitFor();
      await until(() => pet.locator("#uploaded").evaluate((image) => image.naturalWidth === 32), "The imported PNG did not reach Mindy");
      const portrait = (await registry()).companion.appearance;
      await installPng("rejected.png", "image");
      await win.getByText("Choose a valid PNG up to 8 MB and 2048 × 2048 pixels.", { exact: true }).first().waitFor();
      assert.deepEqual((await registry()).companion.appearance, portrait);
      const oversizedPixels = Buffer.from(original.subarray(0, 33));
      oversizedPixels.writeUInt32BE(2049, 16);
      const invalid = [
        ["corrupt.png", original.subarray(0, 33), "image", /Choose a valid PNG/],
        ["wrong-ratio.png", Buffer.from(colors.wrongRatio, "base64"), "sheet", /eight equal square cells/],
        ["small-cells.png", Buffer.from(colors.smallCells, "base64"), "sheet", /eight equal square cells/],
        ["oversized-file.png", Buffer.concat([original, Buffer.alloc(8 * 1024 * 1024)]), "image", /Choose a valid PNG/],
        ["oversized-image.png", oversizedPixels, "image", /Choose a valid PNG/],
        ["unavailable.png", null, "image", /Choose a valid PNG/],
      ];
      for (const [name, data, mode, expected] of invalid) {
        if (data) await writeFile(join(profile, name), data);
        await selectPng(name);
        await assert.rejects(win.evaluate((mode) => window.codeMind.request("companionImport", { mode }), mode), expected, name);
        assert.deepEqual((await registry()).companion.appearance, portrait, name);
      }
      assert.deepEqual(await readFile(join(profile, "portrait.png")), original);
      await installPng("poses.png", "sheet");
      await win.locator(".mindy-preview[data-mode=sheet] img").waitFor();
      await until(() => pet.locator("#uploaded").evaluate((image) => image.naturalWidth === 128), "The imported sheet did not reach Mindy");
      await screenshot(app, mainHost, "mindy-custom-settings");
      assert.deepEqual(await readFile(join(profile, "poses.png")), sheet);
      await shell("Restore default appearance");
      await pet.locator("#raster").waitFor({ state: "hidden" });
      assert.equal((await registry()).companion.appearance, null);

      await shell("Back to workspace");
      assert.equal(await frame().locator("html").evaluate(() => typeof window.mindy), "undefined");
      await assert.rejects(call("companion-status", { companion: true }), /Invalid|input/);
      await press(pet.locator("#pet"));
      await heading("Task Center");
      const qaTask = await call("collab_start", { input: { title: "Observe recent activity", request: "Edit the isolated fixture.",
        goal: "Observe a source change while the task is active.", owner: "human", files: ["src/types.ts"], remaining: ["Apply the fixture edit."] } });
      await call("collab_progress", { input: { id: qaTask.id, revision: qaTask.revision, status: "in_progress", note: "Fixture activity." } });
      const source = join(demo, "src", "types.ts");
      const pristine = await readFile(source, "utf8");
      await writeFile(source, pristine + "\n// Isolated Mindy activity fixture.\n");
      const activity = await mindy("activity");
      assert.equal(activity.state, "working");
      await press(pet.locator("#pet"));
      await heading("Guided Workflow");
      await writeFile(source, pristine);
      const testFile = join(demo, "test", "inventory.test.mjs");
      await writeFile(testFile, (await readFile(testFile, "utf8")) +
        '\ntest("companion observation test", async () => { await new Promise((resolve) => setTimeout(resolve, 4300)); });\n');

      const continueGuide = async (phase) => {
        const current = await call("guided_demo_status");
        assert.equal(current.phase, phase);
        return call("guided_demo_action", { input: { action: "continue", version: current.version } });
      };
      await call("guided_demo_action", { input: { action: "start", scenario: "violation", version: 0 } });
      await continueGuide("protect");
      await mindy("approval");
      await continueGuide("approve");
      await continueGuide("apply");
      await continueGuide("inspect");
      const violation = await mindy("boundary");
      assert.equal(violation.state, "violation");
      assert.ok(violation.alerts > 0);
      await screenshot(app, petHost, "mindy-contract-violation");
      const blocked = await call("guided_demo_status");
      const selection = { id: blocked.contract.id, revision: blocked.contract.revision };
      const snapshot = await call("verification_snapshot", { input: selection });
      const failure = snapshot.gaps.find(({ status }) => status === "failed");
      assert.ok(failure);
      await call("verification_decide", { input: { ...selection, action: "accept-exception", gapId: failure.id,
        fingerprint: snapshot.stamp.fingerprint, reportId: snapshot.stamp.reportId, note: "Isolated test exception." } });
      await until(async () => {
        const state = await pet.evaluate(() => window.mindy.state());
        return state.exception && state.state === "violation";
      }, "The accepted exception obscured an observed failure");
      await press(pet.locator("#pet"));
      await heading("Change Contract");
      await continueGuide("diagnose");
      assert.equal((await mindy("missing-tests")).alerts, 1);
      const testStarted = Date.now();
      const verification = continueGuide("test");
      const seen = await mindy("verifying");
      const updateDelayMs = Date.now() - testStarted;
      await verification;
      const verified = await mindy("decision");
      assert.equal(verified.state, "verified");
      assert.equal(seen.state, "verifying");
      await press(pet.locator("#pet"));
      await heading("Unified Verification");
      const current = await call("guided_demo_status");
      assert.ok(current.snapshot.evidence.some((item) => item.executed && item.runnerCompleted && item.exitCode === 0 &&
        item.cases.some(({ counts }) => counts.passed === 3)));
      await screenshot(app, petHost, "mindy-verified");

      const review = await call("arena_create", { input: {
        contractId: current.contract.id, contractRevision: current.contract.revision, reportId: current.contract.reportId,
        shareSource: false, builder: { label: "Mindy QA builder", provider: "unknown" },
        reviewers: [{ label: "Mindy QA reviewer A", provider: "unknown" }, { label: "Mindy QA reviewer B", provider: "unknown" }],
      } });
      assert.equal((await mindy("review-waiting")).alerts, 0);
      const runtime = packaged ? join(dirname(resolve(packaged)), "resources", "runtime", "node.exe") : process.execPath;
      const server = packaged ? join(dirname(resolve(packaged)), "resources", "app", "dist", "server.js") : join(repo, "dist", "server.js");
      const claim = "MINDY-QA-SEALED-REVIEW";
      async function submit(slot, submission) {
        const client = new Client({ name: "Mindy-QA-" + slot.label, version: "1.0.0" });
        const transport = new StdioClientTransport({ command: runtime, args: [server, demo, "--profile=collaboration", "--allow-writes"], stderr: "pipe" });
        transport.stderr.resume();
        try {
          await client.connect(transport);
          const response = await client.callTool({ name: "submit_review", arguments: { id: review.id, revision: review.stamp.contractRevision,
            token: slot.token, submission } });
          assert.notEqual(response.isError, true, JSON.stringify(response.content));
        } finally { await client.close(); }
      }
      const [builder, first] = review.invitations;
      await submit(builder, { kind: "builder", summary: "Local QA fixture submission." });
      await submit(first, { kind: "reviewer", summary: claim, findings: [{ title: claim, description: "Synthetic review payload for the privacy barrier.",
        type: "other", severity: "low", requirementId: current.contract.spec.requirements[0].id }] });
      assert.equal((await call("arena_snapshot", { input: { id: review.id } })).findings.length, 0);
      const sealed = await mindy("review-waiting");
      assert.equal(sealed.alerts, 0);
      assert.doesNotMatch(JSON.stringify(sealed), new RegExp(claim));
      const arenaState = (await call("arena_snapshot", { input: { id: review.id } })).session;
      await call("arena_decide", { input: { id: review.id, version: arenaState.version, action: "reveal", note: "Publish in isolated QA." } });
      assert.ok((await call("arena_snapshot", { input: { id: review.id } })).findings.some(({ title }) => title === claim));
      assert.doesNotMatch(JSON.stringify(await mindy("published")), new RegExp(claim));
      await press(pet.locator("#pet"));
      await heading("Arena");
      const published = (await call("arena_snapshot", { input: { id: review.id } })).session;
      await call("arena_decide", { input: { id: review.id, version: published.version, action: "cancel", note: "Close isolated review." } });
      await continueGuide("review");
      await continueGuide("decide");
      await mindy("accepted");
      const latest = await readFile(source, "utf8");
      await writeFile(source, latest + "\n// Source changed after the accepted verification.\n");
      await mindy("stale");
      await shell("Close project");
      await mindy("closed");
      await until(() => win.getByRole("button", { name: "Try Demo", exact: true }).isEnabled(),
        "Closing the project did not finish before reopening settings");

      await shell("Settings");
      await installPng("poses.png", "sheet");
      await until(() => pet.locator("#uploaded").evaluate((image) => image.naturalWidth === 128), "The restored sheet did not load");
      assert.equal(await pet.locator("#uploaded").evaluate((image) => getComputedStyle(image).translate), "-75% -50%");
      await screenshot(app, petHost, "mindy-custom-pet");
      await shell("Hide Mindy");
      await until(() => app.windows().length === 1, "Hidden Mindy did not release its window");
      if (metrics) metrics.hidden = await performanceSample();
      await shell("Show Mindy");
      await findPet();
      const savedPosition = await app.evaluate(({ BrowserWindow, screen }) => {
        const item = BrowserWindow.getAllWindows().find((item) => item.getTitle() === "CodeMind Mindy");
        const { x, y } = screen.getPrimaryDisplay().workArea;
        const position = { x: x + 36, y: y + 42 };
        item.setPosition(position.x, position.y);
        const { x: actualX, y: actualY } = item.getBounds();
        return { x: actualX, y: actualY };
      });
      await until(async () => {
        const point = (await registry()).companion.position;
        return point?.x === savedPosition.x && point?.y === savedPosition.y;
      }, "Mindy did not persist its changed position");
      const persisted = (await registry()).companion;
      assert.equal(persisted.size, "large");
      const desktopLog = await readFile(join(profile, "desktop-events.jsonl"), "utf8");
      assert.equal(desktopLog.split("\n").filter((line) => line.includes('"event":"workspace-started"')).length, 1);
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find((item) => item.getTitle() === "CodeMind").minimize();
      });
      assert.equal(app.windows().length, 2);
      beforeShutdown = await app.evaluate(({ app, BrowserWindow }) => ({
        pids: [process.pid, ...app.getAppMetrics().filter(({ type }) => type === "Tab").map(({ pid }) => pid)],
        windowCount: BrowserWindow.getAllWindows().length,
      }));
      await app.close();
      app = undefined;
      await until(() => beforeShutdown.pids.every((pid) => {
        try { process.kill(pid, 0); return false; } catch { return true; }
      }), "CodeMind left one of its own Electron processes running");
      await launch();
      await findPet();
      assert.deepEqual((await registry()).companion, persisted);
      const restored = await bounds();
      assert.ok(large(restored) && Math.abs(restored.x - savedPosition.x) <= 2 && Math.abs(restored.y - savedPosition.y) <= 2,
        JSON.stringify({ savedPosition, restored }));
      await until(() => pet.locator("#uploaded").evaluate((image) => image.naturalWidth === 128), "Custom skin did not survive restart");
      await shell("Settings");
      await change("Enable Mindy");
      await until(() => app.windows().length === 1, "Disabling Mindy did not close the window");
      await shell("Back to home");
      assert.equal(await win.getByRole("button", { name: "Try Demo" }).count(), 1);
      t.diagnostic(JSON.stringify({ packaged: Boolean(packaged), displays: config.screens, testCases: 3, privateArenaClaimsExposed: 0,
        imageFixtures: { accepted: 3, rejected: invalid.length + 1 }, observedTestUpdateMs: updateDelayMs,
        workerStarts: 1, beforeShutdownWindows: beforeShutdown.windowCount, metrics }));
    } finally {
      await app?.close().catch(() => {});
      await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 125 }).catch(() => {});
    }
  });
