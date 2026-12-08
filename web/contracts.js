import { language, workspaceMode } from "/i18n.js";
import { templates, templateChecks } from "/contract-draft.js";

const text = (en, ko) => language === "ko" ? ko : en;
const stages = {
  draft: ["Draft", "초안"], approved: ["Approved", "승인됨"], active: ["Active", "진행 중"],
  "pending-verification": ["Pending verification", "검증 대기"], violated: ["Violated", "위반"],
  "review-required": ["Review required", "검토 필요"], verified: ["Verified", "검증 완료"],
  accepted: ["Accepted", "최종 수용"], "revision-requested": ["Revision requested", "재수정 요청"],
  cancelled: ["Cancelled", "취소"], stale: ["Stale", "재검증 필요"], passed: ["Passed", "통과"],
  failed: ["Failed", "실패"], unverified: ["Unverified", "미검증"],
  "manual-review": ["Manual review required", "수동 검토 필요"], inconclusive: ["Inconclusive", "판단 보류"],
  "not-applicable": ["Not applicable", "해당 없음"],
};
const displayStage = (value) => text(...(stages[value] ?? [value, value]));
const targetKinds = { file: ["File", "파일"], directory: ["Directory", "디렉터리"],
  glob: ["Path glob", "경로 패턴"], package: ["Package", "패키지"], symbol: ["Indexed symbol ID", "인덱스 심볼 ID"] };
const checks = {
  file: ["File integrity", "파일 무결성"], api: ["API compatibility", "API 호환성"], diagnostics: ["TypeScript diagnostics", "TypeScript 진단"],
  architecture: ["Architecture policy", "코드 구조 규칙"], tests: ["Node tests", "Node 테스트"], manual: ["Manual review", "수동 검토"],
};
const requirement = (title, check) => ({ title, required: true, check });
const diagnostics = () => requirement(text("No new TypeScript errors", "새 TypeScript 오류 없음"), { kind: "diagnostics", rule: "no-new" });
const manual = (title) => requirement(title, { kind: "manual" });
const modes = {
  unrestricted: ["Unrestricted", "제한 없음"], restricted: ["Restricted", "선택한 대상만 수정"], "read-only": ["Read-only", "읽기 전용"],
};
const reasons = {
  mentioned: ["Mentioned in your request", "요청에서 경로 확인"], search: ["Path matches your search", "경로 검색 일치"],
  "ui-path": ["Name suggests UI; review its role", "이름을 기준으로 한 UI 후보 · 역할 확인 필요"],
  "previous-protection": ["Protected in a previous approved contract", "이전에 승인한 계약의 보호 대상"],
  "structure-rule": ["Matches a protected path in the active rules", "현재 코드 구조 규칙의 보호 경로와 일치"],
  "resolved-dependency": ["Compiler-resolved dependency", "컴파일러가 확인한 의존 관계"],
  "workspace-test": ["Execution is allowed in project settings", "프로젝트 설정에서 실행 허용"],
  "test-name": ["Test name matches a selected file", "선택한 파일과 테스트 이름 일치"],
};
const blank = (taskId = null) => ({ title: "", request: "", goal: "", assignee: "codex", taskId,
  scope: { mode: workspaceMode === "simple" ? "restricted" : "unrestricted", targets: [] }, protected: [], requirements: [diagnostics()] });
const split = (value) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
const defaults = {
  file: { kind: "file", path: "", rule: "exists" }, api: { kind: "api", symbols: [], rule: "public-api" },
  diagnostics: { kind: "diagnostics", rule: "no-new" }, architecture: { kind: "architecture", rule: "no-new" },
  tests: { kind: "tests", files: [] }, manual: { kind: "manual" },
};

export function contractViews({ request, render, navigate, state, element, group, card, button, list, disclosure, openLocation, openArena,
  openVerification, openVerificationDiff }) {
  let selected = "", taskFilter, taskHint, form, preview, approval, reviewReport, selectedEvidence, exportPacket, historyOpen = false, pending = false;
  let lastFresh;
  const change = () => {
    preview = null; approval = null;
    document.querySelector("#contract-draft-preview")?.remove();
  };
  const clearSelection = () => { form = null; change(); reviewReport = null; selectedEvidence = null; exportPacket = null; historyOpen = false; };
  const reliable = (node) => { node.setAttribute("aria-live", "polite"); return node; };
  const status = (value) => element("span", "chip " +
    (["passed", "verified", "accepted"].includes(value) ? "success" : ["failed", "violated"].includes(value) ? "error" :
      ["unverified", "manual-review", "inconclusive", "stale", "review-required"].includes(value) ? "warning" : ""), displayStage(value));
  const ctl = (label, operation, cls, afterRender) => {
    const node = button(label, async () => {
      if (pending) return;
      pending = true;
      for (const action of document.querySelectorAll("button[data-contract-action]")) action.disabled = true;
      state.message = "";
      try { await operation(); }
      catch (error) { state.message = error.message; }
      finally { pending = false; await render(); afterRender?.(); }
    }, cls);
    node.dataset.contractAction = "true";
    node.disabled = pending;
    return node;
  };

  function field(label, value, update, long = false) {
    const node = element(long ? "textarea" : "input");
    if (long) node.rows = 3;
    node.value = value ?? "";
    node.setAttribute("aria-label", label);
    node.addEventListener("input", () => update(node.value));
    return group("label", "field", element("span", "kicker", label), node);
  }
  function choices(label, values, current, update) {
    const node = element("select");
    node.setAttribute("aria-label", label);
    for (const [id, name] of values) {
      const option = element("option", "", name);
      option.value = id;
      node.append(option);
    }
    node.value = current;
    node.addEventListener("change", () => update(node.value));
    return group("label", "field", element("span", "kicker", label), node);
  }
  const localized = (values) => Object.entries(values).map(([id, pair]) => [id, text(...pair)]);
  const update = (target, key, value, redraw = false) => { target[key] = value; change(); if (redraw) void render(); };
  const noteBox = (message) => element("p", "small muted", message);
  const labelTarget = ({ kind, value, check }) => text(...targetKinds[kind]) + " · " + value + (check ? " · " + check : "");

  function boundaryEditor(title, entries, protectedScope = false) {
    return card(title, ...entries.map((target, index) => group("div", "contract-target",
      choices(text("Target type", "대상 유형"), localized(targetKinds), target.kind, (kind) => {
        entries[index] = { kind, value: "" };
        change(); void render();
      }),
      field(text(...targetKinds[target.kind]), target.value, (value) => update(target, "value", value)),
      protectedScope && target.kind === "symbol" && choices(text("Compare", "비교"), [["content", text("Contents", "내용")], ["signature", text("Signature", "시그니처")], ["public-api", text("Public API", "공개 API")]],
        target.check ?? "content", (value) => update(target, "check", value)),
      button(text("Remove target", "대상 삭제"), () => { entries.splice(index, 1); change(); void render(); }))),
    button(text("Add target", "대상 추가"), () => { entries.push({ kind: "file", value: "" }); change(); void render(); }));
  }

  function requirementEditor(entry, index, data) {
    const check = entry.check;
    const control = choices(text("Check type", "검증 유형"), localized(checks), check.kind, (kind) => update(entry, "check", structuredClone(defaults[kind]), true));
    const rule = (values) => choices(text("Check", "검증 항목"), values, check.rule, (value) => update(check, "rule", value, true));
    const required = element("input");
    required.type = "checkbox";
    required.checked = entry.required;
    required.addEventListener("change", () => update(entry, "required", required.checked));
    let fields = [];
    if (check.kind === "file") fields = [rule([["exists", text("Exists", "파일 있음")], ["unchanged", text("Hash unchanged", "내용이 동일함")], ["absent", text("Absent", "파일 없음")]]),
      field(text("Project-relative path", "프로젝트 상대 경로"), check.path, (value) => update(check, "path", value))];
    if (check.kind === "api") fields = [rule([["public-api", text("Public declaration unchanged", "공개 선언 유지")], ["signature", text("Selected signature unchanged", "선택한 시그니처 유지")]]),
      field(text("Symbol IDs, one per line", "심볼 ID, 한 줄에 하나"), check.symbols.join("\n"), (value) => update(check, "symbols", split(value)), true)];
    if (check.kind === "diagnostics") fields = [rule([["no-new", text("No new errors", "새 오류 없음")], ["resolved", text("Resolve specified error", "지정한 오류 해결")]]),
      field(text("TS diagnostic code", "TS 진단 코드"), check.code, (value) => update(check, "code", value ? Number(value) : undefined)),
      field(text("Project-relative path", "프로젝트 상대 경로"), check.file, (value) => update(check, "file", value || undefined))];
    if (check.kind === "architecture") fields = [rule([["no-new", text("No new violations", "새 위반 없음")], ["resolved", text("Resolve specified finding", "지정한 위반 해결")], ["no-new-cycles", text("No new static cycles", "새 정적 순환 의존성 없음")]]),
      field(text("Rule ID", "규칙 ID"), check.ruleId, (value) => update(check, "ruleId", value || undefined)),
      check.rule === "resolved" && field(text("Finding ID", "위반 ID"), check.violationId, (value) => update(check, "violationId", value || undefined))];
    if (check.kind === "tests") fields = data.approved.length ? data.approved.map((file) => {
      const input = element("input");
      input.type = "checkbox";
      input.checked = check.files.includes(file);
      input.addEventListener("change", () => update(check, "files", input.checked ? [...check.files, file] : check.files.filter((item) => item !== file)));
      return group("label", "row", input, element("code", "path", file));
    }) : [noteBox(text("Authorize Node test files in the workspace analysis settings.", "워크스페이스 분석 범위에서 실행 가능한 Node 테스트 파일을 설정하세요."))];
    return group("div", "contract-requirement stack", control,
      field(text("Requirement title", "조건 제목"), entry.title, (value) => update(entry, "title", value)),
      field(text("Description", "설명"), entry.description, (value) => update(entry, "description", value || undefined)),
      group("label", "row", required, text("Required", "필수")), ...fields,
      button(text("Remove criterion", "조건 삭제"), () => { form.spec.requirements.splice(index, 1); change(); void render(); }));
  }

  function begin(taskId = null, spec = null, from) {
    clearSelection();
    form = { spec: structuredClone(spec ?? blank(taskId)), from, template: "", search: "", candidates: null, openSections: new Set() };
  }

  async function loadCandidates(draft) {
    const { spec, template, search } = draft;
    const input = { template: templates[template] ? template : undefined, request: spec.request, query: search,
      files: spec.scope.targets.filter(({ kind }) => kind === "file").map(({ value }) => value) };
    const result = await request("contract_suggestions", { input });
    if (form === draft && spec.request === input.request && draft.search === search && draft.template === template) {
      draft.candidates = result;
    }
  }

  function addTarget(entries, target, limit) {
    if (entries.some(({ kind, value }) => kind === target.kind && value === target.value)) return;
    if (entries.length >= limit) throw new Error(text("The draft reached its target limit.", "초안에 추가할 수 있는 대상 수에 도달했습니다."));
    entries.push(target);
    change();
  }

  function projectCandidates(draft) {
    const { candidates, spec } = draft;
    const candidateDetails = (key, label, ...content) => {
      const panel = disclosure(label, ...content);
      panel.open = draft.openSections.has(key);
      // Record the summary action before an in-flight dashboard refresh can replace the disclosure.
      panel.querySelector("summary").addEventListener("click", () => {
        if (panel.open) draft.openSections.delete(key);
        else draft.openSections.add(key);
      });
      return panel;
    };
    const suggestion = ({ path, indexed, reasons: basis, related, rules }, ...actions) => group("div", "stack trace-card",
      element("code", "path", path),
      noteBox([indexed ? text("Indexed file", "분석한 파일") : text("Existing file", "실제로 존재하는 파일"),
        ...basis.map((key) => text(...reasons[key])),
        ...related, ...rules].join(" · ")),
      group("div", "row", ...actions));
    const addProtected = (target) => ctl(text("Protect file", "파일 보호"), () => addTarget(spec.protected, target, 20));
    const addTest = ({ path, runnable }) => {
      if (spec.requirements.some(({ check, description }) => check.kind === "tests" && check.files.includes(path) ||
          check.kind === "manual" && description === path)) return;
      if (spec.requirements.length >= 16) throw new Error(text("The draft reached its check limit.", "완료 조건을 추가할 수 있는 한도에 도달했습니다."));
      const entry = runnable ? requirement(text("Run selected regression test", "선택한 회귀 테스트 실행"), { kind: "tests", files: [path] }) :
        { ...manual(text("Confirm behavior with the project test runner", "프로젝트 테스트 실행기로 동작 확인")), description: path };
      spec.requirements.push(entry);
      change();
    };
    return card(text("Project candidates", "프로젝트 파일 후보"),
      noteBox(text("Search existing files or look up paths in the original request. Select each path yourself. Review any scope limits and test relevance.",
        "실제 파일을 검색하거나 요청에 적은 경로를 찾아보세요. 대상은 직접 선택하고 분석 범위와 테스트 관련성을 확인하세요.")),
      group("div", "row", field(text("File name or path", "파일 이름 또는 경로"), draft.search, (value) => { draft.search = value; }),
        ctl(text("Find project candidates", "프로젝트 후보 찾기"), () => loadCandidates(draft))),
      candidates && group("div", "stack smart-candidate-results",
        element("h3", "", text("Paths to review", "검토할 파일")),
        list(candidates.allowed.map((entry) => {
          const target = { kind: "file", value: entry.path };
          const included = spec.scope.targets.some(({ kind, value }) => kind === "file" && value === entry.path);
          const allow = spec.scope.mode !== "read-only" && !included && ctl(text("Allow file", "파일 수정 허용"), async () => {
            addTarget(spec.scope.targets, target, 16);
            spec.scope.mode = "restricted";
            await loadCandidates(draft);
          }, "primary");
          return suggestion(entry, allow, included && element("span", "chip", text("Selected", "선택됨")), addProtected(target));
        }), text("No existing path matched. Check the spelling and project scope, or enter a target in the editor.",
          "일치하는 파일이 없습니다. 경로와 분석 범위를 확인하거나 편집기에 대상을 입력하세요.")),
        (candidates.protected.length > 0 || candidates.symbols.length > 0) && candidateDetails("protection", text("Protection candidates", "보호 후보"),
          list(candidates.protected.map((entry) => suggestion(entry, addProtected({ kind: "file", value: entry.path }))), ""),
          list(candidates.symbols.map(({ id, name, file, line }) => group("div", "trace-card",
            element("strong", "", name), element("code", "path", file + ":" + line),
            noteBox(text("Exported declaration in a selected or directly related file", "선택한 파일 또는 직접 연결된 파일의 공개 선언")),
            ctl(text("Protect public API", "공개 API 보호"), () => addTarget(spec.protected, { kind: "symbol", value: id, check: "public-api" }, 20)))), "")),
        candidates.tests.length > 0 && candidateDetails("tests", text("Test candidates", "테스트 후보"),
          noteBox(text("A matching path does not establish behavior coverage. Authorize each run separately during verification.",
            "파일 후보를 찾은 상태입니다. 확인할 동작을 검토하고 테스트 실행은 검증 단계에서 별도로 승인하세요.")),
          list(candidates.tests.map((entry) => suggestion(entry, ctl(entry.runnable ? text("Add test check", "테스트 조건 추가") :
            text("Add manual check", "수동 검토 조건 추가"), () => addTest(entry)))), ""))));
  }

  function builder(data) {
    const { spec, from } = form;
    const draft = form;
    const selectedTemplate = templates[draft.template];
    const readOnly = spec.scope.mode === "read-only";
    const validScope = spec.scope.mode !== "restricted" || spec.scope.targets.length > 0;
    const previewPanel = preview && card(text("Review draft", "초안 검토"), element("p", "", preview.spec.title),
      noteBox(text("Approved rules will be tied to the current project and revision.", "승인한 조건은 현재 프로젝트 및 리비전에 연결됩니다.")),
      list(preview.warnings.map((line) => element("span", "warning", line)), ""),
      element("code", "path", preview.fingerprint),
      ctl(text("Save draft", "초안 저장"), async () => {
        const result = await request("contract_save", { spec: preview.spec, from });
        selected = result.id; clearSelection();
      }, "primary"));
    if (previewPanel) previewPanel.id = "contract-draft-preview";
    return group("div", "stack",
      card(from ? text("New revision draft", "새 리비전 초안") : text("New change contract", "새 변경 계약"),
        field(text("Contract title", "계약 제목"), spec.title, (value) => update(spec, "title", value)),
        field(text("Original request", "최초 사용자 요청"), spec.request, (value) => {
          draft.candidates = null;
          document.querySelector(".smart-candidate-results")?.remove();
          update(spec, "request", value);
        }, true),
        noteBox(text("Paste the original prompt here. Review its goal, protected files and completion checks yourself. The text is saved with the draft.",
          "AI에게 보낼 요청 원문을 붙여넣을 수 있습니다. 목표, 보호 대상과 완료 조건을 확인하세요. 원문은 초안에 함께 저장합니다.")),
        field(text("Change goal", "변경 목표"), spec.goal, (value) => update(spec, "goal", value), true),
        choices(text("Assigned to", "담당 에이전트"), [["codex", "Codex"], ["claude-code", "Claude Code"], ["antigravity", "Antigravity"], ["human", text("User", "사용자")]],
          spec.assignee, (value) => update(spec, "assignee", value)),
        spec.taskId && element("code", "path", text("Linked task ", "연결 작업 ") + spec.taskId),
        choices(text("Starter template", "계약 템플릿"), [["", text("Select template", "템플릿 선택")],
          ...Object.entries(templates).map(([key, { title }]) => [key, text(...title)]),
          ...(workspaceMode === "expert" ? [["performance", text("Performance optimization", "성능 최적화")]] : [])],
          draft.template, (value) => { draft.template = value; change(); void render(); }),
        selectedTemplate && noteBox(text(...selectedTemplate.scope)),
        draft.template && ctl(text("Apply draft template", "초안 템플릿 적용"), async () => {
          spec.requirements = selectedTemplate ? templateChecks(draft.template, text) :
            [...templateChecks("refactor", text).slice(0, 2), manual(text("Review the approved benchmark", "승인된 벤치마크 결과 확인"))];
          if (draft.template === "security") spec.scope = { mode: "read-only", targets: [] };
          change();
          await loadCandidates(draft);
        }),
        draft.template && noteBox(text("Applying the template replaces the draft checks. Review them before saving and approving the contract.",
          "템플릿을 적용하면 초안의 완료 조건이 바뀝니다. 저장하고 승인하기 전에 내용을 확인하세요."))),
      projectCandidates(draft),
      card(text("Change scope", "변경 범위"), choices(text("Scope mode", "범위 모드"), localized(modes),
        spec.scope.mode, (mode) => {
          if (mode !== "restricted") spec.scope.targets = [];
          update(spec.scope, "mode", mode, true);
        }), noteBox(readOnly ? text("Any observed edit is outside this contract's scope.", "관측된 수정은 이 계약의 허용 범위 밖으로 표시됩니다.") :
          text("Protected targets take priority when paths overlap.", "범위가 겹치면 보호 대상을 우선 적용합니다."))),
      spec.scope.mode === "restricted" && boundaryEditor(text("Allowed targets", "수정 허용 범위"), spec.scope.targets),
      boundaryEditor(text("Protected targets", "보호 대상 파일과 심볼"), spec.protected, true),
      card(text("Acceptance criteria", "완료 조건"), ...spec.requirements.map((entry, index) => requirementEditor(entry, index, data)),
        button(text("Add criterion", "조건 추가"), () => { spec.requirements.push(manual("")); change(); void render(); })),
      group("div", "row", ctl(text("Preview contract", "계약 미리보기"), async () => {
        if (!validScope) throw new Error(text("Select a file or explicitly change the allowed scope.", "수정 허용 파일을 선택하거나 범위 모드를 직접 바꾸세요."));
        preview = await request("contract_preview", { spec });
      }, "primary"), button(text("Close draft editor", "편집 닫기"), () => { clearSelection(); void render(); })), previewPanel);
  }

  const expected = ({ id, version, revision }) => ({ id, version, revision });
  const detail = (id, section, extra = {}) => request("contract_detail", { input: { id, section, ...extra } });
  const decide = (contract, action, extra = {}) => request("contract_decision", { input: { ...expected(contract), action, ...extra } });
  const freshLabel = (report) => report.fresh ? text("Current evidence", "현재 근거") : text("Previous evidence", "이전 근거");
  async function allEvidence(id, reportId) {
    const evidence = [];
    let offset = 0;
    do {
      const page = await detail(id, "evidence", { reportId, offset, limit: 30 });
      evidence.push(...page.evidence.items);
      offset = page.evidence.nextOffset;
    } while (offset !== null && evidence.length < 250);
    return evidence;
  }
  function exportReport(contract, report, items) {
    const data = { title: contract.spec.title, contractId: contract.id, revision: report.contractRevision, scope: contract.scope,
      fingerprint: report.fingerprint, status: report.outcome, recordedOutcome: report.recordedOutcome,
      fresh: report.fresh, changed: report.changes, changedTotal: report.changedTotal, requirements: report.results,
      evidence: items.map(({ id, requirementId, origin, kind, method, status, paths, symbol, line, column, summary }) =>
        ({ id, requirementId, origin, kind, method, status, paths, symbol, line, column, summary: origin === "observed" ? summary : undefined })),
      disposition: contract.accepted && { at: contract.accepted.at, reportId: contract.accepted.reportId, exception: contract.accepted.exception } };
    const markdown = ["# Change Contract", "", data.title, "", "Revision " + data.revision + " · " + data.status,
      "", "Fingerprint " + (data.fingerprint ?? "unavailable"), "", "## Changes", "",
      ...data.changed.map(({ path, from, grade }) => "- " + grade + " · " + (from ? from + " → " : "") + path),
      "", "## Requirements", "", ...data.requirements.map(({ title, status, summary }) => "- " + status + " · " + title + " · " + summary),
      "", "## Evidence", "", ...data.evidence.map(({ id, origin, kind, paths }) => "- " + id + " · " + origin + " · " + kind + " · " + paths.join(", ")),
      "", "## User disposition", "", data.disposition ? (data.disposition.exception ? "Accepted with exception" : "Accepted") : "Awaiting decision",
    ].join("\n");
    return { json: JSON.stringify(data, null, 2), md: markdown };
  }
  function download(contents, format, id) {
    const url = URL.createObjectURL(new Blob([contents], { type: format === "json" ? "application/json" : "text/markdown" }));
    const link = element("a");
    link.href = url;
    link.download = "codemind-contract-" + id.slice(0, 8) + "." + format;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function findings(contract, report, data) {
    const active = ["active", "revision-requested", "pending-verification"].includes(contract.status);
    const panel = card(text("Validation results", "검증 결과"),
      group("div", "row", status(report.outcome), noteBox(freshLabel(report)), element("code", "path", (report.fingerprint ?? "").slice(0, 16))),
      !report.fresh && noteBox(text("Run validation against the current source and approved revision before accepting.", "수용 전 현재 소스와 승인 리비전으로 다시 검증하세요.")),
      ...report.results.map((row) => {
        let note = "";
        const manualCondition = contract.spec.requirements.some(({ id, check }) => id === row.id && check.kind === "manual");
        const review = (assessment) => request("contract_review", { input: { ...expected(contract), reportId: report.id,
          requirementId: row.id, assessment, note } });
        return group("div", "contract-finding stack",
          group("div", "contract-result-row", group("div", "contract-result-text", element("strong", "", row.title), noteBox(row.summary)),
            group("div", "row", status(row.status), row.evidenceIds.length > 0 && ctl(text("Review evidence", "검증 근거 보기"), async () => {
              selectedEvidence = (await allEvidence(contract.id, report.id)).filter(({ id }) => row.evidenceIds.includes(id));
            }, "", () => document.querySelector("#contract-evidence")?.scrollIntoView({ block: "start" })))),
          data.desktop && active && report.fresh && manualCondition && disclosure(text("Record user review", "사용자 판단 기록"),
            field(text("Review note", "검토 메모"), "", (value) => note = value),
            group("div", "row", ctl(text("Mark passed", "통과 기록"), async () => { await review("passed"); }),
              ctl(text("Mark failed", "실패 기록"), async () => { await review("failed"); }))));
      }),
      disclosure(text("Changed paths", "실제 변경 경로") + " · " + report.changedTotal,
        list(report.changes.map(({ path, from, kind, grade, reason }) => group("div", "trace-card",
          element("code", "path", (from ? from + " → " : "") + path),
          noteBox(kind + " · " + grade + " · " + reason))), text("No observed changes.", "관측된 변경 없음")),
        report.changedTotal > report.changes.length && noteBox(text("Showing the first 200 changes.", "변경 경로는 처음 200개를 표시합니다."))),
      report.coverage.gapCount > 0 && disclosure(text("Coverage gaps", "확인하지 못한 범위") + " · " + report.coverage.gapCount,
        list(report.coverage.gaps.map(({ path, reason }) => element("code", "path", path + " · " + reason)), "")),
      ctl(text("Preview export", "내보내기 미리보기"), async () => {
        exportPacket = exportReport(contract, report, await allEvidence(contract.id, report.id));
      }), data.desktop && report.fresh && button(text("Review in Arena", "Arena에서 검토"), () => openArena(contract.id, contract.revision)),
      data.desktop && button(text("Open Unified Verification", "통합 검증 열기"), () => openVerification(contract.id)));
    panel.id = "contract-validation-results";
    return panel;
  }

  function evidencePanel(items, contract, validation, desktop) {
    const paths = new Set(items.flatMap((item) => item.paths));
    const relatedChanges = desktop ? validation?.changes.filter(({ path, from }) => paths.has(path) || paths.has(from)) ?? [] : [];
    const panel = card(text("Evidence", "근거"),
      ...relatedChanges.map(({ path, from }) => button(text("View verified diff", "검증 변경 비교") + " · " + path,
        () => openVerificationDiff(contract.id, path, validation.id,
          items.find((item) => item.paths.includes(path) || item.paths.includes(from))?.requirementId))),
      ...items.map((item) => group("div", "contract-finding stack",
      group("div", "split", element("strong", "", item.kind), status(item.status)),
      noteBox(item.summary), element("code", "path", item.id + " · " + item.origin),
      ...item.paths.map((path) => group("div", "row", element("code", "path", path + (item.line ? ":" + item.line : "")),
        item.line && path === item.paths[0] && button(text("Open source", "원본 위치 보기"), () => openLocation(path, item.line)))),
      item.details && disclosure(text("Observed details", "관측 세부"), element("pre", "output", JSON.stringify(item.details, null, 2))),
      ...(item.limitations ?? []).map(noteBox))),
    button(text("Close evidence", "근거 닫기"), () => { selectedEvidence = null; void render(); }));
    panel.id = "contract-evidence";
    return panel;
  }

  function demoPanel(data, contract) {
    if (!data.demo || !data.desktop) return null;
    const scenarios = [["normal", "Apply allowed UI change", "허용 UI 변경 적용"], ["outside", "Apply out-of-scope change", "범위 밖 변경 적용"],
      ["protected", "Change protected pricing", "보호된 계산 변경"], ["architecture", "Introduce architecture violation", "아키텍처 위반 적용"],
      ["repair", "Repair demo changes", "데모 위반 해결"]];
    const apply = (step, name) => ctl(name, async () => {
      const result = await request("contract_demo", { step });
      if (result.spec) begin(null, result.spec);
      else state.message = text("The scripted demo edit was applied. Run validation to review it.", "데모 편집을 적용했습니다. 검증을 실행해 결과를 확인하세요.");
      selectedEvidence = null;
      exportPacket = null;
    });
    return card(text("Inventory contract demo", "인벤토리 계약 데모"),
      noteBox(text("Scripted edits in this demo copy. Capture a baseline, then run validation after each example.",
        "이 데모 사본에는 준비된 편집을 적용합니다. 기준점을 저장하고 예제마다 다시 검증하세요.")),
      apply("prepare", text("Prepare contract demo", "계약 데모 준비")),
      contract?.baseline && group("div", "row", ...scenarios.map(([key, en, ko]) => apply(key, text(en, ko)))));
  }

  async function changeContract() {
    const data = await request("contract_list", { taskId: taskFilter });
    const selection = group("div", "contract-toolbar row",
      data.items.length > 0 && choices(text("Select contract", "계약 선택"), [["", text("Choose a contract", "계약을 선택하세요")],
        ...data.items.map((row) => [row.id, row.title + " · " + displayStage(row.status)])], selected, (value) => {
        selected = value; clearSelection(); void render();
      }),
      data.desktop && button(text("New contract", "새 계약"), () => { begin(taskFilter ?? null); void render(); }, "primary"),
      taskFilter && button(text("Show all contracts", "모든 계약 보기"), () => { taskFilter = undefined; taskHint = undefined; selected = ""; clearSelection(); void render(); }));
    if (form) return group("div", "stack", selection, builder(data));
    if (!selected || !data.items.some(({ id }) => id === selected)) {
      return group("div", "stack", selection, demoPanel(data), card(text("Change contracts", "변경 계약"),
        noteBox(data.desktop ? text("Create or select a contract to review its boundaries and evidence.", "계약을 생성하거나 선택해 변경 경계와 근거를 확인하세요.") :
          text("Use CodeMind Desktop to manage approvals and execute tests.", "CodeMind 데스크톱에서 승인과 테스트 실행을 관리하세요."))));
    }
    const shown = await detail(selected, "validation", { reportId: reviewReport ?? undefined });
    const { contract, validation } = shown;
    lastFresh = validation?.fresh;
    const editable = data.desktop && contract.scopeMatches;
    const active = ["active", "pending-verification", "revision-requested"].includes(contract.status);
    const testFiles = [...new Set(contract.spec.requirements.flatMap(({ check }) => check.kind === "tests" ? check.files : []))];
    let exceptionNote = "";
    const determine = (label, action, extra) => ctl(label, async () => { await decide(contract, action, typeof extra === "function" ? extra() : extra); });
    const verify = (runTests) => async () => {
      await request("contract_validate", { input: expected(contract), runTests });
      selectedEvidence = null; exportPacket = null; reviewReport = null;
    };
    const history = historyOpen && await detail(selected, "history");
    return group("div", "stack", selection, demoPanel(data, contract),
      card(contract.spec.title, group("div", "row", status(contract.status), validation && status(validation.outcome), element("span", "chip", text("Revision ", "리비전 ") + contract.revision),
        element("span", "chip", contract.spec.assignee), contract.spec.taskId && element("code", "path", contract.spec.taskId)),
        element("p", "preline", contract.spec.goal), disclosure(text("Original request", "최초 요청"), element("p", "preline", contract.spec.request)),
        !contract.scopeMatches && noteBox(text("This contract belongs to another analysis scope.", "다른 분석 범위에서 승인된 계약입니다.")),
        contract.baseline && group("div", "stack", noteBox(text("Approved baseline", "승인 기준점") + " · " + contract.baseline.capturedAt),
          element("code", "path", contract.baseline.fingerprint), noteBox((contract.baseline.branch ?? "Git unavailable") + " · " +
            (contract.baseline.commit ?? "—") + " · " + contract.baseline.files + text(" file hashes", "개 파일 해시"))),
        contract.accepted && noteBox(contract.accepted.exception ?
          text("The user accepted an exception. Observed failures remain in the report.", "사용자가 예외를 수용했습니다. 관측된 실패는 보고서에 남습니다.") :
          text("The user accepted the verified report.", "사용자가 검증 보고서를 수용했습니다.")),
        group("div", "row",
          data.desktop && button(text("Create new revision", "새 리비전 작성"), () => { begin(null, contract.spec, expected(contract)); void render(); }),
          editable && contract.status === "draft" && ctl(text("Preview approval", "승인 미리보기"), async () => {
            approval = await request("contract_preview", { spec: contract.spec });
          }),
          editable && contract.status === "approved" && determine(text("Activate contract", "계약 활성화"), "activate"),
          editable && active && ctl(text("Validate contract", "계약 검증"), verify(false), "primary"),
          editable && active && determine(text("Request revision", "재수정 요청"), "request-revision"),
          editable && !["accepted", "cancelled"].includes(contract.status) && determine(text("Cancel contract", "계약 취소"), "cancel")),
        editable && active && testFiles.length > 0 && group("div", "stack",
          noteBox(text("Approve execution of these project test files:", "다음 프로젝트 테스트 파일 실행을 승인할 수 있습니다.")),
          element("pre", "output", ["node", "--test", ...testFiles].map((arg) => arg.includes(" ") ? JSON.stringify(arg) : arg).join(" ")),
          group("div", "row", ctl(text("Approve and run contract tests", "계약 테스트 실행 승인"), verify(true)))),
        approval && group("div", "stack", noteBox(text("Record the displayed project fingerprint as this revision's baseline.", "표시된 프로젝트 지문을 이 리비전의 기준점으로 승인합니다.")),
          ...approval.warnings.map(noteBox), element("code", "path", approval.fingerprint),
          ctl(text("Approve baseline", "기준점 승인"), async () => {
            await request("contract_approve", { input: expected(contract), fingerprint: approval.fingerprint }); approval = null;
          }, "primary"))),
      group("div", "columns",
        card(text("Allowed scope", "수정 허용 범위"), noteBox(text(...modes[contract.spec.scope.mode])), list(contract.spec.scope.targets.map((target) => element("code", "path", labelTarget(target))), "")),
        card(text("Protected boundaries", "보호 대상 파일과 심볼"), list(contract.spec.protected.map((target) => element("code", "path", labelTarget(target))), text("No protected targets.", "보호 대상 없음")))),
      !validation && card(text("Acceptance criteria", "완료 조건"), list(contract.spec.requirements.map((row) => group("div", "split",
        element("span", "", row.title), status("unverified"))), "")),
      validation && findings(contract, validation, data),
      selectedEvidence && evidencePanel(selectedEvidence, contract, validation, data.desktop),
      validation?.fresh && !reviewReport && editable && active && card(text("User decision", "사용자 판단"),
        validation.outcome === "verified" ? determine(text("Accept verified result", "검증 결과 승인"), "accept", { reportId: validation.id }) :
          disclosure(text("Accept with exception", "예외로 수용"), field(text("Exception reason", "예외 사유"), "", (value) => exceptionNote = value),
            determine(text("Record exception decision", "예외 승인 기록"), "accept-exception", () => ({ reportId: validation.id, note: exceptionNote })))),
      exportPacket && card(text("Review export data", "내보낼 내용 검토"),
        noteBox(text("Includes relative paths, contract titles, requirement results, and evidence positions. Review before sharing.",
          "상대 경로, 계약 제목, 요구사항 결과와 근거 위치를 포함합니다. 공유 전에 검토하세요.")),
        element("pre", "output", exportPacket.json),
        group("div", "row", button(text("Download JSON", "JSON 내려받기"), () => download(exportPacket.json, "json", selected)),
          button(text("Download Markdown", "Markdown 내려받기"), () => download(exportPacket.md, "md", selected)))),
      group("div", "row", button(historyOpen ? text("Hide history", "기록 숨기기") : text("Show history", "기록 표시"), () => { historyOpen = !historyOpen; void render(); }),
        reviewReport && button(text("Return to current report", "현재 보고서로 돌아가기"), () => { reviewReport = null; void render(); })),
      history && card(text("Revision and decision history", "리비전 및 판단 기록"),
        ...history.revisions.items.map((row) => disclosure(text("Revision ", "리비전 ") + row.number + " · " + row.spec.title,
          noteBox(row.createdAt), element("pre", "output", JSON.stringify(row.spec, null, 2)))),
        ...history.reports.items.map((row) => button(row.createdAt + " · " + displayStage(row.outcome), () => {
          reviewReport = row.id; selectedEvidence = null; exportPacket = null; void render();
        })),
        list(history.events.items.map((row) => group("div", "trace-card",
          noteBox(row.createdAt + " · " + row.kind + " · " + row.actor.label),
          row.evidence && noteBox(text("Unverified MCP statement · ", "검증되지 않은 MCP 진술 · ") + row.evidence.summary), row.note && noteBox(row.note))), "")));
  }

  setInterval(async () => {
    if (state.view !== "contracts" || !selected || pending || form || lastFresh !== true ||
      document.activeElement?.matches("input, textarea, select")) return;
    try {
      const { validation } = await detail(selected, "validation", { reportId: reviewReport ?? undefined });
      if (validation && !validation.fresh) void render();
    } catch { /* The main refresh will report an unavailable workspace. */ }
  }, 5000);

  return {
    changeContract,
    editing: () => Boolean(form || pending),
    addTarget(target) {
      if (!form) begin(taskHint ?? null);
      form.spec.scope.mode = "restricted";
      if (!form.spec.scope.targets.some((entry) => entry.kind === target.kind && entry.value === target.value)) form.spec.scope.targets.push(target);
      change();
      navigate("contracts");
    },
    forTask(id) { taskFilter = id; taskHint = id; selected = ""; clearSelection(); navigate("contracts"); },
    newDraft() { taskFilter = undefined; taskHint = undefined; selected = ""; begin(); navigate("contracts"); },
    open(id) { taskFilter = undefined; taskHint = undefined; selected = id; clearSelection(); navigate("contracts"); },
  };
}
