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

test("built dashboard renders graph, live diff, Guardian, Memory, Tasks, Handoff, Context and agent configuration", { timeout: 160_000 }, async (t) => {
  const root = fixture(t, {
    "src/core.ts": "export const compute = (input: number) => input * 2;",
    "src/view.ts": 'import { compute } from "./core.ts"; export const display = () => compute(2);',
    "test/view.test.mjs": 'import assert from "node:assert/strict"; import { display } from "../src/view.ts"; assert.equal(display(), 4);',
    "codemind.rules.json": JSON.stringify({ version: 1, layers: [
      { id: "ui", name: "UI / Frontend", paths: ["src/view.ts"] },
      { id: "service", name: "Service / Business Logic", paths: ["src/core.ts"] },
      { id: "data", name: "Data / Repository", paths: ["src/data/**"] },
    ], rules: [{ id: "ui-to-data", name: "UI must use the service", kind: "dependency", from: ["src/view.ts"], deny: ["src/data/**"], severity: "error" }] }),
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
    await page.getByRole("button", { name: "Agent Hub" }).click();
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

    await page.getByRole("button", { name: "Project Memory", exact: true }).click();
    await page.getByLabel("기억 제목", { exact: true }).fill("Stable public units");
    await page.getByLabel("기억 내용", { exact: true }).fill("Keep the existing public unit.");
    await page.getByRole("button", { name: "기억 저장", exact: true }).click();
    await page.getByText("Stable public units", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Task Center", exact: true }).click();
    await page.getByLabel("작업 제목", { exact: true }).fill("Scale improvement");
    await page.getByLabel("최초 요청", { exact: true }).fill("Update the scale calculation.");
    await page.getByLabel("작업 목표", { exact: true }).fill("Preserve display behavior.");
    await page.getByLabel("대상 파일 경로", { exact: true }).fill("src/core.ts");
    await page.getByLabel("남은 단계", { exact: true }).fill("Update calculation\nVerify display");
    await page.getByRole("button", { name: "작업 저장", exact: true }).click();
    await page.getByLabel("상태 변경", { exact: true }).selectOption("in_progress");
    await page.getByLabel("완료에 추가할 단계", { exact: true }).fill("Update calculation");
    await page.getByRole("button", { name: "진행 저장", exact: true }).click();
    await page.locator(".chip").filter({ hasText: /^진행 중$/ }).waitFor();
    await page.getByRole("button", { name: "Code Map에서 대상 보기", exact: true }).click();
    await page.locator(".graph-node.task-target").waitFor();
    await page.getByRole("button", { name: "Task Center", exact: true }).click();
    await page.getByLabel("다음 에이전트", { exact: true }).selectOption("claude-code");
    await page.getByLabel("이어갈 내용", { exact: true }).fill("Verify display in the existing test.");
    await page.getByRole("button", { name: "인수인계 저장", exact: true }).click();
    await page.getByRole("heading", { name: "공유 작업 컨텍스트", exact: true }).waitFor();
    await page.getByText("1 / 2단계 완료", { exact: true }).waitFor();
    if (process.env.CODEMIND_HANDOFF_SCREENSHOT) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: process.env.CODEMIND_HANDOFF_SCREENSHOT, fullPage: true, animations: "disabled" });
    }
    await page.getByRole("button", { name: "이 작업 수락", exact: true }).click();
    await page.getByText(/수락 기록 local-user/).waitFor();
    await page.getByRole("button", { name: "Context Inspector", exact: true }).click();
    await page.getByLabel("정확한 심볼 이름", { exact: true }).fill("compute");
    await page.getByLabel("프로젝트 상대 경로", { exact: true }).fill("src/core.ts");
    await page.getByLabel("제한된 코드 발췌 포함", { exact: true }).check();
    await page.getByRole("button", { name: "컨텍스트 계산", exact: true }).click();
    await page.getByText(/\d[\d,]* \/ 8,500 B/).waitFor();
    await page.getByLabel("응답 수준", { exact: true }).selectOption("summary");
    await page.getByRole("button", { name: "컨텍스트 계산", exact: true }).click();
    await page.getByRole("button", { name: "근거 더 보기", exact: true }).click();
    await page.getByRole("button", { name: "코드 더 보기", exact: true }).waitFor();
    await page.getByRole("button", { name: "Agent Hub", exact: true }).click();
    const claude = page.locator(".agent-profiles section").filter({ has: page.getByRole("heading", { name: "Claude Code", exact: true }) });
    await claude.getByText("설정과 등록", { exact: true }).click();
    await claude.getByLabel("MCP 도구 프로필", { exact: true }).selectOption("collaboration");
    await claude.getByRole("button", { name: "등록 미리보기", exact: true }).click();
    await claude.getByText("새 프로젝트 설정 파일을 작성합니다.", { exact: true }).waitFor();
    await claude.getByRole("button", { name: "이 변경 적용", exact: true }).click();
    await claude.getByText("프로젝트 등록됨", { exact: true }).waitFor();
    await claude.locator(".chip").filter({ hasText: /^collaboration$/ }).waitFor();
    assert.ok(existsSync(root + "/.mcp.json"));
    await claude.getByText("설정과 등록", { exact: true }).click();
    await claude.getByLabel("MCP 도구 프로필", { exact: true }).selectOption("essential");
    assert(await claude.getByLabel("작업·인수인계 쓰기 허용", { exact: true }).isDisabled());
    await claude.getByRole("button", { name: "프로필 변경 미리보기", exact: true }).click();
    await claude.getByRole("button", { name: "이 변경 적용", exact: true }).click();
    await claude.locator(".chip").filter({ hasText: /^essential$/ }).waitFor();

    writeSource(root, "src/data/store.ts", "export const stock = 3;");
    writeSource(root, "src/core.ts", 'import { stock } from "./data/store.ts"; export const compute = (input: number) => input * stock;');
    writeSource(root, "src/view.ts", 'import { compute } from "./core.ts"; import { stock } from "./data/store.ts"; export const display = () => compute(2) + stock;');
    await page.getByRole("button", { name: "Architecture Guardian", exact: true }).click();
    await page.getByRole("heading", { name: "계층 간 의존성", exact: true }).waitFor();
    await page.getByRole("button", { name: "새 위반 1", exact: true }).click();
    await page.locator(".issue").getByText(/src\/view\.ts:1:/).waitFor();
    if (process.env.CODEMIND_ARCHITECTURE_SCREENSHOT) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: process.env.CODEMIND_ARCHITECTURE_SCREENSHOT, fullPage: true, animations: "disabled" });
    }
    await page.getByRole("button", { name: "근거 코드 보기", exact: true }).click();
    await page.locator(".inspector .code .active").getByText(/data\/store/).waitFor();
    await page.getByRole("button", { name: "Change Inspector", exact: true }).click();
    await page.getByRole("heading", { name: "아키텍처 검토 1", exact: true }).waitFor();
    await page.getByRole("button", { name: "Performance", exact: true }).click();
    await page.getByText("저장 인덱스", { exact: true }).waitFor();
    await page.getByRole("button", { name: "분석 일시 중지", exact: true }).click();
    await page.getByText("일시 중지", { exact: true }).waitFor();
    await page.getByRole("button", { name: "분석 재개", exact: true }).click();
    await page.getByText("인덱스 최신", { exact: true }).waitFor();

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
