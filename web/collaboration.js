import { language, t } from "/i18n.js";

export function collaborationViews({ request, render, refresh, navigate, state, element, group, card, button, list, disclosure, time, openContract }) {
  const draft = { memoryQuery: "", memoryKind: "", memoryEdit: null, task: "", taskFilter: "", handoff: "", preview: null,
    agent: "codex", probe: {}, setup: null, contextInput: null, context: null };
  const status = {
    planned: t("계획됨"), in_progress: t("진행 중"), blocked: t("진행 차단"), ready_for_handoff: t("인수인계 준비"),
    awaiting_verification: t("검증 대기"), completed: t("완료"), cancelled: t("취소"),
  };
  const names = { codex: "Codex", "claude-code": "Claude Code", antigravity: "Antigravity", human: t("사용자"), unknown: t("미확인") };
  const kinds = {
    purpose: t("목적"), rule: t("개발 규칙"), decision: t("설계 결정"), feature: t("기능 설명"), constraint: t("제약"),
    issue: t("알려진 문제"), change: t("변경 기록"), test: t("테스트 기록"), next: t("후속 작업"),
  };
  const origin = { "user-definition": t("사용자 정의"), "user-report": t("사용자 기록"), "agent-report": t("에이전트 기록") };
  const lines = (text) => [...new Set(text.split(/\r?\n|,/).map((line) => line.trim()).filter(Boolean))];
  const optional = (value) => value.trim() || undefined;
  const input = (name, label, value = "", options = {}) => {
    const field = options.rows ? element("textarea") : element("input");
    field.name = name;
    field.setAttribute("aria-label", label);
    field.value = value;
    if (options.rows) field.rows = options.rows;
    if (options.type) field.type = options.type;
    if (options.max) field.maxLength = options.max;
    if (options.minimum !== undefined) field.min = String(options.minimum);
    if (options.maximum !== undefined) field.max = String(options.maximum);
    field.required = options.required ?? false;
    return group("label", "field", element("span", "kicker", label), field);
  };
  const choices = (name, label, options, selected) => {
    const field = element("select");
    field.name = name;
    field.setAttribute("aria-label", label);
    for (const [value, label] of options) {
      const option = element("option", "", label);
      option.value = value;
      field.append(option);
    }
    field.value = selected ?? options[0]?.[0] ?? "";
    return group("label", "field", element("span", "kicker", label), field);
  };
  const form = (label, fields, submit) => {
    const action = element("button", "primary", label);
    action.type = "submit";
    const output = element("p", "error small");
    output.setAttribute("role", "alert");
    const control = group("form", "stack compact-form", ...fields, group("div", "row", action, output));
    control.addEventListener("submit", async (event) => {
      event.preventDefault();
      action.disabled = true;
      output.textContent = "";
      try { await submit(Object.fromEntries(new FormData(control))); }
      catch (error) { output.textContent = error.message; }
      finally { action.disabled = false; }
    });
    return control;
  };
  const call = (name, args = {}) => request("collab_" + name, { input: args });
  const showError = (error) => { state.message = error.message; void render(); };
  const action = (label, run, classes) => button(label, async (event) => {
    event.currentTarget.disabled = true;
    const target = event.currentTarget;
    try { await run(); } catch (error) { showError(error); }
    finally { target.disabled = false; }
  }, classes);
  const readList = (values, placeholder = t("표시할 기록이 없습니다.")) => list(values.map((value) => element("span", "wrap", value)), placeholder);
  const fileList = (values) => list(values.map((value) => element("code", "path", value)), t("등록된 경로가 없습니다."));
  const label = (agent) => names[agent] ?? agent;

  async function memory() {
    const result = await call("memory", { query: draft.memoryQuery, kind: draft.memoryKind || undefined });
    const selected = draft.memoryEdit;
    const search = form(t("검색"), [
      input("query", t("기억 검색"), draft.memoryQuery),
      choices("kind", t("기록 유형 필터"), [["", t("모든 유형")], ...Object.entries(kinds)], draft.memoryKind),
    ], async ({ query, kind }) => { draft.memoryQuery = query; draft.memoryKind = kind; await render(); });
    const kind = choices("kind", t("유형"), Object.entries(kinds), selected?.kind ?? "rule");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.name = "attachGuardian";
    const attach = group("label", "row", checkbox, element("span", "", t("현재 Guardian 결과 첨부")));
    const showAttach = () => {
      const isTest = kind.querySelector("select").value === "test";
      attach.hidden = !isTest;
      checkbox.disabled = !isTest;
    };
    kind.querySelector("select").addEventListener("change", showAttach);
    showAttach();
    const create = form(selected ? t("기억 변경 저장") : t("기억 저장"), [
      kind,
      input("title", t("기억 제목"), selected?.title, { required: true, max: 140 }),
      input("body", t("기억 내용"), selected?.body, { rows: 5, required: true, max: 1800 }),
      input("files", t("관련 파일 경로"), selected?.files.join(", "), { rows: 2 }),
      input("symbols", t("관련 심볼 ID"), selected?.symbols.join(", ")),
      attach,
    ], async (data) => {
      await call("record_memory", { kind: data.kind, title: data.title, body: data.body, files: lines(data.files), symbols: lines(data.symbols),
        ...(data.attachGuardian ? { attachGuardian: true } : {}),
        ...(selected ? { id: selected.id, revision: selected.revision } : {}) });
      draft.memoryEdit = null;
      await refresh(true);
    });
    const items = result.items.map((item) => group("div", "stack",
      group("div", "split", element("strong", "wrap", item.title), element("span", "chip", kinds[item.kind])),
      element("p", "wrap preline", item.body),
      group("div", "row", element("span", "chip", origin[item.source]),
        element("span", item.freshness.state === "review" ? "warning small" : "muted small",
          item.freshness.state === "review" ? t("현재 코드와 대조 필요") : t("기록 기준과 일치")),
        element("span", "small muted", item.lastAuthor.label + " · " + time(item.updatedAt))),
      item.files.length && element("p", "path", item.files.join(" · ")),
      item.verification && element("p", item.verificationCurrent ? "small muted" : "small warning",
        t("Guardian 결과 · ") + time(item.verification.at) + " · " + (item.verification.testsRun ? t("테스트 종료 코드 ") + (item.verification.testExitCode ?? t("없음")) : t("테스트 미실행")) +
          (item.verificationCurrent ? "" : t(" · 이전 코드 기준"))),
      group("div", "row", button(t("편집"), () => { draft.memoryEdit = item; void render(); }))));
    return group("div", "columns",
      card(t("프로젝트 기록 ") + result.total, search, list(items, t("저장된 기록이 없습니다."))),
      card(selected ? t("기억 편집") : t("기억 추가"), create,
        selected && button(t("편집 닫기"), () => { draft.memoryEdit = null; void render(); })));
  }

  async function tasks() {
    const queue = await call("tasks", { status: draft.taskFilter || undefined });
    const filter = choices("status", t("작업 상태 필터"), [["", t("모든 작업")], ["active", t("활성 작업")], ...Object.entries(status)], draft.taskFilter);
    filter.querySelector("select").addEventListener("change", (event) => {
      draft.taskFilter = event.target.value; draft.task = ""; void render();
    });
    const create = form(t("작업 저장"), [
      input("title", t("작업 제목"), "", { required: true, max: 140 }),
      input("request", t("최초 요청"), "", { required: true, rows: 3, max: 1800 }),
      input("goal", t("작업 목표"), "", { required: true, rows: 2, max: 900 }),
      choices("owner", t("담당 에이전트"), Object.entries(names), "codex"),
      input("files", t("대상 파일 경로"), "", { rows: 2 }),
      input("symbols", t("대상 심볼 ID"), ""),
      input("impact", t("예상 영향 범위"), "", { max: 700 }),
      input("remaining", t("남은 단계"), "", { rows: 3 }),
    ], async (data) => {
      const row = await call("start", {
        title: data.title, request: data.request, goal: data.goal, owner: data.owner,
        files: lines(data.files), symbols: lines(data.symbols), impact: optional(data.impact), remaining: lines(data.remaining),
      });
      draft.task = row.id;
      draft.taskFilter = "";
      await refresh(true);
    });
    const rows = queue.items.map((item) => group("div", "split", group("div", "trace-card",
      element("strong", "wrap", item.title), element("span", "small muted", label(item.owner) + " · " + status[item.status])),
      button(t("작업 보기"), () => { draft.task = item.id; void render(); })));
    const saved = draft.task ? await call("task", { id: draft.task }) : null;
    const details = [];
    if (saved) {
      const { task, changes } = saved;
      const terminal = ["completed", "cancelled"].includes(task.status);
      const progress = form(t("진행 저장"), [
        choices("status", t("상태 변경"), Object.entries(status).filter(([value]) => value !== "completed"), task.status),
        input("completed", t("완료에 추가할 단계"), "", { rows: 2 }),
        input("remaining", t("현재 남은 단계"), task.remaining.join("\n"), { rows: 3 }),
        input("risks", t("오류와 위험 요소"), task.risks.join("\n"), { rows: 2 }),
        input("note", t("진행 메모"), "", { max: 500 }),
      ], async (data) => {
        await call("progress", { id: task.id, revision: task.revision, status: data.status,
          completed: lines(data.completed), remaining: lines(data.remaining), risks: lines(data.risks), note: optional(data.note) });
        await refresh(true);
      });
      const transfer = form(t("인수인계 저장"), [
        choices("to", t("다음 에이전트"), Object.entries(names).filter(([key]) => key !== task.owner && key !== "unknown")),
        input("next", t("이어갈 내용"), "", { rows: 2, max: 750 }),
      ], async (data) => {
        const packet = await call("create_handoff", { taskId: task.id, revision: task.revision, to: data.to, next: optional(data.next) });
        draft.handoff = packet.id;
        navigate("handoff");
      });
      details.push(card(task.title,
        group("div", "row", element("span", "chip", label(task.owner)), element("span", "chip", status[task.status]),
          task.verificationCurrent && element("span", "chip success", t("Guardian 근거 확인")),
          task.status === "completed" && !task.verificationCurrent && element("span", "chip warning", t("현재 코드 재검증 필요"))),
        element("p", "wrap preline", task.goal),
        disclosure(t("최초 요청"), element("p", "wrap preline", task.request)),
        task.impact && element("p", "muted wrap", task.impact),
        disclosure(t("대상과 Git 변경"), fileList(task.files), element("span", "path", t("기준 커밋 ") + (changes.baseCommit?.slice(0, 12) ?? t("미확인"))),
          fileList(changes.files.map(({ path, status }) => status.trim() + " " + path))),
        disclosure(t("완료 ") + task.completed.length + t(" · 남음 ") + task.remaining.length,
          readList(task.completed), readList(task.remaining)),
        group("div", "row",
          button(language === "ko" ? "작업의 변경 계약" : "Task contracts", () => openContract(task.id)),
          button(t("Code Map에서 대상 보기"), () => { state.taskOverlay = task.id; state.node = task.files[0] ? "file:" + task.files[0] : undefined; state.mode = "files"; state.query = ""; state.folder = ""; navigate("map"); }),
          button(t("컨텍스트 보기"), () => {
            draft.contextInput = { taskId: task.id, maxBytes: 8500 };
            draft.context = null;
            navigate("context");
          }),
          !terminal && task.status !== "planned" && action(t("완료 검증 요청"), async () => {
            await call("finish", { id: task.id, revision: task.revision });
            await refresh(true);
          }),
          action(t("충돌 위험 확인"), async () => {
            const result = await call("conflicts", { taskId: task.id });
            draft.conflicts = { id: task.id, result };
            await render();
          }))));
      if (draft.conflicts?.id === task.id) {
        const conflicts = draft.conflicts.result;
        details.push(card(t("충돌 확인"),
          element("p", conflicts.actualGitConflicts.length ? "error" : "muted", t("Git 미병합 경로 ") + conflicts.actualGitConflicts.length),
          fileList(conflicts.actualGitConflicts),
          readList(conflicts.overlap.map(({ title, files, symbols }) => title + " · " + [...files, ...symbols].join(", ")), t("등록된 작업 대상 중첩이 없습니다.")),
          conflicts.baselineChanged && element("p", "warning", t("작업 시작 이후 Git 기준점이 변경되었습니다.")),
          conflicts.workingChangesAtRisk.length && fileList(conflicts.workingChangesAtRisk.map(({ path }) => path))));
      }
      if (!terminal) details.push(card(t("진행 상태 기록"), progress),
        task.status !== "planned" && card(t("다음 에이전트에게 전달"), transfer));
    }
    return group("div", "columns",
      group("div", "stack", card(t("작업 목록 ") + queue.total, filter, list(rows, t("등록된 작업이 없습니다."))), card(t("새 작업"), create)),
      group("div", "stack", ...(details.length ? details : [card(t("작업 상세"), element("p", "muted", t("목록에서 작업을 선택하세요.")))])));
  }

  async function handoff() {
    const queue = await call("handoffs");
    const chosen = draft.handoff || queue.items[0]?.id;
    const select = choices("id", t("인수인계 선택"), queue.items.map((row) => [row.id, row.title + " · " + label(row.to)]), chosen);
    select.querySelector("select").addEventListener("change", (event) => { draft.handoff = event.target.value; void render(); });
    if (!chosen) return card(t("인수인계"), element("p", "muted", t("작업의 진행 내용을 기록한 뒤 Task Center에서 인수인계를 저장할 수 있습니다.")), button(t("Task Center 열기"), () => navigate("tasks")));
    const result = await call("handoff", { id: chosen });
    const packet = result.handoff;
    const instructions = ["Open this project's CodeMind MCP server in a new session.",
      "Call get_handoff_context with id " + packet.id + ". Review freshness, project rules, Git changes and verification.",
      "With Collaboration write access, call accept_handoff with the displayed revision before continuing.",
      "Work from the remaining steps and verify the current code before recording completion."].join("\n");
    const progress = element("progress", "handoff-progress");
    progress.max = packet.completed.length + packet.remaining.length || 1;
    progress.value = packet.completed.length;
    progress.setAttribute("aria-label", t("완료된 단계"));
    const checkItems = (items, completed) => list(items.map((item) => group("div", "row",
      element("span", completed ? "success" : "warning", completed ? "✓" : "○"), element("span", "wrap", item))), t("기록된 단계가 없습니다."));
    return group("div", "stack handoff-board", select,
      result.freshness.state === "review" && element("p", "notice", t("저장 뒤 코드 또는 Git 기준점이 변경되었습니다. 현재 근거를 확인하세요.")),
      result.taskRevisionChanged && element("p", "notice", t("저장 뒤 작업 기록이 갱신되었습니다.")),
      card(label(packet.from) + t("에서 전달"), group("div", "split", element("h3", "", packet.title),
        element("span", "chip success", packet.status === "accepted" ? t("수락됨") : t("저장됨"))),
        element("p", "wrap preline", packet.goal), progress,
        element("span", "small muted", progress.value + " / " + (packet.completed.length + packet.remaining.length) + t("단계 완료")),
        checkItems(packet.completed, true), checkItems(packet.remaining, false)),
      group("section", "panel pad stack handoff-context",
        element("h2", "", t("공유 작업 컨텍스트")),
        group("div", "row", ...[packet.files.length + t("개 파일"), packet.symbols.length + t("개 심볼"), packet.rules.length + t("개 규칙"),
          packet.changes.files.length + t("개 Git 변경")].map((text) => element("span", "chip", text))),
        element("code", "path", t("기준 커밋 ") + (packet.stamp.commit?.slice(0, 12) ?? t("미확인")) + t(" · 인덱스 ") +
          (packet.stamp.indexRevision === undefined ? "" : t("리비전 ") + packet.stamp.indexRevision + " · ") + packet.stamp.fingerprint.slice(0, 10)),
        disclosure(t("파일과 규칙"), fileList(packet.files), readList(packet.rules.map(({ title, body }) => title + " · " + body))),
        disclosure(t("Git 변경"), fileList(packet.changes.files.map(({ path, status }) => status.trim() + " " + path))),
        disclosure(t("검증 범위와 위험"), readList([...packet.risks, ...packet.unchecked]),
          element("p", result.verificationCurrent ? "small muted" : "small warning", packet.verification ?
            t("Guardian 테스트 종료 코드 ") + (packet.verification.testExitCode ?? t("미실행")) + (result.verificationCurrent ? "" : t(" · 이전 코드 기준")) :
            t("이 작업과 일치하는 Guardian 결과가 없습니다."))),
        group("div", "row", element("code", "path", packet.id),
          action(language === "en" ? "Copy handoff ID" : t("인수인계 ID 복사"), () => navigator.clipboard.writeText(packet.id)),
          action(language === "en" ? "Copy recipient instructions" : t("수신 지침 복사"), () => navigator.clipboard.writeText(instructions))),
        packet.author?.label === "Demo fixture" && element("p", "small muted", language === "en" ?
          "Prepared demo record. No model ran this task." : t("데모에서 준비한 기록입니다. 실제 모델 호출은 없었습니다."))),
      card(label(packet.to) + t("에서 이어갈 작업"), element("p", "wrap preline", packet.next),
        packet.status === "ready" && action(t("이 작업 수락"), async () => {
          await call("accept", { id: packet.id, revision: packet.revision });
          await refresh(true);
        }, "primary"),
        packet.status === "accepted" && element("p", "success", t("수락 기록 ") + packet.acceptedBy.label + " · " + time(packet.acceptedAt)),
        group("div", "row", button(t("Task Center에서 열기"), () => { draft.task = packet.taskId; navigate("tasks"); }),
          button(language === "ko" ? "작업의 변경 계약" : "Task contracts", () => openContract(packet.taskId)))));
  }

  async function context() {
    if (draft.contextInput && !draft.context) draft.context = await call("context", draft.contextInput);
    const last = draft.contextInput ?? {};
    const levels = { summary: t("요약"), evidence: t("근거"), source: t("코드"), legacy: t("기존 응답") };
    const level = element("select");
    level.name = "level";
    level.setAttribute("aria-label", t("응답 수준"));
    for (const [id, label] of Object.entries(levels)) {
      const option = element("option", "", label);
      option.value = id;
      level.append(option);
    }
    level.value = last.level ?? "legacy";
    const include = element("input");
    include.type = "checkbox";
    include.name = "includeCode";
    include.checked = !!last.includeCode;
    const query = form(t("컨텍스트 계산"), [
      input("query", t("요청 또는 키워드"), last.query, { max: 350 }),
      input("symbol", t("정확한 심볼 이름"), last.symbol),
      input("file", t("프로젝트 상대 경로"), last.file),
      input("max", t("최대 JSON 바이트"), last.maxBytes ?? 8500, { type: "number", minimum: 1024, maximum: 24000 }),
      input("depth", t("탐색 깊이"), last.depth ?? 2, { type: "number", minimum: 0, maximum: 4 }),
      group("label", "row", element("span", "", t("응답 수준")), level),
      group("label", "row", include, element("span", "", t("제한된 코드 발췌 포함"))),
    ], async (data) => {
      draft.contextInput = { query: optional(data.query), symbol: optional(data.symbol), file: optional(data.file),
        taskId: last.taskId, maxBytes: Number(data.max), depth: Number(data.depth), includeCode: data.includeCode === "on",
        level: data.level === "legacy" ? undefined : data.level };
      draft.context = await call("context", draft.contextInput);
      await render();
    });
    const result = draft.context;
    const resultPanel = result ? card(t("전달 컨텍스트"),
      group("div", "row", element("span", "chip", result.bytes.toLocaleString() + " / " + result.maxBytes.toLocaleString() + " B"),
        element("span", "chip", result.items.length + " / " + result.total + t("개 후보")),
        element("span", result.index.revision === state.data.status.revision ? "small muted" : "small warning", t("인덱스 ") + result.index.revision)),
      result.packet && group("div", "row", element("span", "chip", levels[result.packet.level]),
        element("span", "small muted", result.packet.elapsedMs + " ms · " + (result.packet.duplicate ? t("앞서 조회한 패킷") : t("새 패킷"))),
        element("code", "small path", result.packet.fingerprint.slice(0, 12))),
      element("p", "small muted", t("중복 ") + result.excluded.duplicate + t(" · 범위 밖 ") + result.excluded.outsideScope +
        t(" · 낮은 관련도 ") + result.excluded.lowerRelevance + t(" · 생략된 발췌 ") + result.excluded.contentOmitted + t(" · 다음 페이지 ") + result.excluded.deferred),
      list(result.items.map((item) => group("div", "stack",
        group("div", "split", element("strong", "wrap", item.name), element("span", "chip", item.evidence)),
        item.symbol && element("span", "path small", item.symbol.name + (item.relation ? " · " + item.relation : "")),
        item.signature && element("code", "path small", item.signature),
        item.path?.length && element("span", "small path", item.path.map(({ file, line, imports }) => file + ":" + line +
          (imports ? " → " + imports : "")).join(" · ")),
        element("span", item.review ? "warning small" : "muted small", item.reason + (item.review ? t(" · 현재 코드와 대조 필요") : "")),
        item.snippet && element("pre", "output", item.snippet),
        item.location && button(t("Code Map에서 열기"), () => {
          state.node = "file:" + item.location.file; state.mode = "files"; state.query = ""; state.folder = "";
          state.sourceLine = item.location.line; navigate("map");
        }))), t("관련 후보가 없습니다.")),
      result.nextOffset !== null && action(t("다음 페이지"), async () => {
        draft.context = await call("context", { ...draft.contextInput, offset: result.nextOffset, expectedFingerprint: result.index.fingerprint });
        await render();
      }),
      result.packet?.nextLevel && action(levels[result.packet.nextLevel] + t(" 더 보기"), async () => {
        draft.contextInput = { ...draft.contextInput, level: result.packet.nextLevel };
        draft.context = await call("context", { ...draft.contextInput, expectedFingerprint: result.index.fingerprint });
        await render();
      })) : card(t("전달 컨텍스트"), element("p", "muted", t("대상 파일 또는 심볼을 지정해 관련 근거를 확인하세요.")));
    return group("div", "columns", card(t("선별 범위"), last.taskId && element("span", "chip", t("선택한 작업에 연결됨")), query), resultPanel);
  }

  async function agents(existing) {
    const hub = await request("collab_agents");
    const embedded = document.documentElement.dataset.embedded === "true";
    const tr = (en, ko) => language === "ko" ? ko : en;
    const provider = { codex: "OpenAI", "claude-code": "Anthropic", antigravity: "Google" };
    const install = { codex: "https://developers.openai.com/codex/cli", "claude-code": "https://code.claude.com/docs/en/setup", antigravity: "https://antigravity.google/download" };
    const external = (label, href) => Object.assign(element("a", "small", label), { href, target: "_blank", rel: "noreferrer" });
    const picker = choices("agent", t("연결할 에이전트"), hub.profiles.map(({ id, name }) => [id, name]), draft.agent);
    picker.querySelector("select").addEventListener("change", (event) => { draft.agent = event.target.value; draft.preview = null; void render(); });
    const profiles = hub.profiles.filter(({ id }) => !embedded || id === draft.agent).map((profile) => {
      const config = profile.configuration;
      const writes = element("input");
      writes.type = "checkbox";
      const selected = draft.preview?.agent === profile.id && draft.preview.root === hub.root ? draft.preview : null;
      const toolProfile = element("select");
      toolProfile.setAttribute("aria-label", t("MCP 도구 프로필"));
      for (const [id, label] of Object.entries({ essential: "Essential", collaboration: "Collaboration", full: "Full" })) {
        const option = element("option", "", label);
        option.value = id;
        toolProfile.append(option);
      }
      toolProfile.value = selected?.profile ?? config.profile ?? (embedded ? "essential" : "full");
      writes.checked = selected?.writes ?? config.writeTools;
      const toggleWrites = () => { writes.disabled = toolProfile.value === "essential"; };
      toolProfile.addEventListener("change", toggleWrites);
      toggleWrites();
      const prepare = (operation) => action({ register: t("등록 미리보기"), update: t("프로필 변경 미리보기"), remove: t("해제 미리보기") }[operation], async () => {
        const input = { agent: profile.id, action: operation, profile: toolProfile.value, writes: writes.checked && !writes.disabled };
        draft.preview = { ...input, ...(await call("setup_preview", input)), root: hub.root };
        await render();
      });
      const probe = draft.probe[profile.id];
      const readyToProbe = config.managed && config.valid && config.scopeMatches && !selected;
      const probeTarget = JSON.stringify([hub.root, hub.scope, config.profile, config.writeTools]);
      const currentProbe = readyToProbe && probe?.target === probeTarget;
      const setup = draft.setup?.agent === profile.id && draft.setup.root === hub.root && draft.setup;
      const probeButton = action(t("로컬 MCP 검사"), async () => {
        draft.probe[profile.id] = { ...await call("setup_probe", { agent: profile.id }), target: probeTarget };
        await render();
      }, readyToProbe && !currentProbe ? "primary" : "");
      probeButton.disabled = !readyToProbe;
      probeButton.setAttribute("aria-describedby", "agent-probe-" + profile.id);
      const checkMessage = currentProbe
        ? probe.tools + tr(" tools · ", "개 도구 · ") + probe.milliseconds + " ms · " + time(probe.at)
        : selected ? tr("Review and apply the preview to enable the local check.", "로컬 점검을 하려면 미리보기를 검토하고 적용하세요.")
          : readyToProbe ? tr("Project registration is ready. Verify the local MCP connection here.", "프로젝트 등록이 완료되었습니다. 여기에서 로컬 MCP 연결을 점검하세요.")
            : config.managed ? tr("Preview and apply a configuration update for this project and scope.", "현재 프로젝트와 분석 범위에 맞춰 설정 변경을 미리 보고 적용하세요.")
              : config.registered ? tr("This entry is managed outside CodeMind. Check it in the agent.", "CodeMind 외부에서 관리하는 설정입니다. 해당 에이전트에서 확인하세요.")
                : tr("Choose an MCP profile, then preview and apply project registration.", "MCP 프로필을 선택한 다음 프로젝트 등록을 미리 보고 적용하세요.");
      return card(profile.name,
        group("div", "row", element("span", "small muted", provider[profile.id]), element("span", "chip", profile.installed ? t("설치 감지") : t("설치 미감지")),
          element("span", "chip", config.registered ? t("프로젝트 등록됨") : t("프로젝트 미등록")),
          config.profile && element("span", "chip", { essential: "Essential", collaboration: "Collaboration", full: "Full" }[config.profile]),
          selected && element("span", "chip warning", tr("Awaiting configuration approval", "설정 승인 대기")),
          currentProbe && element("span", "chip success", t("로컬 MCP 확인")),
          profile.lastSuccess && element("span", "chip success", t("에이전트 도구 호출 관측"))),
        group("div", "stack agent-check",
          group("div", "row", element("strong", "", tr("Local connection", "로컬 연결")), probeButton),
          Object.assign(element("p", "small muted", checkMessage), { id: "agent-probe-" + profile.id }),
          element("strong", "", tr("Observed calls from agent sessions", "에이전트 세션에서 관측된 호출")),
          element("p", "small muted", profile.lastSuccess ? t("최근 실제 성공 ") + time(profile.lastSuccess)
            : tr("No successful call from this agent observed. In a new agent session, ask it to call get_index_status.",
              "이 에이전트의 성공한 호출 기록이 없습니다. 새 에이전트 세션에서 get_index_status 호출을 요청하세요.")),
          element("p", "small muted", tr("The local check runs no AI model. Check sign-in and quota in the external app.",
            "로컬 점검은 AI 모델을 호출하지 않습니다. 로그인과 할당량은 외부 앱에서 확인하세요.")),
          element("p", "small muted", tr("Work verification comes from the current contract and evidence. MCP activity identifies the reported client name.",
            "작업 검증은 현재 계약과 검증 근거에서 확인하세요. MCP 활동은 클라이언트가 제공한 이름으로 표시합니다."))),
        element("span", "path", profile.configPath),
        element("p", config.error ? "error small" : "muted small", config.error ??
          (config.registered ? config.valid ? config.writeTools ? t("설정 검증 통과 · 쓰기 허용") : t("설정 검증 통과 · 조회 전용") : t("설정 경로를 확인하세요.") : profile.advice)),
        element("p", "small muted", t("최근 호출 ") + time(profile.lastCall) + t(" · 성공 ") + profile.successfulCalls + t(" · 실패 ") + profile.failedCalls),
        profile.lastError && element("p", "small error", profile.lastError),
        profile.recentTask && element("span", "small muted", t("작업 ") + profile.recentTask.title),
        config.valid && !config.scopeMatches && element("p", "warning", t("등록된 MCP 분석 범위가 현재 워크스페이스와 다릅니다. 미리보기에서 갱신할 수 있습니다.")),
        setup && element("p", "small success", t(setup.registered ? t("CodeMind 설정 저장됨") : t("CodeMind 설정 해제됨")) +
          (setup.backup ? " · .codemind/" + setup.backup : "")),
        disclosure(t("설정과 등록"),
          group("div", "row", external(t("공식 설정 문서"), profile.docs), external(t("설치 안내"), install[profile.id])),
          (!config.registered || config.managed) && group("label", "row", element("span", "small", t("MCP 도구 프로필")), toolProfile),
          (!config.registered || config.managed) && group("label", "row", writes, element("span", "small", t("작업·인수인계 쓰기 허용"))),
          !config.registered && prepare("register"), config.managed && prepare("update"), config.managed && prepare("remove"),
          disclosure(t("수동 설정"), element("pre", "output", profile.snippet),
            action(t("설정 복사"), () => navigator.clipboard.writeText(profile.snippet))),
          element("p", "small muted", t("프로필 변경 후 에이전트의 MCP를 다시 연결하거나 새 세션을 여세요."))),
        selected && group("div", "stack setup-preview",
          element("p", "small warning", t(selected.change) + " · " + selected.path),
          element("p", "small muted", selected.backup ? t("적용 전 현재 설정을 로컬에 백업합니다.") : t("새 프로젝트 설정 파일을 작성합니다.")),
          element("pre", "output", selected.entry),
          group("div", "row", action(t("이 변경 적용"), async () => {
            draft.setup = { agent: selected.agent, root: hub.root, ...await call("setup_apply", { agent: selected.agent, action: selected.action, profile: selected.profile,
              writes: selected.writes, expectation: selected.expectation }) };
            delete draft.probe[selected.agent];
            draft.preview = null;
            await refresh(true);
          }, "primary"), button(t("미리보기 닫기"), () => { draft.preview = null; void render(); }))));
    });
    return group("div", "stack", card(t("에이전트 연결"), embedded && picker, element("code", "path", hub.root),
      element("p", "small muted", t("외부 에이전트는 MCP가 반환한 프로젝트 데이터를 제공업체로 전달할 수 있습니다."))),
      group("div", embedded ? "stack" : "agent-profiles", ...profiles), existing);
  }

  return { memory, tasks, handoff, context, agents };
}
