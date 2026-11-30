export function collaborationViews({ request, render, refresh, navigate, state, element, group, card, button, list, disclosure, time }) {
  const draft = { memoryQuery: "", memoryKind: "", memoryEdit: null, task: "", taskFilter: "", handoff: "", preview: null, contextInput: null, context: null };
  const status = {
    planned: "계획됨", in_progress: "진행 중", blocked: "진행 차단", ready_for_handoff: "인수인계 준비",
    awaiting_verification: "검증 대기", completed: "완료", cancelled: "취소",
  };
  const names = { codex: "Codex", "claude-code": "Claude Code", antigravity: "Antigravity", human: "사용자", unknown: "미확인" };
  const kinds = {
    purpose: "목적", rule: "개발 규칙", decision: "설계 결정", feature: "기능 설명", constraint: "제약",
    issue: "알려진 문제", change: "변경 기록", test: "테스트 기록", next: "후속 작업",
  };
  const origin = { "user-definition": "사용자 정의", "user-report": "사용자 기록", "agent-report": "에이전트 기록" };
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
  const readList = (values, placeholder = "표시할 기록이 없습니다.") => list(values.map((value) => element("span", "wrap", value)), placeholder);
  const fileList = (values) => list(values.map((value) => element("code", "path", value)), "등록된 경로가 없습니다.");
  const label = (agent) => names[agent] ?? agent;

  async function memory() {
    const result = await call("memory", { query: draft.memoryQuery, kind: draft.memoryKind || undefined });
    const selected = draft.memoryEdit;
    const search = form("검색", [
      input("query", "기억 검색", draft.memoryQuery),
      choices("kind", "기록 유형 필터", [["", "모든 유형"], ...Object.entries(kinds)], draft.memoryKind),
    ], async ({ query, kind }) => { draft.memoryQuery = query; draft.memoryKind = kind; await render(); });
    const kind = choices("kind", "유형", Object.entries(kinds), selected?.kind ?? "rule");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.name = "attachGuardian";
    const attach = group("label", "row", checkbox, element("span", "", "현재 Guardian 결과 첨부"));
    const showAttach = () => {
      const isTest = kind.querySelector("select").value === "test";
      attach.hidden = !isTest;
      checkbox.disabled = !isTest;
    };
    kind.querySelector("select").addEventListener("change", showAttach);
    showAttach();
    const create = form(selected ? "기억 변경 저장" : "기억 저장", [
      kind,
      input("title", "기억 제목", selected?.title, { required: true, max: 140 }),
      input("body", "기억 내용", selected?.body, { rows: 5, required: true, max: 1800 }),
      input("files", "관련 파일 경로", selected?.files.join(", "), { rows: 2 }),
      input("symbols", "관련 심볼 ID", selected?.symbols.join(", ")),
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
          item.freshness.state === "review" ? "현재 코드와 대조 필요" : "기록 기준과 일치"),
        element("span", "small muted", item.lastAuthor.label + " · " + time(item.updatedAt))),
      item.files.length && element("p", "path", item.files.join(" · ")),
      item.verification && element("p", item.verificationCurrent ? "small muted" : "small warning",
        "Guardian 결과 · " + time(item.verification.at) + " · " + (item.verification.testsRun ? "테스트 종료 코드 " + (item.verification.testExitCode ?? "없음") : "테스트 미실행") +
          (item.verificationCurrent ? "" : " · 이전 코드 기준")),
      group("div", "row", button("편집", () => { draft.memoryEdit = item; void render(); }))));
    return group("div", "columns",
      card("프로젝트 기록 " + result.total, search, list(items, "저장된 기록이 없습니다.")),
      card(selected ? "기억 편집" : "기억 추가", create,
        selected && button("편집 닫기", () => { draft.memoryEdit = null; void render(); })));
  }

  async function tasks() {
    const queue = await call("tasks", { status: draft.taskFilter || undefined });
    const filter = choices("status", "작업 상태 필터", [["", "모든 작업"], ["active", "활성 작업"], ...Object.entries(status)], draft.taskFilter);
    filter.querySelector("select").addEventListener("change", (event) => {
      draft.taskFilter = event.target.value; draft.task = ""; void render();
    });
    const create = form("작업 저장", [
      input("title", "작업 제목", "", { required: true, max: 140 }),
      input("request", "최초 요청", "", { required: true, rows: 3, max: 1800 }),
      input("goal", "작업 목표", "", { required: true, rows: 2, max: 900 }),
      choices("owner", "담당 에이전트", Object.entries(names), "codex"),
      input("files", "대상 파일 경로", "", { rows: 2 }),
      input("symbols", "대상 심볼 ID", ""),
      input("impact", "예상 영향 범위", "", { max: 700 }),
      input("remaining", "남은 단계", "", { rows: 3 }),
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
      button("작업 보기", () => { draft.task = item.id; void render(); })));
    const saved = draft.task ? await call("task", { id: draft.task }) : null;
    const details = [];
    if (saved) {
      const { task, changes } = saved;
      const terminal = ["completed", "cancelled"].includes(task.status);
      const progress = form("진행 저장", [
        choices("status", "상태 변경", Object.entries(status).filter(([value]) => value !== "completed"), task.status),
        input("completed", "완료에 추가할 단계", "", { rows: 2 }),
        input("remaining", "현재 남은 단계", task.remaining.join("\n"), { rows: 3 }),
        input("risks", "오류와 위험 요소", task.risks.join("\n"), { rows: 2 }),
        input("note", "진행 메모", "", { max: 500 }),
      ], async (data) => {
        await call("progress", { id: task.id, revision: task.revision, status: data.status,
          completed: lines(data.completed), remaining: lines(data.remaining), risks: lines(data.risks), note: optional(data.note) });
        await refresh(true);
      });
      const transfer = form("인수인계 저장", [
        choices("to", "다음 에이전트", Object.entries(names).filter(([key]) => key !== task.owner && key !== "unknown")),
        input("next", "이어갈 내용", "", { rows: 2, max: 750 }),
      ], async (data) => {
        const packet = await call("create_handoff", { taskId: task.id, revision: task.revision, to: data.to, next: optional(data.next) });
        draft.handoff = packet.id;
        navigate("handoff");
      });
      details.push(card(task.title,
        group("div", "row", element("span", "chip", label(task.owner)), element("span", "chip", status[task.status]),
          task.verificationCurrent && element("span", "chip success", "Guardian 근거 확인"),
          task.status === "completed" && !task.verificationCurrent && element("span", "chip warning", "현재 코드 재검증 필요")),
        element("p", "wrap preline", task.goal),
        disclosure("최초 요청", element("p", "wrap preline", task.request)),
        task.impact && element("p", "muted wrap", task.impact),
        disclosure("대상과 Git 변경", fileList(task.files), element("span", "path", "기준 커밋 " + (changes.baseCommit?.slice(0, 12) ?? "미확인")),
          fileList(changes.files.map(({ path, status }) => status.trim() + " " + path))),
        disclosure("완료 " + task.completed.length + " · 남음 " + task.remaining.length,
          readList(task.completed), readList(task.remaining)),
        group("div", "row",
          button("Code Map에서 대상 보기", () => { state.taskOverlay = task.id; state.node = task.files[0] ? "file:" + task.files[0] : undefined; state.mode = "files"; state.query = ""; state.folder = ""; navigate("map"); }),
          button("컨텍스트 보기", () => {
            draft.contextInput = { taskId: task.id, maxBytes: 8500 };
            draft.context = null;
            navigate("context");
          }),
          !terminal && task.status !== "planned" && action("완료 검증 요청", async () => {
            await call("finish", { id: task.id, revision: task.revision });
            await refresh(true);
          }),
          action("충돌 위험 확인", async () => {
            const result = await call("conflicts", { taskId: task.id });
            draft.conflicts = { id: task.id, result };
            await render();
          }))));
      if (draft.conflicts?.id === task.id) {
        const conflicts = draft.conflicts.result;
        details.push(card("충돌 확인",
          element("p", conflicts.actualGitConflicts.length ? "error" : "muted", "Git 미병합 경로 " + conflicts.actualGitConflicts.length),
          fileList(conflicts.actualGitConflicts),
          readList(conflicts.overlap.map(({ title, files, symbols }) => title + " · " + [...files, ...symbols].join(", ")), "등록된 작업 대상 중첩이 없습니다."),
          conflicts.baselineChanged && element("p", "warning", "작업 시작 이후 Git 기준점이 변경되었습니다."),
          conflicts.workingChangesAtRisk.length && fileList(conflicts.workingChangesAtRisk.map(({ path }) => path))));
      }
      if (!terminal) details.push(card("진행 상태 기록", progress),
        task.status !== "planned" && card("다음 에이전트에게 전달", transfer));
    }
    return group("div", "columns",
      group("div", "stack", card("작업 목록 " + queue.total, filter, list(rows, "등록된 작업이 없습니다.")), card("새 작업", create)),
      group("div", "stack", ...(details.length ? details : [card("작업 상세", element("p", "muted", "목록에서 작업을 선택하세요."))])));
  }

  async function handoff() {
    const queue = await call("handoffs");
    const chosen = draft.handoff || queue.items[0]?.id;
    const select = choices("id", "인수인계 선택", queue.items.map((row) => [row.id, row.title + " · " + label(row.to)]), chosen);
    select.querySelector("select").addEventListener("change", (event) => { draft.handoff = event.target.value; void render(); });
    if (!chosen) return card("인수인계", element("p", "muted", "작업의 진행 내용을 기록한 뒤 Task Center에서 인수인계를 저장할 수 있습니다."), button("Task Center 열기", () => navigate("tasks")));
    const result = await call("handoff", { id: chosen });
    const packet = result.handoff;
    const progress = element("progress", "handoff-progress");
    progress.max = packet.completed.length + packet.remaining.length || 1;
    progress.value = packet.completed.length;
    progress.setAttribute("aria-label", "완료된 단계");
    const checkItems = (items, completed) => list(items.map((item) => group("div", "row",
      element("span", completed ? "success" : "warning", completed ? "✓" : "○"), element("span", "wrap", item))), "기록된 단계가 없습니다.");
    return group("div", "stack handoff-board", select,
      result.freshness.state === "review" && element("p", "notice", "저장 뒤 코드 또는 Git 기준점이 변경되었습니다. 현재 근거를 확인하세요."),
      result.taskRevisionChanged && element("p", "notice", "저장 뒤 작업 기록이 갱신되었습니다."),
      card(label(packet.from) + "에서 전달", group("div", "split", element("h3", "", packet.title),
        element("span", "chip success", packet.status === "accepted" ? "수락됨" : "저장됨")),
        element("p", "wrap preline", packet.goal), progress,
        element("span", "small muted", progress.value + " / " + (packet.completed.length + packet.remaining.length) + "단계 완료"),
        checkItems(packet.completed, true), checkItems(packet.remaining, false)),
      group("section", "panel pad stack handoff-context",
        element("h2", "", "공유 작업 컨텍스트"),
        group("div", "row", ...[packet.files.length + "개 파일", packet.symbols.length + "개 심볼", packet.rules.length + "개 규칙",
          packet.changes.files.length + "개 Git 변경"].map((text) => element("span", "chip", text))),
        element("code", "path", "기준 커밋 " + (packet.stamp.commit?.slice(0, 12) ?? "미확인") + " · 인덱스 " +
          (packet.stamp.indexRevision === undefined ? "" : "리비전 " + packet.stamp.indexRevision + " · ") + packet.stamp.fingerprint.slice(0, 10)),
        disclosure("파일과 규칙", fileList(packet.files), readList(packet.rules.map(({ title, body }) => title + " · " + body))),
        disclosure("Git 변경", fileList(packet.changes.files.map(({ path, status }) => status.trim() + " " + path))),
        disclosure("검증 범위와 위험", readList([...packet.risks, ...packet.unchecked]),
          element("p", result.verificationCurrent ? "small muted" : "small warning", packet.verification ?
            "Guardian 테스트 종료 코드 " + (packet.verification.testExitCode ?? "미실행") + (result.verificationCurrent ? "" : " · 이전 코드 기준") :
            "이 작업과 일치하는 Guardian 결과가 없습니다."))),
      card(label(packet.to) + "에서 이어갈 작업", element("p", "wrap preline", packet.next),
        packet.status === "ready" && action("이 작업 수락", async () => {
          await call("accept", { id: packet.id, revision: packet.revision });
          await refresh(true);
        }, "primary"),
        packet.status === "accepted" && element("p", "success", "수락 기록 " + packet.acceptedBy.label + " · " + time(packet.acceptedAt)),
        button("Task Center에서 열기", () => { draft.task = packet.taskId; navigate("tasks"); })));
  }

  async function context() {
    if (draft.contextInput && !draft.context) draft.context = await call("context", draft.contextInput);
    const last = draft.contextInput ?? {};
    const levels = { summary: "요약", evidence: "근거", source: "코드", legacy: "기존 응답" };
    const level = element("select");
    level.name = "level";
    level.setAttribute("aria-label", "응답 수준");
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
    const query = form("컨텍스트 계산", [
      input("query", "요청 또는 키워드", last.query, { max: 350 }),
      input("symbol", "정확한 심볼 이름", last.symbol),
      input("file", "프로젝트 상대 경로", last.file),
      input("max", "최대 JSON 바이트", last.maxBytes ?? 8500, { type: "number", minimum: 1024, maximum: 24000 }),
      input("depth", "탐색 깊이", last.depth ?? 2, { type: "number", minimum: 0, maximum: 4 }),
      group("label", "row", element("span", "", "응답 수준"), level),
      group("label", "row", include, element("span", "", "제한된 코드 발췌 포함")),
    ], async (data) => {
      draft.contextInput = { query: optional(data.query), symbol: optional(data.symbol), file: optional(data.file),
        taskId: last.taskId, maxBytes: Number(data.max), depth: Number(data.depth), includeCode: data.includeCode === "on",
        level: data.level === "legacy" ? undefined : data.level };
      draft.context = await call("context", draft.contextInput);
      await render();
    });
    const result = draft.context;
    const resultPanel = result ? card("전달 컨텍스트",
      group("div", "row", element("span", "chip", result.bytes.toLocaleString() + " / " + result.maxBytes.toLocaleString() + " B"),
        element("span", "chip", result.items.length + " / " + result.total + "개 후보"),
        element("span", result.index.revision === state.data.status.revision ? "small muted" : "small warning", "인덱스 " + result.index.revision)),
      result.packet && group("div", "row", element("span", "chip", levels[result.packet.level]),
        element("span", "small muted", result.packet.elapsedMs + " ms · " + (result.packet.duplicate ? "앞서 조회한 패킷" : "새 패킷")),
        element("code", "small path", result.packet.fingerprint.slice(0, 12))),
      element("p", "small muted", "중복 " + result.excluded.duplicate + " · 범위 밖 " + result.excluded.outsideScope +
        " · 낮은 관련도 " + result.excluded.lowerRelevance + " · 생략된 발췌 " + result.excluded.contentOmitted + " · 다음 페이지 " + result.excluded.deferred),
      list(result.items.map((item) => group("div", "stack",
        group("div", "split", element("strong", "wrap", item.name), element("span", "chip", item.evidence)),
        item.symbol && element("span", "path small", item.symbol.name + (item.relation ? " · " + item.relation : "")),
        item.signature && element("code", "path small", item.signature),
        item.path?.length && element("span", "small path", item.path.map(({ file, line, imports }) => file + ":" + line +
          (imports ? " → " + imports : "")).join(" · ")),
        element("span", item.review ? "warning small" : "muted small", item.reason + (item.review ? " · 현재 코드와 대조 필요" : "")),
        item.snippet && element("pre", "output", item.snippet),
        item.location && button("Code Map에서 열기", () => {
          state.node = "file:" + item.location.file; state.mode = "files"; state.query = ""; state.folder = "";
          state.sourceLine = item.location.line; navigate("map");
        }))), "관련 후보가 없습니다."),
      result.nextOffset !== null && action("다음 페이지", async () => {
        draft.context = await call("context", { ...draft.contextInput, offset: result.nextOffset, expectedFingerprint: result.index.fingerprint });
        await render();
      }),
      result.packet?.nextLevel && action(levels[result.packet.nextLevel] + " 더 보기", async () => {
        draft.contextInput = { ...draft.contextInput, level: result.packet.nextLevel };
        draft.context = await call("context", { ...draft.contextInput, expectedFingerprint: result.index.fingerprint });
        await render();
      })) : card("전달 컨텍스트", element("p", "muted", "대상 파일 또는 심볼을 지정해 관련 근거를 확인하세요."));
    return group("div", "columns", card("선별 범위", last.taskId && element("span", "chip", "선택한 작업에 연결됨"), query), resultPanel);
  }

  async function agents(existing) {
    const hub = await request("collab_agents");
    const profiles = hub.profiles.map((profile) => {
      const config = profile.configuration;
      const writes = element("input");
      writes.type = "checkbox";
      const selected = draft.preview?.agent === profile.id ? draft.preview : null;
      const toolProfile = element("select");
      toolProfile.setAttribute("aria-label", "MCP 도구 프로필");
      for (const [id, label] of Object.entries({ essential: "Essential", collaboration: "Collaboration", full: "Full" })) {
        const option = element("option", "", label);
        option.value = id;
        toolProfile.append(option);
      }
      toolProfile.value = selected?.profile ?? config.profile ?? "full";
      writes.checked = selected?.writes ?? config.writeTools;
      const toggleWrites = () => { writes.disabled = toolProfile.value === "essential"; };
      toolProfile.addEventListener("change", toggleWrites);
      toggleWrites();
      const prepare = (operation) => action({ register: "등록 미리보기", update: "프로필 변경 미리보기", remove: "해제 미리보기" }[operation], async () => {
        const input = { agent: profile.id, action: operation, profile: toolProfile.value, writes: writes.checked && !writes.disabled };
        draft.preview = { ...input, ...(await call("setup_preview", input)) };
        await render();
      });
      const guide = element("a", "small", "공식 설정 문서");
      guide.href = profile.docs;
      guide.target = "_blank";
      guide.rel = "noreferrer";
      return card(profile.name,
        group("div", "row", element("span", "chip", profile.installed ? "설치 감지" : "설치 미감지"),
          element("span", "chip", config.registered ? "프로젝트 등록됨" : "프로젝트 미등록"),
          config.profile && element("span", "chip", config.profile),
          profile.connected && element("span", "chip success", "실제 호출 확인")),
        element("span", "path", profile.configPath),
        element("p", config.error ? "error small" : "muted small", config.error ??
          (config.registered ? config.valid ? config.writeTools ? "설정 검증 통과 · 쓰기 허용" : "설정 검증 통과 · 조회 전용" : "설정 경로를 확인하세요." : profile.advice)),
        element("p", "small muted", "최근 호출 " + time(profile.lastCall) + " · 성공 " + profile.successfulCalls + " · 실패 " + profile.failedCalls),
        profile.lastSuccess && element("p", "small muted", "최근 실제 성공 " + time(profile.lastSuccess)),
        profile.lastError && element("p", "small error", profile.lastError),
        profile.recentTask && element("span", "small muted", "작업 " + profile.recentTask.title),
        disclosure("설정과 등록", element("pre", "output", profile.snippet),
          group("div", "row", action("설정 복사", () => navigator.clipboard.writeText(profile.snippet)), guide),
          (!config.registered || config.managed) && group("label", "row", element("span", "small", "MCP 도구 프로필"), toolProfile),
          (!config.registered || config.managed) && group("label", "row", writes, element("span", "small", "작업·인수인계 쓰기 허용")),
          !config.registered && prepare("register"), config.managed && prepare("update"), config.managed && prepare("remove"),
          element("p", "small muted", "프로필 변경 후 에이전트의 MCP를 다시 연결하거나 새 세션을 여세요.")),
        selected && group("div", "stack setup-preview",
          element("p", "small warning", selected.change + " · " + selected.path),
          element("p", "small muted", selected.backup ? "적용 전 현재 설정을 로컬에 백업합니다." : "새 프로젝트 설정 파일을 작성합니다."),
          element("pre", "output", selected.entry),
          group("div", "row", action("이 변경 적용", async () => {
            await call("setup_apply", { agent: selected.agent, action: selected.action, profile: selected.profile,
              writes: selected.writes, expectation: selected.expectation });
            draft.preview = null;
            await refresh(true);
          }, "primary"), button("미리보기 닫기", () => { draft.preview = null; void render(); }))));
    });
    return group("div", "stack", group("div", "agent-profiles", ...profiles), existing);
  }

  return { memory, tasks, handoff, context, agents };
}
