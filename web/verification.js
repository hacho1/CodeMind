import { language, workspaceMode } from "/i18n.js";

const tr = (en, ko) => language === "ko" ? ko : en;
const terms = {
  verified: ["Verified within checked scope", "확인한 범위에서 검증 완료"],
  incomplete: ["Verification incomplete", "검증 미완료"], "no-required-requirements": ["No required conditions", "필수 조건 없음"],
  blocked: ["Verification blocked", "검증 차단"],
  passed: ["Verified", "검증됨"], failed: ["Failed", "실패"], stale: ["Stale", "최신 근거 필요"],
  unverified: ["Unverified", "미검증"], "manual-review": ["Manual review", "수동 검토"],
  inconclusive: ["Inconclusive", "판단 불가"], "manual-review-required": ["Manual review required", "수동 검토 필요"],
  "verification-required": ["Verification required", "검증 필요"], open: ["Open", "확인 필요"], resolved: ["Resolved", "해결됨"],
  "not-applicable": ["Not applicable", "해당 없음"], "accepted-exception": ["Accepted exception", "수용된 예외"],
  blocking: ["Blocking", "필수 검증"], "needs-verification": ["Needs verification", "추가 검증"],
  informational: ["Informational", "참고"], "agent-claim": ["Agent claim", "에이전트 주장"],
  candidate: ["Review candidate", "검토 후보"], observed: ["Observed", "관측"], "user-judgment": ["User judgment", "사용자 판단"],
  hold: ["Held", "보류됨"], "accept-exception": ["Exception accepted", "예외 수용"],
  "test-not-run": ["Required test not run", "필수 테스트 미실행"],
  "test-failed": ["Approved test failed", "승인 테스트 실패"],
  "test-timed-out": ["Test execution timed out", "테스트 시간 초과"],
  "test-result-missing": ["Test result missing", "테스트 실행 결과 없음"],
  "test-file-changed": ["Approved test file changed", "승인 테스트 파일 변경"],
  "test-file-deleted": ["Approved test file removed", "승인 테스트 파일 삭제"],
  "test-result-unrelated": ["Test record belongs to a different group", "다른 테스트 그룹의 실행 기록"],
  "test-cases-unconfirmed": ["Passing test cases unconfirmed", "실제 테스트 통과 미확인"],
  "evidence-stale": ["Current evidence unavailable", "현재 소스의 검증 근거 없음"],
  "analysis-scope": ["Requirement outside verified scope", "검증 범위 밖 요구사항"],
  "evidence-missing": ["Verification evidence missing", "검증 근거 누락"],
  "verification-missing": ["Verification evidence missing", "검증 근거 누락"],
  "verification-failed": ["Verification failed", "검증 실패"],
  "runtime-relation": ["Unresolved runtime or module relation", "해석되지 않은 런타임 또는 모듈 관계"],
  "api-coverage": ["Public API needs verification", "공개 API 검증 필요"],
  "body-coverage": ["Changed function with the same signature", "시그니처가 같은 함수의 내용 변경"],
  "caller-coverage": ["Caller behavior without execution coverage", "호출자의 동작 검증 범위 미확인"],
  "removed-symbol": ["Previously indexed declaration is absent", "이전에 인덱싱된 선언 없음"],
  "new-dependency": ["New resolved dependency", "새로 확인된 의존 관계"],
  "review-unsupported": ["Reviewer claim lacks direct evidence", "검토 주장에 직접 근거 부족"],
  "review-disputed": ["Unresolved reviewer disagreement", "해결되지 않은 검토 의견 차이"],
  "review-test-requested": ["Additional review test unconfirmed", "추가 요청 테스트 미확인"],
  "reviewer-missing": ["Required reviewer report missing", "필수 검토자 보고서 미제출"],
  "reviewer-timed-out": ["Required reviewer timed out", "필수 검토자 시간 초과"],
  "review-unchecked": ["Reviewer-declared unchecked area", "검토자가 확인하지 못한 범위"],
  "review-stale": ["Review belongs to a different source snapshot", "다른 소스 스냅샷의 검토"],
  "review-judgment": ["Finding awaiting user decision", "사용자 판단 대기 중인 검토 의견"],
  "inspect-scope": ["Review analysis scope", "분석 범위 확인"],
  "request-test": ["Request additional test", "추가 테스트 요청"],
  "request-review": ["Request additional review", "추가 검토 요청"],
  "review-evidence": ["Inspect evidence", "근거 확인"], "inspect-code": ["Inspect related code", "관련 코드 확인"],
  validate: ["Revalidate contract", "계약 재검증"], "run-approved-test": ["Run approved contract tests", "승인된 계약 테스트 실행"],
  added: ["Added", "추가"], modified: ["Modified", "수정"], deleted: ["Removed", "삭제"], renamed: ["Renamed", "이름 변경"],
  protected: ["Protected path", "보호 대상"], outside: ["Outside scope", "허용 범위 밖"], allowed: ["Within scope", "허용 범위 안"],
};
const name = (key) => terms[key] ? tr(...terms[key]) : String(key ?? "—").replaceAll("-", " ");
function titleOf(gap) {
  if (gap.kind === "test-not-run") return gap.required ? name(gap.kind) : tr("Configured test not run", "설정한 테스트 미실행");
  return language === "ko" ? name(gap.kind) : gap.title;
}
const present = (gap) => gap.status !== "resolved";
const indicatorLabels = {
  protected: ["Protected violations", "보호 위반"], outside: ["Out-of-scope changes", "허용 범위 위반"],
  architecture: ["Architecture violations", "코드 구조 위반"], requirements: ["Required check failures", "필수 요구사항 실패"],
  unrun: ["Required checks not run", "필수 검증 미실행"], stale: ["Stale evidence", "재검증 필요"],
  judgment: ["User judgment needed", "사용자 판단 필요"], pending: ["Other checks needed", "기타 검증 필요"],
};

function explain(gap, view) {
  if (gap.status === "accepted-exception") return tr("The user accepted this risk. The recorded technical result still applies.",
    "사용자가 위험을 인지하고 수용했습니다. 기록된 기술 검증 결과는 그대로 유지됩니다.");
  if (gap.status === "stale" || gap.kind === "evidence-stale") return tr("Source or validation inputs need another check before earlier results can be used.",
    "이전 결과를 사용하려면 현재 소스와 검증 입력을 다시 확인해야 합니다.");
  if (view.overview.indicators.some(({ kind, gapIds }) => kind === "protected" && gapIds.includes(gap.id))) {
    return tr("A file or symbol you asked to preserve changed. Compare the versions before requesting a fix or accepting an exception.",
      "수정하지 않기로 한 파일 또는 심볼이 변경됐습니다. 변경 코드를 확인한 뒤 재수정을 요청하거나 예외를 수용하세요.");
  }
  if (gap.kind === "test-not-run") return gap.required ? tr("A completion check requires this test and no run is recorded for the current source.",
    "작업 완료 조건에 포함된 테스트입니다. 현재 소스에 대한 실행 기록이 없습니다.") :
    tr("The contract lists this test. No execution was recorded for the current source.", "계약에 포함된 테스트이며 현재 소스에 대한 실행 기록이 없습니다.");
  if (gap.kind === "review-unsupported") return tr("An AI raised this concern. A targeted test or direct code evidence is still needed.",
    "AI가 제기한 의견입니다. 해당 동작을 확인하는 테스트나 직접적인 코드 근거가 필요합니다.");
  return "";
}

export function verificationViews({ request, render, navigate, state, element, group, card, button, list, disclosure, openLocation,
  openContract, openArena, reviewContract, compareCode }) {
  let selected = "", arenaId = "", busy = false, detail = "", note = "", judging = false, exported = null, includeNotes = false, approveTests = false;
  let indicatorDetail = "", chosenDiff = null, loadedDiff = null, revealAfterRender = "";
  let instructionLanguage = "";
  const filters = {};
  const small = (text) => element("p", "small muted", text);
  const code = (text) => element("code", "path", text);
  const row = (...nodes) => group("div", "row", ...nodes);
  const chip = (key) => element("span", "chip " + (["passed", "verified", "resolved"].includes(key) ? "success" :
    ["failed", "blocked"].includes(key) ? "error" : ["stale", "incomplete", "blocking", "unverified", "inconclusive", "manual-review-required"].includes(key) ? "warning" : ""), name(key));
  const rerender = () => void render();
  function reset(id, arena = "") {
    selected = id; arenaId = arena; detail = ""; note = ""; judging = false; exported = null; approveTests = false;
    indicatorDetail = ""; chosenDiff = null; loadedDiff = null; revealAfterRender = "";
    for (const key of Object.keys(filters)) delete filters[key];
  }
  function guard(label, action, primary = false) {
    const control = button(label, async () => {
      if (busy) return;
      busy = true;
      state.message = "";
      document.querySelectorAll("[data-verification-action]").forEach((item) => { item.disabled = true; });
      try { await action(); }
      catch (error) { state.message = error.message; }
      finally { busy = false; rerender(); }
    }, primary ? "primary" : "");
    control.dataset.verificationAction = "";
    control.disabled = busy;
    return control;
  }
  function select(label, values, value, apply) {
    const input = element("select");
    input.setAttribute("aria-label", label);
    input.append(...values.map(([id, text]) => {
      const option = element("option", "", text); option.value = id; return option;
    }));
    input.value = value;
    input.addEventListener("change", () => { apply(input.value); rerender(); });
    return group("label", "field", element("span", "small", label), input);
  }
  function inspect(id, judgment = false) {
    detail = id; note = ""; judging = judgment;
    revealAfterRender = "verification-evidence";
    rerender();
  }
  function reveal(id, scroll = true) {
    const panel = document.getElementById(id);
    if (panel) {
      panel.tabIndex = -1;
      if (scroll) panel.scrollIntoView({ block: "start", behavior: "instant" });
      panel.focus({ preventScroll: true });
    }
  }
  function showDiff(path, reportId, requirementId) {
    chosenDiff = { path, reportId, requirementId };
    loadedDiff = null;
    revealAfterRender = "verification-diff";
    rerender();
  }
  const version = ({ stamp, version }) => ({ id: stamp.contractId, revision: stamp.contractRevision, version });
  const selection = ({ stamp }) => ({ id: stamp.contractId, revision: stamp.contractRevision, arenaId: arenaId || undefined });
  const canValidate = ({ contract, stamp, busy: checking, analysis }) => ["active", "revision-requested"].includes(contract.status) &&
    !checking && stamp.fingerprint && analysis.approvedScope === analysis.currentScope;
  const revalidate = (view, runTests) => async () => {
    approveTests = false;
    await request("contract_validate", { input: version(view), runTests });
    exported = null;
  };
  function showTestApproval() {
    approveTests = true;
    void render().then(() => {
      const controls = document.querySelector("#verification-controls");
      controls?.scrollIntoView({ block: "nearest" });
      controls?.querySelector(".test-approval button.primary")?.focus({ preventScroll: true });
    });
  }
  function recommended(gap, requirement) {
    if (gap.next === "run-approved-test") return tr("Approve and run the listed Node tests against the current source.",
      "현재 소스에서 목록의 Node 테스트 실행을 승인하세요.");
    if (gap.next === "request-test") return tr("Use the requirement and changed code to design a test. Record the expected behavior, inputs, and failure conditions.",
      "요구사항과 변경 코드를 기준으로 기대 동작, 입력 및 실패 조건을 포함한 테스트를 마련하세요.");
    if (gap.next === "request-review") return tr("Review the current snapshot and cite evidence for the unchecked behavior.", "현재 스냅샷에서 미확인 동작을 검토하고 근거를 연결하세요.");
    if (gap.next === "inspect-scope") return tr("Check the workspace analysis scope and contract revision.", "워크스페이스 분석 범위와 계약 리비전을 확인하세요.");
    if (requirement?.check === "manual") return tr("Record a user judgment in Change Contract.", "변경 계약에서 사용자 판단을 기록하세요.");
    return name(gap.next);
  }
  function summary(view) {
    const c = view.counts;
    const metrics = [["passed", c.verified], ["unverified", c.unverified], ["failed", c.failed], ["stale", c.stale],
      ["manual-review", c.manual], ["not-applicable", c.notApplicable]];
    const bar = element("div", "verification-bar");
    if (c.required) {
      bar.setAttribute("role", "meter");
      bar.setAttribute("aria-label", tr("Required contract requirements verified", "검증된 필수 계약 조건"));
      bar.setAttribute("aria-valuenow", c.verified);
      bar.setAttribute("aria-valuemax", c.required);
      for (const [key, count] of metrics) if (count > 0) {
        const segment = element("span", ""); segment.dataset.status = key; segment.style.flexGrow = count; bar.append(segment);
      }
    }
    const available = view.overview.indicators.filter(({ count }) => count > 0);
    const selectedIndicator = available.find(({ kind }) => kind === indicatorDetail);
    const byId = new Map(view.gaps.map((gap) => [gap.id, gap]));
    const related = selectedIndicator?.gapIds.flatMap((id) => byId.has(id) ? [byId.get(id)] : []) ?? [];
    const indicatorName = ({ kind }) => tr(...indicatorLabels[kind]);
    const selectIndicator = (entry) => {
      const ids = entry.gapIds.filter((id) => byId.has(id));
      if (ids.length === 1 && entry.kind !== "architecture") return inspect(ids[0]);
      if (!ids.length && entry.kind === "judgment") return openContract(view.stamp.contractId);
      if (!ids.length && entry.kind === "stale") return reveal("verification-controls");
      indicatorDetail = entry.kind;
      revealAfterRender = "verification-indicator-detail";
      rerender();
    };
    const selectedPanel = selectedIndicator && Object.assign(group("div", "trace-card stack",
      element("h3", "", indicatorName(selectedIndicator)),
      related.length > 0 && list(related.map((gap) => {
        const requirement = view.coverage.find(({ id }) => id === gap.requirementId);
        const label = requirement?.title ?? titleOf(gap);
        return row(chip(gap.status), button(label + (gap.paths[0] ? " · " + gap.paths[0] : ""), () => inspect(gap.id)));
      }), ""),
      selectedIndicator.kind === "architecture" && group("div", "stack",
        list((view.architecture?.violations ?? []).map(({ location, ruleId }) =>
          button(ruleId + " · " + location.file + ":" + location.line, () => openLocation(location.file, location.line))), ""),
        button(tr("Open Architecture Guardian", "Architecture Guardian 열기"), () => navigate("architecture")))),
      { id: "verification-indicator-detail" });
    const exceptions = view.gaps.filter(({ status }) => status === "accepted-exception").length;
    return group("section", "panel pad stack verification-overview",
      group("div", "verification-heading", group("div", "", small(tr("Change Contract", "변경 계약") + " · " +
        tr("revision ", "리비전 ") + view.stamp.contractRevision), element("h2", "", view.contract.title)), chip(view.overview.status)),
      group("div", "verification-issues stack",
        group("div", "verification-heading", element("h3", "", tr("Current verification", "현재 검증 상태")),
          small(view.overview.blocking + tr(" blocking items", "개 검증 차단 항목"))),
        view.overview.blocking > 0 && small(tr("Blocking items include protected files or symbols and any incomplete required checks. The requirement counts below refer to the checks you wrote.",
          "보호 대상 위반과 미완료 필수 검증이 차단 항목에 포함됩니다. 아래 요구사항 집계는 계약에 직접 작성한 조건을 기준으로 합니다.")),
        available.length > 0 && row(...available.map((entry) => {
          const control = button(indicatorName(entry) + " · " + entry.count, () => selectIndicator(entry), "verification-indicator");
          control.dataset.kind = entry.kind;
          return control;
        })),
        selectedPanel),
      group("div", "verification-heading",
        group("div", "verification-total", element("strong", "", c.verified + " / " + c.required),
          element("span", "muted", tr("required requirements verified", "필수 요구사항 검증"))),
        small(tr("Optional ", "선택 ") + c.optional + " · " + tr("Accepted exceptions ", "수용된 예외 ") + exceptions)),
      c.required ? bar : small(tr("This contract has no required condition to count.", "집계할 필수 요구사항이 없습니다.")),
      group("div", "verification-metrics", element("strong", "", tr("Requirement counts", "요구사항 집계")), ...metrics.map(([key, count]) =>
        group("div", "verification-metric", element("span", "verification-dot"), element("span", "", count + " " + name(key))))));
  }
  function brief(view) {
    const changed = view.changes.filter(({ classification }) => classification === "protected" || classification === "outside");
    const priority = view.gaps.filter(({ priority, status }) => status !== "resolved" && status !== "accepted-exception" &&
      (status === "failed" || priority === "blocking"));
    const executions = view.evidence.filter(({ kind, origin, executed }) => kind === "test-execution" && origin === "observed" && executed === true);
    const tested = [...new Set(executions.flatMap(({ files }) => files))];
    const planned = [...new Set(view.coverage.filter(({ check }) => check === "tests").flatMap(({ paths }) => paths))];
    const remaining = planned.filter((file) => !tested.includes(file));
    const copyRevision = async () => {
      const copy = (en, ko) => (instructionLanguage || language) === "ko" ? ko : en;
      const format = (gap) => {
        const title = gap.kind === "test-not-run" && !gap.required ? ["Configured test not run", "설정한 테스트 미실행"] :
          terms[gap.kind] ?? ["Check", "검증"];
        return "- " + copy(...title) + " · " + (gap.requirementId ?? gap.findingId ?? gap.id) + " · " + gap.paths.join(", ") +
          (gap.evidenceIds.length ? " · " + copy("Evidence ", "검증 근거 ") + gap.evidenceIds.join(", ") : "");
      };
      const failures = view.fresh ? view.gaps.filter(({ technicalStatus, basis }) => technicalStatus === "failed" && basis === "observed") : [];
      const open = view.gaps.filter(({ technicalStatus, basis, status }) => status !== "resolved" &&
        (basis !== "observed" || technicalStatus !== "failed" || !view.fresh));
      const requiredTests = new Set(view.coverage.filter(({ check, required }) => check === "tests" && required).flatMap(({ paths }) => paths));
      await navigator.clipboard.writeText([
        copy("Original goal", "기존 작업 목표"), view.contract.goal,
        copy("Approved contract ", "승인된 변경 계약 ") + view.stamp.contractId + " · " + copy("revision ", "리비전 ") + view.stamp.contractRevision,
        copy("Source state identifier ", "소스 상태 식별값 ") + (view.stamp.fingerprint ?? copy("unavailable", "확인 불가")),
        copy("Observed changed files", "관측된 변경 파일"), ...view.changes.map(({ path, from }) => "- " + (from ? from + " → " : "") + path),
        copy("Keep these protected targets", "유지해야 할 보호 대상"), ...view.contract.protected.map(({ value }) => "- " + value),
        copy("Confirmed failures on this source", "현재 소스에서 확인된 실패"), ...failures.map(format),
        copy("Failed test executions", "실패한 테스트 실행"), ...(view.fresh ? executions.filter(({ status }) => status === "failed")
          .map(({ files, id }) => "- " + files.join(", ") + " · " + id) : []),
        copy("Required test runs without a record", "실행 기록이 없는 필수 테스트"),
        ...(view.fresh ? remaining.filter((path) => requiredTests.has(path)).map((path) => "- " + path) :
          [copy("Current test evidence needs revalidation.", "현재 테스트 근거를 다시 확인해야 합니다.")]),
        copy("Unverified claims and remaining checks", "미확인 주장과 남은 검증"), ...open.map(format),
        copy("After editing, validate the current source again and ask the user to authorize any test run. Keep the approved scope.",
          "수정 후 현재 소스를 다시 검증하고 테스트 실행은 사용자에게 승인받으세요. 승인된 범위를 지키세요."),
      ].join("\n"));
      state.message = tr("Revision instructions copied.", "재수정 지시를 복사했습니다.");
    };
    const copyControl = select(tr("Revision instruction language", "재수정 지시 언어"), [["en", tr("English", "영어")], ["ko", tr("Korean", "한국어")]],
      instructionLanguage || language, (value) => { instructionLanguage = value; });
    return card(tr("What needs attention", "우선 확인할 항목"),
      group("div", "verification-brief",
        group("div", "trace-card", element("h3", "", tr("Original request", "최초 요청")), element("p", "", view.contract.request)),
        group("div", "trace-card", element("h3", "", tr("Actual changes", "실제 변경")),
          small(view.changeCount === null ? tr("Current changes are unavailable.", "현재 변경을 확인할 수 없습니다.") :
            view.changeCount + tr(" changed paths", "개 변경 경로")),
          view.fresh ? small(changed.length + tr(" protected or out-of-scope paths shown", "개 보호 위반 또는 허용 범위 밖 경로 표시")) :
            small(tr("Contract boundary checks need current evidence.", "계약 경계는 최신 근거가 필요합니다."))),
        group("div", "trace-card", element("h3", "", tr("Test execution", "테스트 실행")),
          !planned.length && small(tr("This contract lists no approved test group.", "계약에 지정된 승인 테스트 그룹이 없습니다.")),
          planned.length > 0 && !view.fresh && small(tr("Current test evidence is unavailable.", "현재 소스의 테스트 근거가 없습니다.")),
          view.fresh && list(executions.map(({ status, files, exitCode, timedOut }) =>
            row(code(files.join(", ")), chip(status), small(timedOut ? tr("Timed out", "시간 초과") :
              exitCode == null ? tr("Exit code unavailable", "종료 코드 확인 불가") : tr("Exit code ", "종료 코드 ") + exitCode))), ""),
          view.fresh && remaining.length > 0 && small(tr("No execution recorded for ", "실행이 기록되지 않은 항목 ") + remaining.join(", ")))),
      priority.length ? list(priority.slice(0, 4).map((gap) => group("div", "trace-card",
        row(element("strong", "", titleOf(gap)), chip(gap.status)),
        explain(gap, view) && small(explain(gap, view)),
        row(gap.canRunApprovedTest && canValidate(view) && button(tr("Review test approval", "테스트 실행 전 확인"), showTestApproval, "primary"),
          view.fresh && view.stamp.reportId && view.changes.some(({ path }) => path === gap.paths[0]) &&
            button(tr("Compare file change", "파일 변경 비교"), () => showDiff(gap.paths[0], view.stamp.reportId, gap.requirementId)),
          gap.paths[0] && button(gap.paths[0] + (gap.line ? ":" + gap.line : ""), () => openLocation(gap.paths[0], gap.line ?? 1), "path"),
          button(name("review-evidence"), () => inspect(gap.id)),
          view.stamp.fingerprint && !view.busy && button(tr("Review exception", "예외 수용 검토"), () => inspect(gap.id, true))))), "") :
        small(tr("No unresolved blocking or failed item was listed in this snapshot.", "이 스냅샷에 미해결 필수 검증 또는 실패 항목이 없습니다.")),
      priority.length > 4 && small(tr("More items appear in the full gap list.", "추가 항목은 전체 사각지대 목록에 있습니다.")),
      row(canValidate(view) && guard(tr("Revalidate current source", "현재 소스 재검증"), revalidate(view, false)),
        view.gaps.some(present) && copyControl,
        view.gaps.some(present) && guard(tr("Copy revision instructions", "재수정 지시 복사"), copyRevision),
        view.fresh && view.stamp.reportId && button(name("request-review"), () => arenaId ?
          openArena(arenaId) : reviewContract(view.stamp.contractId, view.stamp.contractRevision))),
      element("p", "muted small", tr("Verification covers the declared requirements and recorded checks for this source snapshot.",
        "검증 완료는 이 소스 스냅샷에서 선언된 요구사항과 기록된 확인 범위에 적용됩니다.")));
  }
  function baseline(view, approved) {
    const allowed = new Set(approved);
    const files = [...new Set(view.coverage.filter(({ check }) => check === "tests").flatMap(({ paths }) => paths.filter((file) => allowed.has(file))))];
    const toolbar = row(guard(tr("Refresh verification", "검증 상태 새로고침"), async () => { exported = null; }),
      canValidate(view) && guard(name("validate"), revalidate(view, false)),
      button(tr("Open change contract", "변경 계약 열기"), () => openContract(view.stamp.contractId)),
      arenaId && button(tr("Arena", "AI 교차 검토"), () => openArena(arenaId)));
    return group("section", "panel pad stack", toolbar,
      approveTests && canValidate(view) && files.length && group("div", "trace-card test-approval",
        small(tr("Project settings allow these test files. Confirm this run to execute groups whose inputs still match the approved baseline.",
          "프로젝트 설정에서 실행을 허용한 파일입니다. 이번 실행을 승인하면 승인된 기준점과 일치하는 테스트 그룹을 실행합니다.")),
        code("node --test " + files.join(" ")), row(guard(tr("Run approved contract tests", "이번 테스트 실행 승인"), revalidate(view, true), true),
          button(tr("Cancel", "취소"), () => { approveTests = false; rerender(); }))),
      disclosure(tr("Source and analysis scope", "소스 및 분석 범위"), code(view.stamp.fingerprint ?? tr("Unavailable", "확인 불가")),
        small(tr("Observed ", "확인 시각 ") + new Date(view.scannedAt).toLocaleString(language)),
        view.reportFingerprint && view.reportFingerprint !== view.stamp.fingerprint && small(tr("Previous report ", "이전 보고서 ") + view.reportFingerprint),
        small(tr("Approved scope ", "승인 범위 ") + view.analysis.approvedScope + " · " + tr("Current scope ", "현재 범위 ") + view.analysis.currentScope),
        list(view.analysis.paths.map(({ path, reason }) => code(path + " · " + reason)), tr("No excluded path was recorded.", "기록된 제외 경로 없음")),
        view.analysis.holes > view.analysis.paths.length && small(tr("Some scope limits are omitted.", "표시되지 않은 분석 범위 제한이 있습니다.")),
        small(tr("Requirement coverage is based on this contract. Per-function execution and unobserved runtime relationships remain unknown.",
          "이 계약에서 정한 요구사항을 집계합니다. 함수별 실행 범위와 관측되지 않은 런타임 관계는 확인되지 않습니다."))));
  }
  function gapList(view) {
    const gaps = view.gaps.filter(present);
    const all = ["", tr("All", "전체")];
    const entries = (values, label = name) => [all, ...[...new Set(values)].map((key) => [key, label(key)])];
    const choose = (key, label, options) => select(label, options, filters[key] ?? "", (value) => { filters[key] = value; });
    const controls = group("div", "verification-filters",
      choose("kind", tr("Type", "유형"), entries(gaps.map(({ kind }) => kind))),
      choose("priority", tr("Priority", "우선순위"), entries(gaps.map(({ priority }) => priority))),
      choose("requirement", tr("Requirement", "요구사항"), [all, ...view.coverage.map(({ id, title }) => [id, title])]),
      choose("file", tr("File", "파일"), entries(gaps.flatMap(({ paths }) => paths), (path) => path)),
      choose("status", tr("Status", "상태"), entries(gaps.map(({ status }) => status))));
    const shown = gaps.filter((gap) => (!filters.kind || gap.kind === filters.kind) && (!filters.priority || gap.priority === filters.priority) &&
      (!filters.requirement || gap.requirementId === filters.requirement) && (!filters.file || gap.paths.includes(filters.file)) &&
      (!filters.status || gap.status === filters.status));
    const grouped = new Map();
    for (const gap of shown) {
      const key = gap.requirementId ?? gap.id;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(gap);
    }
    const groups = [...grouped.values()].map((items) => {
      const requirement = view.coverage.find(({ id }) => id === items[0].requirementId);
      return group("div", "verification-group", requirement && element("p", "verification-group-label", requirement.title),
        ...items.map((gap) => group("article", "verification-gap stack",
          group("div", "verification-heading", element("h3", "", titleOf(gap)), chip(gap.status)),
          gap.paths.length && code(gap.paths[0] + (gap.line ? ":" + gap.line : "")),
          small(explain(gap, view) || (language === "ko" ? recommended(gap, requirement) : gap.reason)),
          row(gap.required && chip("blocking"), gap.basis !== "observed" && chip(gap.basis), gap.userDecision?.action === "hold" && chip("hold"),
            gap.canRunApprovedTest && canValidate(view) && button(tr("Review approved tests", "승인 테스트 확인"), showTestApproval, "primary"),
            gap.paths[0] && gap.next === "inspect-code" && button(name("inspect-code"), () => openLocation(gap.paths[0], gap.line ?? 1)),
            button(name("review-evidence"), () => inspect(gap.id))))));
    });
    return card(tr("Detected verification gaps", "발견된 검증 사각지대"), controls,
      ...groups, !shown.length && small(tr("No matching gaps.", "조건에 맞는 사각지대 없음")),
      view.omitted > 0 && small(tr("Additional advisory signals omitted ", "표시 한도를 넘긴 검토 후보 ") + view.omitted));
  }
  function matrix(view) {
    const headers = [tr("Requirement", "요구사항"), tr("Code", "관련 코드"), tr("Actual change", "실제 변경"), tr("Static analysis", "정적 분석"),
      tr("Tests", "테스트"), tr("Review", "검토"), tr("Freshness", "최신성"), tr("Status", "상태"), tr("Next action", "다음 행동")];
    const evidence = (ids) => ids.length ? ids.length : "—";
    return card(tr("Requirement evidence matrix", "요구사항별 검증 매트릭스"),
      group("div", "verification-table", group("table", "",
        group("thead", "", group("tr", "", ...headers.map((text) => element("th", "", text)))),
        group("tbody", "", ...view.coverage.map((condition) => {
          const gap = view.gaps.find((gap) => gap.requirementId === condition.id && present(gap));
          return group("tr", "", group("th", "", element("span", "", condition.title),
            small(condition.implicit ? tr("Contract boundary", "계약 경계") : condition.required ? tr("Required", "필수") : tr("Optional", "선택"))),
            group("td", "", condition.paths.length ? code(condition.paths[0]) : element("span", "", "—")),
            element("td", "", evidence(condition.evidence.changes)), element("td", "", evidence(condition.evidence.analysis)),
            element("td", "", evidence(condition.evidence.tests)), element("td", "", evidence(condition.evidence.review)),
            element("td", "", condition.status === "stale" ? name("stale") : view.fresh ? tr("Current", "현재") : "—"),
            group("td", "", chip(condition.status), condition.acceptedException && chip("accepted-exception")),
            group("td", "", gap ? small(name(gap.next)) : element("span", "", "—"),
              gap && button(tr("View next action", "후속 조치 보기"), () => inspect(gap.id))));
        })))));
  }
  function evidencePanel(view) {
    const gap = view.gaps.find(({ id }) => id === detail);
    if (!gap) return null;
    const requirement = view.coverage.find(({ id }) => id === gap.requirementId);
    const items = view.evidence.filter(({ id }) => gap.evidenceIds.includes(id));
    const finding = view.arena?.findings.find(({ id }) => id === gap.findingId);
    const recorded = view.history.filter(({ gapId }) => gapId === gap.id);
    const allowed = present(gap) && !view.busy && view.stamp.fingerprint && gap.stamp.fingerprint === view.stamp.fingerprint;
    const instruction = () => [tr("Verification request", "추가 검증 요청"), view.contract.title, view.stamp.contractId + " · " + view.stamp.contractRevision,
      view.stamp.fingerprint ?? "", requirement ? requirement.title + " · " + requirement.id : titleOf(gap),
      requirement?.description ?? "", gap.reason, gap.paths.join(", "), gap.symbol ?? "", ...gap.evidenceIds, recommended(gap, requirement),
      tr("Describe the reproduction, expected result, and checks needed. Ask for approval before changing or running tests.",
        "재현 조건, 기대 결과 및 확인 범위를 작성하세요. 테스트 변경 또는 실행 전 사용자 승인을 받으세요.")].filter(Boolean).join("\n");
    const judge = (action) => guard(action === "accept-exception" ? tr("Accept exception", "예외 수용") : tr("Hold", "보류"), async () => {
      await request("verification_decide", { input: { ...selection(view), gapId: gap.id, action, note,
        fingerprint: view.stamp.fingerprint, reportId: view.stamp.reportId } });
      note = ""; judging = false;
    });
    const field = element("textarea");
    field.setAttribute("aria-label", tr("Decision reason", "판단 이유"));
    field.maxLength = 600;
    field.value = note;
    field.addEventListener("input", () => { note = field.value; });
    const panel = card(tr("Evidence and next action", "근거 및 후속 조치"),
      row(element("h3", "", titleOf(gap)), chip(gap.status), gap.status !== gap.technicalStatus && chip(gap.technicalStatus)),
      requirement && small(requirement.title + " · " + requirement.id), small(gap.reason), small(recommended(gap, requirement)),
      code(gap.stamp.fingerprint ?? tr("Snapshot unavailable", "스냅샷 확인 불가")), gap.symbol && code(gap.symbol),
      row(...gap.paths.slice(0, 6).map((file) => button(file, () => openLocation(file, gap.line ?? 1))),
        ...(view.stamp.reportId ? view.changes : []).filter(({ path, from }) => gap.paths.includes(path) || gap.paths.includes(from)).slice(0, 4)
          .map(({ path }) => button(tr("View verified diff", "검증 변경 비교") + " · " + path,
            () => showDiff(path, view.stamp.reportId, gap.requirementId))),
        (gap.next === "inspect-code" || gap.basis === "candidate") && button(tr("Open Impact Analysis", "영향 분석 열기"), () => navigate("impact")),
        gap.next === "inspect-scope" && button(tr("Open workspace overview", "워크스페이스 개요 열기"), () => navigate("overview")),
        gap.next === "manual-review" && button(tr("Record manual review in contract", "계약에서 수동 검토 기록"), () => openContract(view.stamp.contractId)),
        finding && button(tr("Open Arena finding", "Arena 검토 의견 열기"), () => openArena(arenaId))),
      finding && group("div", "trace-card", element("strong", "", finding.title), small(name(finding.status) + " · " + name(finding.origin)), code(finding.id)),
      list(items.map((item) => group("div", "trace-card", row(element("strong", "", name(item.kind)), chip(item.status)),
        small(item.summary), code(item.id), item.runner && small("node:test · " + (item.executed ? tr("executed", "실행") : tr("execution unconfirmed", "실행 미확인")) +
          (item.exitCode === undefined ? "" : " · " + tr("exit ", "종료 코드 ") + item.exitCode)),
        item.cases && list(item.cases.map(({ file, counts }) => code(file + " · " + counts.passed + "/" + counts.tests + " " + name("passed"))), ""),
        ...item.paths.slice(0, 4).map((file) => code(file)), ...(item.limitations ?? []).map(small))),
      tr("No direct evidence is attached to this gap for the selected snapshot.", "선택한 스냅샷에서 이 항목에 연결된 직접 근거가 없습니다.")),
      row(guard(tr("Copy verification request", "추가 검증 요청 복사"), async () => { await navigator.clipboard.writeText(instruction()); state.message = tr("Copied.", "복사했습니다."); }),
        allowed && button(tr("Record judgment", "사용자 판단 기록"), () => { judging = !judging; rerender(); })),
      judging && allowed && group("div", "stack", group("label", "field", element("span", "small", tr("Decision reason", "판단 이유")), field),
        row(judge("accept-exception"), judge("hold"))),
      recorded.length > 0 && disclosure(tr("Resolution history", "해결 및 판단 이력"),
        list(recorded.map((event) => group("div", "trace-card", small(event.createdAt + " · " + name(event.kind)), event.evidenceIds.length && code(event.evidenceIds.join(", ")),
          event.note && small(event.note))), "")));
    panel.id = "verification-evidence";
    return panel;
  }
  async function diffPanel(view) {
    if (!chosenDiff) return null;
    const choice = chosenDiff;
    const current = view.fresh && view.stamp.reportId && choice.reportId === view.stamp.reportId;
    let result = { status: "stale" };
    if (current) {
      result = loadedDiff ?? await request("verification_diff", { input: { id: view.stamp.contractId,
        revision: view.stamp.contractRevision, reportId: choice.reportId, path: choice.path } });
      if (chosenDiff === choice) loadedDiff = result;
    } else if (chosenDiff === choice) {
      loadedDiff = null;
    }
    const requirement = view.coverage.find(({ id }) => id === choice.requirementId);
    const diff = result.status === "available" && result.fingerprint === view.stamp.fingerprint && result.diff;
    const panel = card(tr("Verified file change", "검증한 파일 변경"),
      row(code((result.from ? result.from + " → " : "") + choice.path),
        button(tr("Close diff", "변경 비교 닫기"), () => { chosenDiff = null; loadedDiff = null; rerender(); })),
      requirement && small(requirement.title),
      result.status === "stale" || result.status === "available" && !diff ?
        small(tr("This report and the current source no longer match. Revalidate to view a current diff.",
          "이 보고서와 현재 소스가 일치하지 않습니다. 현재 변경을 보려면 다시 검증하세요.")) :
        diff ? group("div", "stack",
          small(tr("Current source and approved baseline matched", "현재 소스 및 승인 기준점 일치") + " · " +
            name(result.kind) + " · " + name(result.classification) + " · " + tr("line ", "줄 ") + diff.changedFrom),
          compareCode(diff, tr("Approved baseline", "변경 전 기준점"), tr("At verification", "검증 시점")),
          diff.clipped && small(tr("The excerpt shows the start of the change.", "변경 구간의 시작부터 일부 줄을 표시합니다."))) :
          small(tr("Matching source text is unavailable for this change. The report retains its recorded evidence.",
            "이 변경에 일치하는 소스 본문을 사용할 수 없습니다. 보고서에 기록된 근거를 확인할 수 있습니다.")));
    panel.id = "verification-diff";
    return panel;
  }
  function downloads(view) {
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.checked = includeNotes;
    checkbox.addEventListener("change", () => { includeNotes = checkbox.checked; exported = null; rerender(); });
    const download = (data, format, mime) => {
      const link = element("a");
      link.download = "codemind-verification-r" + view.stamp.contractRevision + "." + format;
      link.href = URL.createObjectURL(new Blob([data], { type: mime }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    };
    return card(tr("Unified verification report", "통합 검증 보고서"),
      small(tr("Includes relative paths, statuses and Evidence IDs. You can include the request and judgment notes.", "상대 경로, 상태, 근거 ID를 포함합니다. 작업 요청과 판단 메모를 선택해 포함할 수 있습니다.")),
      row(group("label", "row", checkbox, element("span", "", tr("Include request and notes", "작업 요청 및 메모 포함"))),
        guard(tr("Preview unified report", "통합 보고서 미리보기"), async () => {
          exported = await request("verification_export", { input: selection(view), includeNotes });
        })),
      exported && group("div", "stack", element("pre", "output", exported.markdown),
        row(button(tr("Download verification JSON", "검증 JSON 다운로드"), () => download(JSON.stringify(exported.report, null, 2), "json", "application/json")),
          button(tr("Download verification Markdown", "검증 Markdown 다운로드"), () => download(exported.markdown, "md", "text/markdown")))));
  }
  async function demo() {
    const prepared = await request("contract_demo", { step: "prepare" });
    prepared.spec.title = "Verify the inventory display change";
    const draft = await request("contract_save", { spec: prepared.spec });
    const { contract } = await request("contract_detail", { input: { id: draft.id } });
    const preview = await request("contract_preview", { spec: contract.spec });
    const approved = await request("contract_approve", { input: draft, fingerprint: preview.fingerprint });
    const result = await request("contract_decision", { input: { id: approved.id, revision: approved.revision, version: approved.version, action: "activate" } });
    await request("contract_demo", { step: "normal" });
    await request("contract_validate", { input: { ...draft, version: result.version }, runTests: false });
    reset(draft.id);
  }
  async function view() {
    const data = await request("contract_list", { limit: 30 });
    if (!data.desktop) return card(tr("Unified Verification", "통합 검증"), small(tr("Use CodeMind Desktop to open verification history and decisions.",
      "CodeMind 데스크톱에서 검증 기록과 판단을 확인하세요.")));
    const approved = data.items.filter(({ status }) => !["draft", "cancelled"].includes(status));
    if (!selected) selected = approved.find(({ status }) => status === "active")?.id ?? approved[0]?.id ?? "";
    if (selected && !approved.some(({ id }) => id === selected)) {
      try {
        const { contract } = await request("contract_detail", { input: { id: selected } });
        if (!["draft", "cancelled"].includes(contract.status)) approved.unshift({ id: contract.id, revision: contract.revision, title: contract.spec.title });
      } catch { reset(""); }
    }
    const contract = approved.find(({ id }) => id === selected);
    const sessions = contract ? (await request("arena_list")).items.filter(({ stamp }) =>
      stamp.contractId === selected && stamp.contractRevision === contract.revision) : [];
    if (arenaId && !sessions.some(({ id }) => id === arenaId)) arenaId = "";
    const toolbar = group("div", "verification-toolbar panel pad",
      select(tr("Approved contract", "승인된 계약"), [["", tr("Choose contract", "계약 선택")], ...approved.map(({ id, title }) => [id, title])], selected, (id) => reset(id)),
      contract && select(tr("Optional Arena review", "Arena 검토 선택"), [["", tr("Contract evidence only", "계약 근거만")],
        ...sessions.map(({ id, title }) => [id, title + " · " + id.slice(0, 8)])], arenaId, (id) => reset(selected, id)),
      data.demo && guard(tr("Prepare missed-test demo", "필수 테스트 미실행 데모 준비"), demo));
    if (!contract) return group("div", "stack", toolbar, small(tr("Approve a Change Contract to start verification.", "변경 계약을 승인하면 검증을 시작할 수 있습니다.")));
    const result = await request("verification_snapshot", { input: { id: selected, revision: contract.revision, arenaId: arenaId || undefined } });
    const controls = baseline(result, data.approved);
    controls.id = "verification-controls";
    const diff = await diffPanel(result);
    return group("div", "stack", toolbar, summary(result), brief(result), controls,
      result.arena && !result.arena.revealed && small(tr("The selected Arena review is still sealed.", "선택한 Arena 검토는 봉인 상태입니다.")),
      gapList(result), evidencePanel(result), diff, workspaceMode === "simple" ?
        disclosure(tr("Requirement evidence details", "요구사항 검증 상세"), matrix(result)) : matrix(result),
      card(tr("Linked verification", "연결된 검증 결과"),
        disclosure(tr("Observed changes", "실제 변경") + " · " + (result.changeCount ?? "—"),
          list(result.changes.map(({ path, from, kind, classification }) =>
            row(code((from ? from + " → " : "") + path), chip(classification ?? kind),
              result.stamp.reportId && button(tr("View verified diff", "검증 변경 비교") + " · " + path,
                () => showDiff(path, result.stamp.reportId)))), "")),
        disclosure(tr("Architecture Guardian", "코드 구조 검사") + " · " + (result.architecture?.violationCount ?? "—"),
          list((result.architecture?.violations ?? []).map(({ location, ruleId }) =>
            button(ruleId + " · " + location.file + ":" + location.line, () => openLocation(location.file, location.line))), ""),
          button(tr("Open Architecture Guardian", "Architecture Guardian 열기"), () => navigate("architecture"))),
        result.arena?.revealed && disclosure(tr("Published findings", "공개된 검토 의견"), list(result.arena.findings.map(({ title, status }) =>
          row(element("span", "", title), chip(status))), "")),
        disclosure(tr("Resolved gaps and user judgments", "해결된 사각지대 및 사용자 판단"),
          list(result.gaps.filter(({ status, userDecision }) => status === "resolved" || userDecision).map((gap) =>
            row(chip(gap.status), button(titleOf(gap), () => inspect(gap.id)))), tr("No recorded resolution or judgment.", "기록된 해결 또는 판단 없음")))),
      downloads(result));
  }
  return {
    view, editing: () => busy || judging || approveTests,
    mounted(previousFocus) {
      const target = revealAfterRender;
      revealAfterRender = "";
      if (target) reveal(target);
      else if (["verification-evidence", "verification-diff", "verification-indicator-detail"].includes(previousFocus)) {
        reveal(previousFocus, false);
      }
    },
    open(id, arena, reviewTests = false) { reset(id, arena); approveTests = reviewTests; navigate("verification"); },
    openDiff(id, path, reportId, requirementId) {
      reset(id);
      chosenDiff = { path, reportId, requirementId };
      revealAfterRender = "verification-diff";
      navigate("verification");
    },
  };
}
