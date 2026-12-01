import { language, t } from "/i18n.js";

const ruleTemplates = {
  "Layered Architecture": { id: "layered-architecture", name: "Keep infrastructure behind services", kind: "dependency", from: ["src/ui/**"], deny: ["src/data/**", "src/infra/**"] },
  "UI to Database Restriction": { id: "ui-to-database", name: "UI must go through services", kind: "dependency", from: ["src/ui/**"], deny: ["src/data/**", "src/db/**"], except: [] },
  "Circular Dependency Prevention": { id: "no-cycles", name: "Prevent module cycles", kind: "cycle" },
  "Protected Files": { id: "protected-files", name: "Review edits to public contracts", kind: "protected", paths: ["src/api/public.ts"] },
  "Package Boundary": { id: "package-boundary", name: "Keep UI package out of database internals", kind: "dependency", from: ["packages/ui/**"], deny: ["packages/db/**"] },
  "Test-only Dependency": { id: "test-only-dependency", name: "Keep test helpers out of production", kind: "dependency", from: ["src/**"], deny: ["test/helpers/**"], except: [{ from: "src/**/*.test.ts", to: "test/helpers/**", reason: "Tests may use test helpers." }] },
};

export function analysisViews({ request, render, state, element, group, card, button, list, disclosure, openLocation }) {
  let issueView = "violations";
  let issueOffset = 0;
  let scopeOffset = 0;
  let draft;
  let ruleNotice = "";
  const integer = new Intl.NumberFormat(language);
  const format = (value) => integer.format(value);
  const status = { valid: t("규칙 적용"), invalid: t("설정 오류"), missing: t("설정 없음") };
  const importance = { error: t("오류"), warning: t("경고"), info: t("정보") };
  const names = { dependency: t("의존성"), cycle: t("순환"), protected: t("보호 경로") };
  const pageSize = 12;

  function pager(offset, next, select) {
    if (!offset && next == null) return null;
    const previous = button(t("이전"), () => select(Math.max(0, offset - pageSize)));
    const more = button(t("다음"), () => select(next));
    previous.disabled = offset === 0;
    more.disabled = next == null;
    return group("div", "row", previous, more);
  }

  function violation(issue) {
    const { file, line, column } = issue.location;
    const position = file + (line ? ":" + line + ":" + column : "");
    return group("div", "issue trace-card", group("div", "split",
      element("strong", "wrap", issue.ruleName), element("span", "chip " + issue.severity, importance[issue.severity])),
      element("span", "small muted", names[issue.kind] + " · " + issue.ruleId),
      group("div", "row", element("code", "path", position), line && button(t("근거 코드 보기"), () => openLocation(file, line))),
      issue.target && element("code", "path", "→ " + issue.target),
      issue.path?.length && element("p", "muted wrap", [issue.path[0].file, ...issue.path.map(({ to }) => to)].join(" → ")),
      !issue.path?.length && issue.members?.length && element("p", "muted wrap", issue.members.join(", ")),
      element("p", "small muted", issue.evidence));
  }

  function layers(diagram) {
    const lookup = new Map(diagram.layers.map((item) => [item.id, item.name]));
    if (!lookup.size) return null;
    return card(t("계층 간 의존성"), group("div", "layer-flow", ...diagram.layers.map(({ id, name, files }) => {
      const outgoing = diagram.connections.filter(({ from }) => id === from);
      return group("div", "layer-group", group("div", "layer-node split", element("strong", "", name),
        element("span", "small muted", format(files) + t("개 파일"))),
      ...outgoing.map(({ to, count, violations }) => group("div", "layer-edge" + (violations ? " blocked" : ""),
        element("span", "layer-arrow", "↓"), element("span", "", lookup.get(to)),
        element("span", "small", format(count) + t("개 관계") + (violations ? t(" · 위반 ") + violations + t("개") : "")))));
    })));
  }

  function ruleEditor() {
    const run = (label, operation) => button(label, async (event) => {
      const control = event.currentTarget;
      control.disabled = true;
      try { ruleNotice = ""; await operation(); }
      catch (error) { ruleNotice = error.message; }
      finally { control.disabled = false; }
      await render();
    });
    if (!draft) return group("div", "stack", ruleNotice && element("p", "small muted", ruleNotice),
      run(t("규칙 목록 편집"), async () => { draft = await request("rules_open"); }));
    const editor = element("textarea", "rules-text");
    editor.setAttribute("aria-label", t("아키텍처 규칙 JSON"));
    editor.spellcheck = false;
    editor.rows = 14;
    editor.maxLength = 65_536;
    editor.value = draft.text;
    const preview = draft.preview;
    const save = preview && run(t("검토한 규칙 저장"), async () => {
      const result = await request("rules_save", { text: draft.text, expectation: preview.expectation });
      ruleNotice = t("규칙 저장됨") + (result.backup ? " · .codemind/" + result.backup : "");
      draft = undefined;
    });
    const changes = preview && group("section", "stack", group("div", "columns rules-diff",
      group("div", "stack", element("h3", "", t("변경 전")), element("pre", "output", preview.before ?? t("규칙 파일 없음"))),
      group("div", "stack", element("h3", "", t("변경 후")), element("pre", "output", preview.after))), save);
    editor.addEventListener("input", () => { draft.text = editor.value; draft.preview = undefined; changes?.remove(); });
    const templates = element("select", "");
    templates.setAttribute("aria-label", t("규칙 템플릿"));
    for (const name of Object.keys(ruleTemplates)) templates.append(element("option", "", name));
    return group("section", "stack", editor,
      group("div", "row", templates, run(t("템플릿 추가"), () => {
        const document = JSON.parse(draft.text);
        const template = ruleTemplates[templates.value];
        if (!Array.isArray(document.rules)) throw new Error(t("규칙 배열이 필요합니다."));
        if (document.rules.some(({ id }) => id === template.id)) throw new Error(t("같은 ID의 규칙이 이미 있습니다."));
        document.rules.push({ ...template, enabled: false });
        draft.text = JSON.stringify(document, null, 2) + "\n";
        draft.preview = undefined;
      })),
      element("p", "small muted", t("경로를 수정하고 enabled를 true로 바꾸어 규칙을 활성화하세요. except에서 예외를 정할 수 있습니다.")),
      group("div", "row", run(t("규칙 변경 미리보기"), async () => { draft.preview = await request("rules_preview", { text: draft.text }); }),
        run(t("편집 닫기"), () => { draft = undefined; })),
      ruleNotice && element("p", "error small", ruleNotice), changes);
  }

  async function architecture() {
    const { report, rules } = await request("architecture", { offset: issueOffset, limit: pageSize });
    const options = [["violations", t("현재 위반")], ["added", t("새 위반")], ["existing", t("기존 위반")], ["resolved", t("해결된 위반")]];
    const tabs = group("div", "row", ...options.map(([key, label]) => {
      const control = button(label + " " + report[key].total, () => { issueView = key; issueOffset = 0; void render(); });
      control.setAttribute("aria-pressed", String(issueView === key));
      control.disabled = key !== "violations" && !report.compared;
      return control;
    }));
    const config = report.configuration;
    const source = card(t("프로젝트 규칙"),
      group("div", "row", element("code", "path", config.path), element("span", "chip " + (config.state === "invalid" ? "error" : ""), status[config.state])),
      config.state === "missing" && element("p", "muted", t("프로젝트 루트에 codemind.rules.json을 추가하면 규칙이 적용됩니다.")),
      config.error && element("p", "error", config.error),
      list(rules.map((rule) => disclosure(rule.name,
        element("p", "small muted", rule.id + " · " + names[rule.kind] + " · " +
          (rule.enabled ? importance[rule.severity] : t("비활성"))),
        rule.description && element("p", "wrap", rule.description), element("pre", "output", JSON.stringify(rule, null, 2)))),
      t("적용된 규칙이 없습니다.")), ruleEditor());
    const items = report[issueView];
    const issues = card(t("규칙 위반"), tabs,
      !report.compared && element("p", "muted", t("Change Guardian에서 기준점을 저장하면 신규 위반을 추적할 수 있습니다.")),
      report.policyChanged && element("p", "warning", t("기준점 이후 규칙 파일이 변경되었습니다. 현재 규칙으로 두 상태를 비교했습니다.")),
      list(items.items.map(violation), config.state === "valid" ? t("이 목록에 표시할 위반이 없습니다.") : t("규칙 설정을 확인하세요.")),
      pager(items.offset, items.nextOffset, (offset) => { issueOffset = offset; void render(); }),
      report.exemptionCount > 0 && disclosure(t("적용된 예외 ") + report.exemptionCount, list(report.exemptions.map(({ file, line, target, reason }) =>
        group("div", "trace-card", element("code", "path", file + ":" + line + " → " + target), element("span", "small muted", reason))), "")),
      report.unresolvedCount > 0 && disclosure(t("해석하지 못한 모듈 관계 ") + report.unresolvedCount,
        list(report.unresolved.map(({ file, line, evidence }) => group("div", "trace-card", button(file + ":" + line,
          () => openLocation(file, line)), element("span", "small muted", evidence))), "")));
    return group("div", "stack", layers(report.diagram), group("div", "columns", source, issues));
  }

  async function risks() {
    const result = await request("change_risks", { limit: 12 });
    const basis = { "guardian-baseline": t("Guardian 기준점"), "live-batch": t("최근 파일 감시 배치"), "current-git": t("현재 Git 상태") };
    const heading = group("div", "row", element("span", "chip", basis[result.basis]),
      element("code", "path", result.index.fingerprint.slice(0, 12)));
    const api = card(t("공개 API 변경 ") + result.publicChanges.total, list(result.publicChanges.items.map(({ name, file, line, change }) =>
      group("div", "trace-card", element("strong", "", name + " · " + ({ added: t("추가"), removed: t("제거"), signature: t("선언 시그니처 변경") }[change])),
        element("code", "path", file + ":" + line))), t("비교 범위에서 확인한 공개 API 변경이 없습니다.")),
    disclosure(t("제거된 심볼 ") + result.removedSymbols.total, list(result.removedSymbols.items.map(({ qualifiedName, file }) =>
      element("span", "path", file + " · " + qualifiedName)), t("제거된 심볼이 없습니다."))));
    const changes = result.changedRelations;
    const edges = card(t("관계 변화"), changes ? list(
      [...changes.added.items.map((edge) => [edge, t("추가")]), ...changes.removed.items.map((edge) => [edge, t("제거")])].map(([edge, label]) =>
        group("div", "trace-card", element("strong", "wrap", label + " · " + edge.kind), element("code", "path", edge.from + " → " + edge.to),
          button(t("관련 위치 보기"), () => openLocation(edge.file, edge.line)))), t("관계가 그대로입니다.")) : element("p", "muted", t("비교할 기준점이나 감시 배치가 없습니다.")),
    list(result.referenced.items.map(({ file, total }) => element("span", "path", file + t(" · 참조 모듈 ") + total + t("개"))), t("참조 모듈 4개 이상인 변경 파일이 없습니다.")),
    disclosure(t("새 모듈 순환 ") + result.newCycles.total, list(result.newCycles.items.map(({ files }) => element("span", "path", files.join(" → "))), t("새 순환이 없습니다."))));
    const validation = result.validation;
    return group("div", "stack", heading, group("div", "columns", api, edges),
      group("div", "columns", card(t("아키텍처 검토 ") + result.architecture.issues.total,
        list(result.architecture.issues.items.map(violation), t("표시할 규칙 위반이 없습니다."))), card(t("검증 근거"),
        validation && element("p", validation.current ? "muted" : "warning", (validation.current ? t("현 코드") : t("이전 코드")) +
          t(" · 타입 오류 ") + validation.typeErrors + t("개") + (validation.testsRun ? t(" · 테스트 종료 코드 ") + validation.testExit : t(" · 미실행"))),
        list(result.unverified.map((text) => element("span", "muted", text)), t("표시할 추가 검토 항목이 없습니다.")))),
      result.recordsToReview.total > 0 && card(t("현재 코드와 대조할 기록 ") + result.recordsToReview.total,
        list(result.recordsToReview.items.map(({ kind, title, files }) => group("div", "trace-card",
          element("strong", "", (kind === "task" ? t("작업 · ") : t("기억 · ")) + title), element("span", "path", files.join(" · ")))), "")));
  }

  async function performance() {
    const snapshot = await request("performance", { offset: scopeOffset, limit: pageSize });
    const metric = snapshot.metrics;
    const measure = (label, value) => group("div", "panel metric", element("span", "", label), element("strong", "", value));
    return group("div", "stack",
      metric && group("div", "grid-metrics", measure(t("최근 갱신"), format(metric.durationMs) + " ms"),
        measure(t("저장 인덱스"), format(metric.bytes) + " B"), measure(t("관측 RSS"), format(metric.rssMiB) + " MiB"),
        measure(t("재추출 파일"), format(metric.reanalyzedFiles) + " / " + format(metric.indexedFiles))),
      metric && card(t("인덱스 상태"), group("div", "row", element("span", "chip",
        { full: t("전체 분석"), incremental: t("증분 분석"), cache: t("저장 인덱스 재사용") }[metric.mode]),
        element("span", "small muted", t("캐시 ") + metric.cache + t(" · 리비전 ") + snapshot.index.revision)),
        element("p", "", format(metric.packages) + t("개 패키지 · ") + format(metric.configs) + t("개 구성 · ") +
          format(metric.symbols) + t("개 심볼 · ") + format(metric.relations) + t("개 관계")),
        element("p", "muted", "TypeScript " + snapshot.languages.typescript + t("개 · JavaScript ") + snapshot.languages.javascript + t("개"))),
      group("div", "columns", card(t("컴파일러 구성 ") + snapshot.configs.total,
        list(snapshot.configs.items.map(({ id, roots, references, allowJs }) => group("div", "trace-card",
          element("code", "path", id), element("span", "small muted", roots + t("개 루트 · 참조 ") + references + t("개") + (allowJs ? t(" · JS 포함") : "")))),
        t("설정이 없습니다.")), list(snapshot.notes.map((note) => element("p", "warning", note)), "")),
        card(t("분석 범위 밖 ") + snapshot.outsideScope.total,
          list(snapshot.outsideScope.items.map((file) => element("code", "path", file)), t("코드 인벤토리에서 제외된 파일이 없습니다.")),
          pager(scopeOffset, snapshot.outsideScope.nextOffset ?? snapshot.configs.nextOffset,
            (offset) => { scopeOffset = offset; void render(); }))));
  }

  async function packages() {
    const data = await request("packages", { limit: 30 });
    return card(t("워크스페이스 패키지 ") + data.packages.total,
      list(data.packages.items.map(({ name, directory, files, configs }) => disclosure(name + " · " + format(files) + t("개 파일"),
        element("code", "path", directory), list(configs.map((config) => element("code", "path", config)), t("이 디렉터리에서 발견한 설정이 없습니다.")))),
      t("표시할 패키지가 없습니다.")),
      disclosure(t("패키지 간 연결 ") + data.connections.total, list(data.connections.items.map(({ from, to, count, file, line }) =>
        group("div", "trace-card", element("strong", "wrap", from + " → " + to + " · " + count + t("개")),
          button(t("근거 코드 보기"), () => openLocation(file, line)))), t("확인된 패키지 간 연결이 없습니다."))));
  }

  return { architecture, risks, performance, packages };
}
