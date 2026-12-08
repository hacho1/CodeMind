import { language, workspaceMode } from "/i18n.js";

const tr = (en, ko) => language === "ko" ? ko : en;
const revisionOf = ({ id, revision }) => ({ id, revision });
const testWasObserved = ({ executed, runnerCompleted }) => executed === true && runnerCompleted === true;

export function workflowView({ request, render, navigate, state, element, group, card, button, list, disclosure, openLocation,
  contractUI, verificationUI, openArena }) {
  let selected = "";
  let busy = false;
  let message = "";
  let freshnessCheck = null;
  let instructionLanguage = "";
  const small = (text) => element("p", "muted small", text);
  const code = (text) => element("code", "path", text);
  const row = (...items) => group("div", "row", ...items);
  const link = (text, destination) => button(text, () => navigate(destination));
  const focus = () => document.querySelector("#walkthrough-next")?.focus({ preventScroll: true });

  function act(label, action, style = "") {
    const control = button(label, async () => {
      if (busy) return;
      busy = true;
      control.disabled = true;
      message = "";
      try { message = await action() ?? ""; }
      catch (error) { message = error.message; }
      finally { busy = false; await render(); focus(); }
    }, style);
    control.disabled = busy;
    return control;
  }

  function stage(title, status, complete, ...content) {
    return group("section", "panel pad stack workflow-stage",
      group("div", "verification-heading", element("h2", "", title), element("span", complete ? "chip success" : "chip", status)),
      ...content);
  }

  function choice(items, id) {
    const input = element("select", "");
    for (const item of items) {
      const option = element("option", "", item.title + " · " + tr("rev. ", "리비전 ") + item.revision);
      option.value = item.id;
      input.append(option);
    }
    input.value = id;
    input.addEventListener("change", () => { selected = input.value; message = ""; void render(); });
    return group("label", "field workflow-contract", element("span", "small", tr("Current contract", "현재 계약")), input);
  }

  function copyInstructions(contract) {
    const targets = ({ kind, value, check }) => kind + " " + value + (check ? " (" + check + ")" : "");
    const spec = contract.spec;
    const copy = (en, ko) => (instructionLanguage || language) === "ko" ? ko : en;
    return navigator.clipboard.writeText([
      copy("Before editing, verify the approved CodeMind contract with get_active_contract.", "편집 전에 get_active_contract로 CodeMind의 승인된 변경 계약을 확인하세요."),
      contract.id + " · " + copy("Revision ", "리비전 ") + contract.revision,
      copy("Original request", "최초 요청"), spec.request,
      copy("Goal", "목표"), spec.goal,
      copy("Allowed changes", "수정 허용 범위"), spec.scope.mode === "read-only" ? copy("Read-only. No file changes are authorized.", "읽기 전용입니다. 수정 권한이 부여되지 않았습니다.") :
        spec.scope.mode === "unrestricted" ? copy("Unrestricted", "제한 없음") : spec.scope.targets.map(targets).join(", "),
      copy("Protected targets", "보호 대상"), spec.protected.map(targets).join(", ") || copy("None specified", "지정된 대상 없음"),
      copy("Requirements", "완료 조건"), ...spec.requirements.map(({ id, required, title, description }) =>
        "- " + id + " " + (required ? copy("[required] ", "[필수] ") : copy("[optional] ", "[선택] ")) + title + (description ? " — " + description : "")),
      copy("Report the actual changes and checks performed. Refer execution and final judgment to the user.",
        "실제 변경과 실행한 검증만 기록하세요. 테스트 실행 승인과 최종 판단은 사용자에게 요청하세요."),
    ].join("\n")).then(() => tr("Development instructions copied.", "개발 지시를 복사했습니다."));
  }

  function contractStages(contract, snapshot, walkthroughOwnsActivation) {
    const decision = contract?.accepted;
    const approved = Boolean(contract?.approvedAt && contract.status !== "cancelled");
    const active = contract?.status === "active" || contract?.status === "revision-requested";
    const needsActivation = contract?.status === "approved";
    const changed = snapshot?.changeCount ?? null;
    const verified = snapshot?.fresh && snapshot.status === "verified";
    const boundaryCount = snapshot?.overview.indicators.filter(({ kind }) => kind === "protected" || kind === "outside")
      .reduce((count, item) => count + item.count, 0) ?? 0;
    const blocked = snapshot?.fresh && boundaryCount > 0;
    const running = state.data.activity.sessions.filter(({ state }) => state === "running");
    const openContract = () => contractUI.open(contract.id);
    const openVerification = () => verificationUI.open(contract.id);
    const testFiles = snapshot ? [...new Set(snapshot.coverage.filter(({ check }) => check === "tests").flatMap(({ paths }) =>
      paths.filter((file) => state.data.testPolicy.files.includes(file))))] : [];
    const canCheck = active && snapshot?.stamp.fingerprint && !snapshot.busy && contract.scopeMatches;
    const simple = workspaceMode === "simple";
    const copyChoice = element("select", "");
    copyChoice.setAttribute("aria-label", tr("Development instruction language", "개발 지시 언어"));
    for (const [value, label] of [["en", tr("English", "영어")], ["ko", tr("Korean", "한국어")]]) {
      const option = element("option", "", label);
      option.value = value;
      copyChoice.append(option);
    }
    copyChoice.value = instructionLanguage || language;
    copyChoice.addEventListener("change", () => { instructionLanguage = copyChoice.value; });
    const verifyStatus = snapshot?.status === "stale" ? tr("Current evidence needed", "최신 근거 필요") :
      decision?.exception ? tr("Accepted with exception", "예외 수용") :
      decision && snapshot?.fresh ? tr("Accepted by user", "사용자 수용") :
      verified ? tr("Ready for judgment", "사용자 판단 대기") :
      approved ? tr("Verification pending", "검증 필요") : tr("Awaiting approval", "승인 대기");
    return group("div", "workflow-stages",
      stage(simple ? tr("1. Set up the task", "1. 작업 설정") : tr("Define", "정의"), approved ? tr("Approved", "승인됨") : tr("Approval needed", "승인 필요"), approved,
        contract ? group("div", "trace-card", element("strong", "", contract.spec.title), small(contract.spec.goal),
          small(tr("Protected targets ", "보호 대상 ") + contract.spec.protected.length + " · " +
            tr("Required checks ", "필수 검증 ") + contract.spec.requirements.filter(({ required }) => required).length)) :
          small(tr("Register a task or write a contract with a goal, allowed edits, protected targets and required checks.",
            "작업을 등록하거나 목표, 허용 범위, 보호 대상과 완료 조건을 계약에 정하세요.")),
        row(!simple && link(tr("Task Center", "작업 센터"), "tasks"),
          contract && button(tr("Open change contract", "변경 계약 열기"), openContract, approved ? "" : "primary"),
          button(tr("New change contract", "새 변경 계약"), contractUI.newDraft, contract ? "" : "primary"))),
      stage(simple ? tr("2. Develop with AI", "2. AI 개발") : tr("Develop", "개발"), blocked ? tr("Violation observed", "위반 확인") :
        needsActivation ? tr("Activation needed", "계약 활성화 필요") : changed > 0 ? tr("Changes observed", "변경 확인") :
          approved ? tr("Ready to develop", "개발 준비") : tr("Awaiting approval", "승인 대기"),
        Boolean(changed > 0 && snapshot.fresh && !blocked),
        small(running.length ? tr("Open MCP sessions ", "연결된 MCP 세션 ") +
          running.map(({ client }) => client || tr("Unknown client", "미확인 클라이언트")).join(", ") :
          tr("No running MCP session observed for this project.", "이 프로젝트에서 실행 중인 MCP 세션이 감지되지 않았습니다.")),
        changed !== null && group("div", "trace-card", element("strong", "", changed + tr(" changed paths", "개 변경 경로")),
          changed > 0 && list(snapshot.changes.slice(0, 3).map(({ path }) =>
            button(path, () => openLocation(path, 1), "path")), ""),
          !snapshot.fresh && small(tr("Revalidate before relying on contract classifications.", "계약 충족 여부는 재검증 후 확인하세요."))),
        row(link(simple ? tr("Connect AI", "AI 연결") : tr("Agent Hub", "에이전트 허브"), "agents"),
          link(simple ? tr("Changes", "변경 내역") : tr("Live Changes", "실시간 변경"), "live"),
          !simple && link(tr("Impact Analysis", "변경 영향 분석"), "impact"),
          needsActivation && !walkthroughOwnsActivation && contract.scopeMatches && act(tr("Activate approved contract", "승인된 계약 활성화"), async () => {
            await request("contract_decision", { input: { ...revisionOf(contract), version: contract.version, action: "activate" } });
          }, "primary"),
          active && copyChoice, active && act(tr("Copy development instructions", "개발 지시 복사"), () => copyInstructions(contract)))),
      stage(simple ? tr("3. Verify results", "3. 결과 검증") : tr("Verify", "검증"), verifyStatus, Boolean(verified && decision && !decision.exception),
        snapshot && element("p", "", snapshot.counts.verified + " / " + snapshot.counts.required +
          tr(" required checks verified", " 필수 조건 검증 완료")),
        snapshot?.overview.blocking > 0 && element("p", blocked ? "error" : "warning",
          snapshot.overview.blocking + tr(" items block verification", "개 항목 때문에 검증 완료할 수 없음") +
          (blocked ? " · " + boundaryCount + tr(" scope or protection violations", "개 수정 범위 또는 보호 위반") : "")),
        small(tr("Inspect code structure, evidence and outstanding checks before recording your decision.",
          "코드 구조, 검증 근거와 남은 검증을 확인하고 최종 판단을 기록하세요.")),
        row(approved && button(tr("Open Unified Verification", "통합 검증 열기"), openVerification, "primary"),
          canCheck && act(tr("Revalidate without tests", "테스트 없이 재검증"), async () => {
            await request("contract_validate", { input: { ...revisionOf(contract), version: contract.version }, runTests: false });
          }),
          !simple && link(tr("Architecture Guardian", "코드 구조 검사"), "architecture"),
          testFiles.length > 0 && active && button(tr("Review tests before running", "테스트 실행 전 확인"), () => verificationUI.open(contract.id, "", true)),
          approved && button(tr("Record user decision", "사용자 판단 기록"), openContract),
          snapshot?.fresh && contract.reportId && button(tr("Optional Arena review", "선택형 Arena 검토"), () => openArena(contract.id, contract.revision)))));
  }

  function walkthrough(demo) {
    const actions = {
      protect: [tr("Protect pricing", "가격 계산 보호"), tr("Add the price calculation file to the protected targets.", "가격 계산 파일을 보호 대상으로 지정하세요.")],
      approve: [tr("Approve walkthrough contract", "데모 변경 계약 승인"), tr("Approve the UI-only scope and capture a source baseline.", "UI 수정 범위를 승인하고 소스 기준점을 저장하세요.")],
      activate: [tr("Activate walkthrough contract", "데모 변경 계약 활성화"),
        tr("This revision is approved. Activate the contract to start Develop.", "현재 리비전의 승인이 끝났습니다. 계약을 활성화하면 개발로 넘어갑니다.")],
      apply: [tr("Apply sample TypeScript edit", "예제 TypeScript 수정 적용"), tr("Apply the prepared edit to the managed Inventory copy.", "관리되는 Inventory 사본에 준비된 수정을 적용하세요.")],
      inspect: [tr("Check actual changes", "실제 변경 검증"), tr("Compare the working files with the approved baseline without running tests.", "테스트 실행 없이 실제 파일과 승인한 기준점을 비교하세요.")],
      revalidate: [tr("Recheck current changes", "현재 변경 재검증"),
        tr("Source changed after the last report. Recheck the current files before approving tests or recording a decision.",
          "이전 보고서 이후 소스가 바뀌었습니다. 테스트 승인이나 최종 판단 전에 현재 파일을 다시 확인하세요.")],
      diagnose: demo.scenario === "violation"
        ? [tr("Repair protected pricing edit", "보호 가격 계산 수정 복구"), tr("Compare the protected path, then restore its original price calculation.", "보호 경로를 확인하고 원래 가격 계산을 복구하세요.")]
        : [tr("Review required test", "필수 테스트 확인"), tr("The verification report records a required test that has not run.", "검증 보고서에 아직 실행하지 않은 필수 테스트가 있습니다.")],
      test: [tr("Authorize and run test", "테스트 승인 및 실행"), tr("Allow this run of the listed Inventory test and collect its actual result.", "표시된 Inventory 테스트의 이번 실행을 승인하고 실제 결과를 확인하세요.")],
      review: [tr("Review verification result", "검증 결과 확인"), tr("Check that test execution evidence resolved the missing-test gap.", "테스트 실행 근거로 미실행 사각지대가 해소됐는지 확인하세요.")],
      decide: [tr("Accept walkthrough result", "데모 검증 결과 수용"), tr("Record your final decision for the verified source.", "검증한 소스에 대한 최종 판단을 기록하세요.")],
    };
    const action = actions[demo.phase];
    const next = action && act(action[0], async () => {
      await request("guided_demo_action", { input: { action: "continue", version: demo.version, token: demo.token } });
    }, "primary");
    if (next) { next.id = "walkthrough-next"; next.disabled ||= demo.busy; }
    const snapshot = demo.snapshot;
    const missing = snapshot?.gaps.find(({ kind, status }) => kind === "test-not-run" && status !== "resolved");
    const resolved = snapshot?.gaps.find(({ kind, status }) => kind === "test-not-run" && status === "resolved");
    const violates = snapshot?.changes.filter(({ classification }) => classification === "protected") ?? [];
    const tests = snapshot?.evidence.filter(testWasObserved) ?? [];
    const start = (scenario, label) => act(label, async () => {
      await request("guided_demo_action", { input: { action: "start", scenario, version: demo.version } });
      selected = "";
    }, demo.phase === "request" && scenario === "normal" ? "primary" : "");
    return group("section", "panel pad stack workflow-demo",
      group("div", "verification-heading", element("h2", "", tr("Inventory walkthrough", "Inventory 안내형 데모")),
        element("span", "chip", tr("Scripted demo", "스크립트 데모"))),
      demo.phase === "request" && small(tr("Update the inventory display while keeping pricing and the public report intact.",
        "가격 계산과 공개 보고서를 유지하면서 재고 표시를 바꾸는 작업입니다.")),
      demo.phase === "protect" && code("src/service/value.ts"),
      demo.phase === "approve" && group("div", "trace-card", small(tr("Allowed directory", "허용 디렉터리")), code("src/ui"),
        small(tr("Protected price calculation", "보호된 가격 계산")), code("src/service/value.ts")),
      action && element("p", "", action[1]),
      demo.phase === "blocked" && element("p", "warning", demo.reason === "evidence"
        ? tr("Inspect the current evidence and recorded decision before continuing.", "계속하기 전에 현재 근거와 기록된 판단을 확인하세요.")
        : tr("The walkthrough contract changed. Open the current contract or start a new scenario.",
          "안내형 데모 계약이 변경됐습니다. 현재 계약을 열거나 새 시나리오를 시작하세요.")),
      demo.phase === "complete" && element("p", "success", tr("Your decision was recorded.", "사용자 판단이 저장됐습니다.")),
      snapshot && snapshot.changes.length > 0 && list(snapshot.changes.map(({ path, classification }) =>
        row(button(path, () => openLocation(path, 1), "path"),
          classification === "protected" && element("span", "chip error", tr("Protected edit", "보호 대상 수정")),
          snapshot.fresh && demo.contract?.reportId && button(tr("Compare file change", "파일 변경 비교"),
            () => verificationUI.openDiff(demo.contract.id, path, demo.contract.reportId)))), ""),
      violates.length > 0 && element("p", "error", tr("A protected pricing change was observed.", "보호된 가격 계산 변경이 확인됐습니다.")),
      missing && snapshot.fresh && element("p", "warning", tr("Required test not executed", "필수 테스트 미실행") + " · test/inventory.test.mjs"),
      demo.phase === "test" && code("node --test test/inventory.test.mjs"),
      resolved && snapshot.fresh && element("p", "success", tr("Missing-test gap resolved", "테스트 미실행 사각지대 해소")),
      tests.length > 0 && snapshot.fresh && list(tests.map(({ cases, exitCode }) => small(tr("Recorded test exit code ", "기록된 테스트 종료 코드 ") +
        exitCode + (cases?.length ? " · " + cases.map(({ file, counts }) => file + " " + counts.passed + "/" + counts.tests).join(", ") : ""))), ""),
      row(next, demo.contract && button(tr("Open walkthrough contract", "데모 변경 계약 열기"), () => contractUI.open(demo.contract.id)),
        snapshot && demo.contract.reportId && button(tr("Open walkthrough evidence", "데모 검증 근거 열기"), () => verificationUI.open(demo.contract.id))),
      demo.phase === "request" || demo.phase === "blocked" || demo.phase === "complete"
        ? row(start("normal", tr("Start guided demo", "안내형 데모 시작")), start("violation", tr("Start protected-edit demo", "보호 위반 데모 시작")))
        : disclosure(tr("Switch demo scenario", "데모 시나리오 전환"),
          small(tr("The next scenario starts a new contract and keeps the previous history.", "새 시나리오는 새 계약을 만들고 이전 기록은 보존합니다.")),
          row(start("normal", tr("Start guided demo", "안내형 데모 시작")), start("violation", tr("Start protected-edit demo", "보호 위반 데모 시작")))));
  }

  async function view() {
    const data = await request("contract_list");
    const demo = data.demo && await request("guided_demo_status");
    const current = data.items.find(({ id }) => id === selected) ??
      data.items.find(({ id }) => id === demo?.contract?.id) ??
      data.items.find(({ status }) => status !== "cancelled" && status !== "accepted") ?? data.items[0];
    const contract = current && (await request("contract_detail", { input: { id: current.id } })).contract;
    const snapshot = contract?.approvedAt && contract.status !== "cancelled" ?
      await request("verification_snapshot", { input: revisionOf(contract) }) : null;
    freshnessCheck = snapshot?.fresh && contract.reportId ? revisionOf(contract) : null;
    return group("div", "stack",
      message && group("p", "notice", message),
      demo && walkthrough(demo),
      current && choice(data.items, current.id),
      contractStages(contract, snapshot, demo?.phase === "activate" && demo.contract?.id === contract?.id));
  }

  let checking = false;
  setInterval(async () => {
    if (state.view !== "workflow" || !freshnessCheck || busy || checking ||
      document.activeElement?.matches("select, input, textarea")) return;
    checking = true;
    try {
      const { validation } = await request("contract_detail", { input: { ...freshnessCheck, section: "validation" } });
      if (!validation?.fresh && state.view === "workflow" && !busy) void render();
    } catch { if (state.view === "workflow" && !busy) void render(); }
    finally { checking = false; }
  }, 5000);

  return { view, editing: () => busy };
}
