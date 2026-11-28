import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { chromium } from "playwright-core";
import { fixture, until, writeSource } from "./fixtures.mjs";

function chromiumPath() {
  return process.env.CODEMIND_CHROMIUM || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
}

test("built dashboard renders the graph, live diff, Guardian report and real MCP activity", { timeout: 120_000 }, async (t) => {
  const root = fixture(t, {
    "src/core.ts": "export const compute = (input: number) => input * 2;",
    "src/view.ts": 'import { compute } from "./core.ts"; export const display = () => compute(2);',
    "test/view.test.mjs": 'import assert from "node:assert/strict"; import { display } from "../src/view.ts"; assert.equal(display(), 4);',
  });
  const launch = fileURLToPath(new URL("../dist/dashboard.js", import.meta.url));
  let child;
  let browser;
  let client;
  try {
    let output = "";
    child = spawn(process.execPath, [launch, root, "--port", "0", "--test", "test/view.test.mjs"], {
      stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    const append = (chunk) => { output += chunk; };
    child.stdout.setEncoding("utf8").on("data", append);
    child.stderr.setEncoding("utf8").on("data", append);
    const url = await until(() => {
      if (child.exitCode !== null) assert.fail(output);
      return output.match(/CodeMind (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    }, "Dashboard did not start");
    const missingOrigin = await fetch(url + "/api", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: '{"name":"baseline"}',
    });
    assert.equal(missingOrigin.status, 403);
    browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
    const page = await browser.newPage({ viewport: { width: 1400, height: 920 } });
    page.setDefaultTimeout(18_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url);
    const core = page.getByRole("button", { name: "core.ts, src/core.ts", exact: true });
    await core.click();
    await page.locator(".inspector .code").getByText(/input \* 2/).waitFor();
    assert.equal(await page.locator(".graph-node").count(), 2);
    await page.getByRole("button", { name: "심볼", exact: true }).click();
    await page.getByRole("searchbox", { name: "파일 또는 심볼 검색" }).fill("compute");
    await page.getByRole("button", { name: "찾기", exact: true }).click();
    await page.getByRole("button", { name: "compute, src/core.ts", exact: true }).click();
    await page.getByRole("button", { name: "영향 분석", exact: true }).click();
    await page.getByRole("button", { name: "영향 분석 실행" }).click();
    await page.getByRole("heading", { name: /직접 심볼 참조/ }).waitFor();

    client = new Client({ name: "codemind-dashboard-test", version: "1.0.0" });
    const mcp = fileURLToPath(new URL("../src/server.ts", import.meta.url));
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcp, root] }));
    assert.ok((await client.callTool({ name: "get_project_overview", arguments: {} })).structuredContent);
    await page.getByRole("button", { name: "Agent Bridge" }).click();
    await page.getByRole("cell", { name: "get_project_overview", exact: true }).waitFor();

    await page.getByRole("button", { name: "Change Guardian", exact: true }).click();
    await page.getByRole("button", { name: "기준점 저장", exact: true }).click();
    await page.getByRole("button", { name: "기준점 다시 저장", exact: true }).waitFor();
    writeSource(root, "src/core.ts", "export const compute = (input: number) => input * 3;");
    writeSource(root, "src/bad.ts", 'export const value: number = "invalid";');
    await page.getByRole("button", { name: "Live Changes", exact: true }).click();
    const change = page.locator("li").filter({ hasText: "src/core.ts" }).getByRole("button", { name: "Diff 보기" }).first();
    await change.click();
    await page.getByRole("heading", { name: "변경 전", exact: true }).waitFor();
    await page.getByRole("heading", { name: "변경 후", exact: true }).waitFor();
    await page.getByRole("button", { name: "Change Guardian", exact: true }).click();
    await page.getByRole("button", { name: "표시된 테스트 실행 승인" }).click();
    await page.getByRole("heading", { name: "새 진단 1" }).waitFor();
    await page.getByText("테스트 종료 코드 1", { exact: true }).waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Code Map", exact: true }).click();
    await page.getByRole("heading", { name: "Code Map", exact: true }).waitFor();
    await page.locator(".graph").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    if (client) await client.close();
    if (browser) await browser.close();
    if (child && child.exitCode === null) {
      const closed = once(child, "close");
      child.kill();
      await closed;
    }
  }
});
