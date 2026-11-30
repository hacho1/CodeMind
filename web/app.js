import { collaborationViews } from "/collaboration.js";
import { analysisViews } from "/analysis.js";

const outlet = document.querySelector("#view");
const notice = document.querySelector("#notice");
const state = {
  view: "map", data: null, mode: "files", node: undefined, query: "", folder: "",
  impactQuery: "", impactId: "", impact: null, impactRevision: 0, impactKind: "", impactView: "priority", impactMs: 0,
  diff: null, sourceLine: undefined, message: "",
  mapOffset: 0, mapDepth: 1, mapKind: "", mapScope: "project", progress: null,
};
let renderId = 0;
let observer;
let polling = false;

function element(tag, classes, text) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function group(tag, classes, ...children) {
  const node = element(tag, classes);
  node.append(...children.filter(Boolean));
  return node;
}

function button(label, listener, classes = "") {
  const node = element("button", classes, label);
  node.type = "button";
  node.addEventListener("click", listener);
  return node;
}

function card(title, ...content) {
  return group("section", "panel pad stack", element("h2", "", title), ...content);
}

function list(rows, empty) {
  if (!rows.length) return element("p", "muted", empty);
  return group("ul", "list", ...rows.map((row) => group("li", "", row)));
}

function disclosure(title, ...items) {
  return group("details", "stack", element("summary", "", title), ...items);
}

const fileName = (path) => path.slice(0, path.lastIndexOf("/")) || ".";
const clock = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const time = (value) => value ? clock.format(new Date(value)) : "—";
const titles = {
  overview: ["Overview", "프로젝트 분석 상태, 의존성, 최근 변경을 확인합니다."],
  map: ["Code Map", "컴파일러가 확인한 관계를 따라가며 관련 소스를 살펴봅니다."],
  impact: ["Impact Analysis", "변경할 심볼을 선택하고 직접 참조와 간접 영향 경로를 확인합니다."],
  live: ["Live Changes", "외부 편집 이후 감지한 파일, 심볼, 관계의 변경 기록입니다."],
  verify: ["Change Guardian", "기준점과 비교해 새 오류와 검토가 필요한 코드를 확인합니다."],
  architecture: ["Architecture Guardian", "프로젝트의 규칙과 실제 의존 관계를 대조합니다."],
  risks: ["Change Inspector", "공개 API, 코드 관계와 검증 근거의 변화를 확인합니다."],
  performance: ["Performance", "실측 분석 시간과 캐시·컴파일러 구성의 상태를 확인합니다."],
  agents: ["Agent Hub", "설치와 등록 상태, 실제 MCP 호출을 확인합니다."],
  memory: ["Project Memory", "개발 규칙과 결정, 작업 근거를 찾아봅니다."],
  tasks: ["Task Center", "담당 작업, 관측된 변경과 검증 상태를 확인합니다."],
  handoff: ["Handoff Center", "완료된 단계와 다음 에이전트가 이어갈 내용을 확인합니다."],
  context: ["Context Inspector", "선별한 파일과 전달 근거, 데이터 크기를 확인합니다."],
};

async function request(name, args = {}) {
  const response = await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, ...args }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "분석 요청을 처리하지 못했습니다.");
  return result;
}

function paintStatus(status) {
  state.progress = status;
  const indicator = document.querySelector("#index-status");
  const control = document.querySelector("#analysis-control");
  indicator.dataset.state = status.state;
  const phase = { discovery: "범위 확인", compiler: "컴파일러 분석", relations: "관계 분석", save: "인덱스 저장" }[status.stage];
  const freshness = status.freshness?.state;
  const freshnessLabel = { Fresh: "인덱스 최신", Updating: phase ?? "입력 확인 중", Stale: "이전 인덱스", Unavailable: "인덱스 없음" };
  indicator.textContent = status.state === "paused" ? "일시 중지" : freshnessLabel[freshness] ??
    { ready: "인덱스 최신", stale: "갱신 대기", indexing: phase ?? "분석 중", error: "인덱스 오류" }[status.state];
  indicator.title = status.freshness?.verifiedAt ? "마지막 입력 확인 " + time(status.freshness.verifiedAt) : "";
  control.textContent = status.state === "paused" ? "분석 재개" : "분석 일시 중지";
  control.hidden = status.state === "error";
  notice.hidden = !state.message && !["error", "stale"].includes(status.state);
  notice.dataset.state = status.state;
  notice.textContent = state.message || (status.state === "error" ? status.error + " 프로젝트 설정을 확인한 뒤 다시 시도하세요." :
    "소스 변경을 확인하고 있습니다. 표시된 결과는 이전 인덱스에 해당합니다.");
}

async function refresh(force = false) {
  if (polling && !force) return;
  polling = true;
  try {
    const status = await fetch("/api/status", { cache: "no-store" }).then((response) => response.json());
    paintStatus(status);
    if (!force && (status.state === "indexing" || status.state === "stale")) return;
    const prior = state.data;
    const next = await request("workspace");
    state.data = next;
    document.querySelector("#project-name").textContent = next.name;
    document.querySelector("#branch").textContent = next.status.branch || "";
    document.querySelector("#watch-state").textContent = next.status.watching ? "로컬 파일 감시 중" : "주기적 상태 확인";
    paintStatus(next.status);
    const activityChanged = JSON.stringify(prior?.activity) !== JSON.stringify(next.activity);
    const writing = document.activeElement?.matches("input, textarea, select");
    const collaborationChanged = prior?.collaborationVersion !== next.collaborationVersion;
    if (force || !prior || prior.status.revision !== next.status.revision ||
      (["overview", "agents"].includes(state.view) && activityChanged && !writing) ||
      (["memory", "tasks", "handoff", "agents"].includes(state.view) && collaborationChanged && !writing)) await render();
  } catch (error) {
    notice.hidden = false;
    notice.dataset.state = "error";
    notice.textContent = error.message;
  } finally { polling = false; }
}

document.querySelector("#analysis-control").addEventListener("click", async (event) => {
  const control = event.currentTarget;
  control.disabled = true;
  try {
    paintStatus(await request(state.progress?.state === "paused" ? "resume_analysis" : "pause_analysis"));
    void refresh(true);
  } catch (error) { state.message = error.message; void render(); }
  finally { control.disabled = false; }
});

function nav(view) {
  if (state.view !== view) window.scrollTo({ top: 0, behavior: "instant" });
  state.view = view;
  state.message = "";
  for (const item of document.querySelectorAll("[data-view]")) {
    if (item.dataset.view === view) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  void render();
}

function pick(id) {
  state.node = id;
  state.mode = id.startsWith("symbol:") ? "symbols" : "files";
  state.query = "";
  state.folder = "";
  state.sourceLine = undefined;
  state.mapScope = "project";
  state.mapOffset = 0;
  void render();
}

function openLocation(file, line) {
  state.node = "file:" + file;
  state.mode = "files";
  state.mapScope = "project";
  state.mapOffset = 0;
  state.query = "";
  state.folder = "";
  state.sourceLine = Math.max(1, line - 2);
  state.highlightLine = line;
  nav("map");
}

for (const item of document.querySelectorAll("[data-view]")) item.addEventListener("click", () => nav(item.dataset.view));

function sourceLines(lines, first, start, end, accent) {
  return group("pre", "code", ...lines.map((line, index) => {
    const number = index + first;
    return group("span", number >= start && number <= end ? accent : "", element("b", "", number), document.createTextNode(line || " "));
  }));
}

function traces(items, choose = false) {
  return list(items.map(({ id, chain }) => {
    const heading = id.replace(/^file:|^symbol:/, "");
    const evidence = chain.map((edge) => edge.file + ":" + edge.line + " · " + edge.kind).join(" → ");
    return group("div", "trace-card",
      choose ? button(heading, () => pick(id)) : element("strong", "item-title", heading),
      element("span", "path", (chain.length === 1 ? "직접 " : "간접 ") + evidence));
  }), "이 범위에 확인된 관계가 없습니다.");
}

function inspector(details) {
  const item = details.node;
  const preview = item.preview;
  const move = (line) => { state.sourceLine = line; void render(); };
  const previous = button("이전", () => move(Math.max(1, preview.startLine - 24)));
  const next = button("다음", () => move(preview.startLine + 24));
  previous.disabled = preview.startLine === 1;
  next.disabled = preview.startLine + 24 > preview.lineCount;
  const impact = item.kind !== "File" && button("영향 분석", () => {
    state.impactId = item.id;
    state.impactQuery = item.name;
    state.impact = null;
    nav("impact");
  });
  const editor = element("a", "editor-link", "VS Code에서 열기");
  const path = (state.data.root.replaceAll("\\", "/") + "/" + item.file).split("/").map((part) => encodeURIComponent(part)).join("/");
  editor.href = "vscode://file/" + path + ":" + (state.highlightLine ?? item.line) + ":" + item.column;
  return group("aside", "panel inspector",
    group("header", "stack", group("div", "split", element("h2", "", item.name), element("span", "chip", item.kind)),
      element("span", "path", item.file + ":" + item.line + ":" + item.column), group("div", "row", impact, editor)),
    group("div", "stack pad", group("div", "split", element("h3", "", "소스 미리보기"), group("div", "row", previous, next)),
      sourceLines(preview.lines, preview.startLine, state.highlightLine ?? item.line, state.highlightLine ?? item.line, "active"),
      disclosure("의존 관계 " + details.outgoing.total, traces(details.outgoing.items, true)),
      disclosure("참조하는 코드 " + details.incoming.total, traces(details.incoming.items, true))));
}

function graph(map) {
  const drawing = element("canvas", "");
  drawing.setAttribute("aria-hidden", "true");
  const container = group("div", "graph", drawing);
  if (!map.nodes.length) { container.append(element("p", "empty", "조건에 맞는 파일이나 심볼이 없습니다.")); return container; }
  const others = map.nodes.filter(({ id }) => id !== map.selected);
  const positions = new Map([[map.selected, [0.5, 0.5]]]);
  for (const [index, node] of others.entries()) {
    const side = index % 2;
    const rows = Math.ceil((others.length - side) / 2);
    positions.set(node.id, [side === 0 ? .165 : .835, .08 + .84 * (Math.floor(index / 2) + .5) / rows]);
  }
  for (const item of map.nodes) {
    const location = positions.get(item.id);
    const node = button("", () => { state.node = item.id; state.sourceLine = undefined; state.highlightLine = undefined; void render(); }, "graph-node");
    node.append(element("span", "", item.name), element("small", "", item.kind === "File" ? fileName(item.file) : item.file));
    node.setAttribute("aria-pressed", String(item.id === map.selected));
    node.setAttribute("aria-label", item.name + ", " + item.file);
    node.dataset.nodeId = item.id;
    node.classList.toggle("task-target", Boolean(item.taskTarget));
    node.classList.toggle("modified", Boolean(item.modified));
    node.title = item.qualifiedName;
    node.style.left = location[0] * 100 + "%";
    node.style.top = location[1] * 100 + "%";
    container.append(node);
  }
  function draw() {
    const { width, height } = container.getBoundingClientRect();
    const dpi = window.devicePixelRatio || 1;
    drawing.width = width * dpi;
    drawing.height = height * dpi;
    const ctx = drawing.getContext("2d");
    ctx.scale(dpi, dpi);
    for (const edge of map.edges) {
      const [ax, ay] = positions.get(edge.from);
      const [bx, by] = positions.get(edge.to);
      const active = [edge.from, edge.to].includes(map.selected);
      const mid = (ax + bx) * width / 2;
      ctx.beginPath();
      ctx.strokeStyle = active ? "#aa8cf5" : "#555471";
      ctx.globalAlpha = active ? .8 : .48;
      ctx.lineWidth = active ? 1.65 : 1;
      ctx.setLineDash(edge.kind === "dynamic-import" ? [4, 5] : []);
      ctx.moveTo(ax * width, ay * height);
      ctx.bezierCurveTo(mid, ay * height, mid, by * height, bx * width, by * height);
      ctx.stroke();
    }
  }
  observer = new ResizeObserver(draw);
  observer.observe(container);
  return container;
}

function searchForm(value, placeholder, submit) {
  const input = element("input", "");
  input.type = "search";
  input.placeholder = placeholder;
  input.setAttribute("aria-label", placeholder);
  input.value = value;
  const submitButton = element("button", "", "찾기");
  submitButton.type = "submit";
  const form = group("form", "row", input, submitButton);
  form.addEventListener("submit", (event) => { event.preventDefault(); submit(input.value.trim()); });
  return form;
}

async function codeMap() {
  const impactFiles = state.impact && [state.impact.target.file, ...state.impact.direct.map(({ file }) => file), ...state.impact.indirect.map(({ file }) => file)].slice(0, 70);
  const map = await request("map", { mode: state.mode, id: state.node, query: state.query, folder: state.folder, taskId: state.taskOverlay,
    scope: state.mapScope, depth: state.mapDepth, kind: state.mapKind, offset: state.mapOffset, impactFiles: impactFiles || undefined });
  const detailed = map.selected && await request("details", { id: map.selected, startLine: state.sourceLine });
  const folders = element("select", "");
  folders.setAttribute("aria-label", "폴더 필터");
  for (const entry of [{ folder: "", text: "모든 폴더" }, ...state.data.overview.folders.slice(0, 500).map(({ folder }) => ({ folder, text: folder }))]) {
    const option = element("option", "", entry.text);
    option.value = entry.folder;
    folders.append(option);
  }
  folders.value = state.folder;
  const resetSelection = () => { state.node = undefined; state.sourceLine = undefined; state.highlightLine = undefined; state.mapOffset = 0; void render(); };
  folders.addEventListener("change", () => { state.folder = folders.value; resetSelection(); });
  const modes = group("div", "toggle", ...[["files", "파일"], ["symbols", "심볼"]].map(([mode, text]) => {
    const toggle = button(text, () => { state.mode = mode; resetSelection(); });
    toggle.setAttribute("aria-pressed", String(state.mode === mode));
    return toggle;
  }));
  const search = searchForm(state.query, "파일 또는 심볼 검색", (query) => {
    state.query = query; resetSelection();
  });
  function filter(key, title, values) {
    const control = element("select", "");
    control.setAttribute("aria-label", title);
    for (const [value, label] of values) {
      const option = element("option", "", label);
      option.value = value;
      control.append(option);
    }
    control.value = state[key];
    control.addEventListener("change", () => {
      state[key] = key === "mapDepth" ? Number(control.value) : control.value;
      resetSelection();
    });
    return control;
  }
  const depth = filter("mapDepth", "그래프 깊이", [1, 2, 3, 4].map((n) => [n, n + "단계"]));
  const kinds = filter("mapKind", "관계 유형", [["", "전체 관계"], ["import", "Import"], ["re-export", "Re-export"],
    ["calls", "호출"], ["type-reference", "타입 참조"], ["extends", "상속"], ["implements", "구현"]]);
  const scope = filter("mapScope", "그래프 범위", [["project", "프로젝트"], ["changes", "최근 변경"], ["task", "선택한 작업"], ["impact", "최근 영향 분석"]]);
  const page = (offset) => { state.mapOffset = offset; state.node = undefined; state.highlightLine = undefined; void render(); };
  const previous = button("이전 노드", () => page(Math.max(0, map.offset - 13)));
  const next = button("다음 노드", () => page(map.nextOffset));
  previous.disabled = map.offset === 0;
  next.disabled = map.nextOffset === null;
  return group("div", "map-layout",
    group("section", "panel", group("div", "map-tools", modes, folders, search, scope, depth, kinds,
      button("Architecture", () => nav("architecture")), state.taskOverlay && button("작업 강조 해제", () => { state.taskOverlay = undefined; resetSelection(); })), graph(map),
      group("footer", "graph-foot", element("span", "legend", "선택 항목과의 관계"),
        element("span", "", map.total + "개 중 " + map.nodes.length + "개 표시 · 간선 " + map.edges.length)),
      group("div", "row graph-pager", previous, next)),
    detailed ? inspector(detailed) : card("코드 미리보기", element("p", "muted", "그래프에서 파일이나 심볼을 선택하세요.")));
}

async function overview() {
  const { overview: summary, activity, live, report } = state.data;
  const metric = (label, number) => group("div", "panel metric", element("span", "", label), element("strong", "", number));
  const active = activity.sessions.filter((session) => session.state === "running").length;
  return group("div", "stack", group("div", "grid-metrics", metric("분석된 코드 파일", summary.fileCount),
    metric("심볼", summary.symbolCount), metric("확인된 관계", summary.relationCount), metric("MCP 프로세스 실행 중", active)),
    group("div", "columns",
      card("최근 변경", list(live.slice(0, 5).map((batch) => element("span", "", time(batch.at) + " · 파일 " + batch.changes.files.total + "개")), "이 세션에서 감지한 변경이 없습니다."),
        group("div", "row", button("변경 기록 보기", () => nav("live")))),
      card("검증 상태", element("p", report?.current && report.errors ? "error" : "muted",
        report ? (report.current ? "확인된 진단 " + report.errors + "개 · 새 진단 " + report.newErrors + "개" : "이전 코드에 대한 보고서가 있습니다.") : "아직 검증 보고서가 없습니다."),
        button("Change Guardian 열기", () => nav("verify")))),
    group("div", "columns", card("모듈 순환 " + summary.cycles.total,
      list(summary.cycles.items.map((cycle) => element("code", "path", cycle.join(" · "))), "분석 범위에서 정적 import 순환이 감지되지 않았습니다.")),
    card("가져온 패키지", list(summary.packages.map(({ name, total }) => group("div", "split", element("code", "path", name), element("span", "muted", total + "개 파일"))), "외부 패키지 참조를 찾지 못했습니다."))),
    group("div", "columns", card("참조 미발견 후보 " + summary.unusedCandidates.total,
      list(summary.unusedCandidates.items.map((item) => element("span", "path", item.qualifiedName + " · " + item.file + ":" + item.line)), "표시할 후보가 없습니다.")),
    card("불확실한 관계 " + summary.uncertain.total, list(summary.uncertain.items.map((item) => element("span", "path", item.file + ":" + item.line + " · " + item.evidence)), "표시할 관계가 없습니다."))),
    state.progress?.state === "ready" && await analysis.packages());
}

async function impact() {
  const matches = await request("search", { query: state.impactQuery });
  const select = element("select", "");
  select.setAttribute("aria-label", "수정 대상 심볼");
  for (const item of matches.items) {
    const option = element("option", "", item.qualifiedName + " · " + item.file + ":" + item.line);
    option.value = item.id;
    select.append(option);
  }
  if (matches.items.some(({ id }) => id === state.impactId)) select.value = state.impactId;
  select.addEventListener("change", () => { state.impactId = select.value; state.impact = null; void render(); });
  const kind = element("select");
  kind.setAttribute("aria-label", "변경 유형");
  const types = { "": "변경 유형 · 일반", rename: "이름", signature: "시그니처", parameters: "매개변수", "return-type": "반환 타입",
    interface: "인터페이스", body: "본문", unit: "데이터 단위", behavior: "동작 의미", dependency: "새 의존 관계" };
  for (const [value, label] of Object.entries(types)) {
    const option = element("option", "", label);
    option.value = value;
    kind.append(option);
  }
  kind.value = state.impactKind;
  kind.addEventListener("change", () => { state.impactKind = kind.value; state.impact = null; void render(); });
  const runImpact = async (offset = 0) => {
    const target = matches.items.find(({ id }) => id === select.value);
    if (!target) return;
    run.disabled = true;
    try {
      state.impactId = target.id;
      const start = performance.now();
      state.impact = await request("impact", { symbol: target.name, file: target.file, line: target.line,
        changeKind: state.impactKind || undefined, includeDiagnostics: true, offset, limit: 30 });
      state.impactMs = Math.round(performance.now() - start);
      state.impactRevision = state.data.status.revision;
      state.message = "";
    } catch (error) { state.message = error.message; }
    void render();
  };
  const run = button("영향 분석 실행", () => runImpact(), "primary");
  run.disabled = !matches.items.length;
  const form = searchForm(state.impactQuery, "심볼 이름 검색", (query) => { state.impactQuery = query; state.impact = null; void render(); });
  const result = state.impact;
  const content = [card("변경할 심볼", form, group("div", "row", select, kind, run),
    element("p", "kicker", "검색 결과 " + matches.total + "개 중 " + matches.items.length + "개"))];
  if (result) {
    const stale = state.impactRevision !== state.data.status.revision;
    content.push(group("div", "row", element("span", "chip", result.target.file + ":" + result.target.line),
      element("span", "small muted", state.impactMs + " ms"),
      stale && element("span", "warning", "이전 인덱스의 분석 결과")));
    if (result.ranking) {
      const { priority, candidates, candidateCount } = result.ranking;
      const labels = { "compiler-error": "컴파일 오류", "symbol-reference": "심볼 참조", "type-use": "타입 사용", call: "호출",
        "return-value-used": "반환값 사용", "module-path": "모듈 경로", "shared-barrel": "공유 진입점 경유",
        "related-test": "관련 테스트", uncertain: "정적 확인 한계" };
      const ways = [["priority", "우선 검토 " + priority.length], ["candidates", "전체 후보 " + candidateCount]].map(([key, label]) => {
        const control = button(label, () => { state.impactView = key; void render(); });
        control.setAttribute("aria-pressed", String(state.impactView === key));
        return control;
      });
      const rows = (state.impactView === "priority" ? priority : candidates).map(({ file, evidence, path }) => {
        const position = evidence.find(({ location }) => location?.file === file)?.location;
        return group("div", "trace-card", element("strong", "path", file),
          element("span", "small muted", evidence.map(({ reason }) => labels[reason]).join(" · ")),
          path.length && element("span", "small path", path.map(({ file, line, imports }) => file + ":" + line + " → " + imports).join(" · ")),
          position && button("근거 코드 보기", () => openLocation(file, position.line)));
      });
      const next = result.offset + result.limit;
      const pager = state.impactView === "candidates" && group("div", "row",
        result.offset > 0 && button("이전 후보", () => runImpact(Math.max(0, result.offset - result.limit))),
        next < candidateCount && button("다음 후보", () => runImpact(next)));
      content.push(card("영향 후보", group("div", "row", ...ways), list(rows, "이 범위에서 확인한 후보가 없습니다."), pager));
    }
    const direct = result.direct.map(({ file, references, referenceCount }) => group("div", "trace-card",
      element("strong", "", file), element("span", "path", referenceCount + "개 참조 · " + references.map(({ line, column }) => line + ":" + column).join(", "))));
    const indirect = result.indirect.map(({ file, chain }) => group("div", "trace-card", element("strong", "", file), element("span", "path",
      chain.map((edge) => edge.file + ":" + edge.line + " → " + edge.imports).join(" · "))));
    content.push(group("div", "columns", card("직접 심볼 참조 " + result.directFileCount, list(direct, "확인된 직접 참조가 없습니다.")),
      card("간접 import 경로 " + result.indirectFileCount, list(indirect, "확인된 간접 경로가 없습니다."))));
    content.push(card("심볼에서 이어지는 관계", traces(result.relatedSymbols.items)));
    const findings = result.findings;
    if (findings) content.push(card("확인된 오류와 검토 후보",
      list(findings.confirmedErrors.map(({ message, location }) => element("p", "error", location.file + ":" + location.line + " · " + message)),
        "이 조회 범위의 컴파일러 오류가 없습니다."),
      disclosure("추가 검토할 모듈 " + findings.potential.length, list(findings.potential.map(({ file }) => element("code", "path", file)), "표시할 모듈이 없습니다.")),
      disclosure("판단이 어려운 관계 " + findings.unknown.length, list(findings.unknown.map(({ file, line, evidence }) => element("span", "path", file + ":" + line + " · " + evidence)), "표시할 관계가 없습니다.")),
      button("Code Map에서 영향 범위 보기", () => {
        state.mode = "files"; state.mapScope = "impact"; state.mapOffset = 0; state.folder = ""; state.query = "";
        state.node = "file:" + result.target.file; nav("map");
      })));
    if (state.data.report?.current) content.push(card("현재 Guardian 진단", element("p", state.data.report.errors ? "error" : "success",
      state.data.report.errors ? "확인된 타입 오류 " + state.data.report.errors + "개 · 자세한 위치는 Change Guardian에서 확인" : "TypeScript 오류 0개")));
  }
  return group("div", "stack", ...content);
}

function live() {
  const labels = { added: "생성", modified: "수정", deleted: "삭제", renamed: "이동·이름 변경" };
  const changes = state.data.live.map((batch) => {
    const entries = batch.changes.files.items.map((file) => group("div", "split",
      group("div", "trace-card", element("span", "", labels[file.kind]), element("code", "path", file.from ? file.from + " → " + file.path : file.path)),
      button("Diff 보기", async () => {
        try { state.diff = { file: file.path, ...(await request("diff", { revision: batch.revision, file: file.path })) }; void render(); }
        catch (error) { state.message = error.message; void render(); }
      })));
    const symbolChanges = batch.changes.symbols;
    const symbols = ["added", "removed", "modified"].flatMap((kind) => symbolChanges[kind].items.map(
      ({ qualifiedName, file, line }) => element("span", "path", kind + " · " + qualifiedName + " · " + file + ":" + line)));
    const edges = ["added", "removed"].flatMap((kind) => batch.changes.relations[kind].items.map(
      ({ from, to, kind: relation, file, line }) => element("span", "path", kind + " · " + relation + " · " + from + " → " + to + " · " + file + ":" + line)));
    return card("리비전 " + batch.revision + " · " + time(batch.at),
      element("p", "kicker", "수정 주체 미확인" + (batch.changes.branchChanged ? " · " + (batch.previousBranch ?? "—") + " → " + (batch.branch ?? "—") : "")),
      list(entries, "파일 변경이 없는 브랜치 전환"),
      disclosure("심볼 변경 " + (symbolChanges.added.total + symbolChanges.removed.total + symbolChanges.modified.total), list(symbols, "심볼 변화가 없습니다.")),
      disclosure("관계 변경 " + (batch.changes.relations.added.total + batch.changes.relations.removed.total), list(edges, "관계 변화가 없습니다.")));
  });
  const diff = state.diff;
  const preview = diff && card(diff.file, diff.clipped && element("p", "kicker", "변경 구간의 시작부터 일부 줄을 표시합니다."),
    group("div", "columns",
      group("div", "stack", element("h3", "", "변경 전"), sourceLines(diff.before, diff.startLine, diff.changedFrom, diff.oldChangedTo, "removed")),
      group("div", "stack", element("h3", "", "변경 후"), sourceLines(diff.after, diff.startLine, diff.changedFrom, diff.newChangedTo, "added"))));
  return group("div", "stack", preview, ...(changes.length ? changes : [card("변경 기록", element("p", "muted", "현재 세션에서 확인된 변경이 아직 없습니다."))]));
}

function formatCommand(command) {
  return command.map((part) => /\s/.test(part) ? JSON.stringify(part) : part).join(" ");
}

async function guardian() {
  const data = state.data;
  const actions = [];
  const action = (label, command, args, main = false) => {
    const control = button(label, async () => {
      for (const item of actions) item.disabled = true;
      state.message = command === "verify" ? "검증을 실행하는 중입니다." : "현재 상태를 저장하는 중입니다.";
      paintStatus(state.data.status);
      try { await request(command, args); state.message = ""; }
      catch (error) { state.message = error.message; }
      await refresh(true);
    }, main ? "primary" : "");
    actions.push(control);
    return control;
  };
  const save = action(data.baseline ? "기준점 다시 저장" : "기준점 저장", "baseline", {}, !data.baseline);
  const check = action("타입·관계 검증", "verify", { tests: false }, !!data.baseline);
  const test = data.testPolicy.command && action("표시된 테스트 실행 승인", "verify", { tests: true });
  check.disabled = !data.baseline || data.verifying;
  save.disabled = data.verifying;
  if (test) test.disabled = !data.baseline || data.verifying;
  const current = await request("report");
  const controls = card("검증 기준점",
    element("p", "muted", data.baseline ? "저장 " + time(data.baseline.at) + " · 기존 타입 오류 " + data.baseline.errors + "개" : "수정 전에 현재 상태를 기준점으로 저장하세요."),
    group("div", "row", save, check),
    data.storedError && element("p", "error", data.storedError));
  const policy = card("테스트 실행 범위",
    element("span", "path", data.testPolicy.cwd),
    data.testPolicy.command ? element("pre", "output", formatCommand(data.testPolicy.command)) : element("p", "muted", "실행을 허용한 테스트 파일이 없습니다."),
    test);
  if (!current) return group("div", "stack", group("div", "columns", controls, policy));
  const diagnostics = (title, entries) => card(title + " " + entries.total, list(entries.items.map((entry) => group("div", "trace-card",
    entry.location && element("code", "path", entry.location.file + ":" + entry.location.line + ":" + entry.location.column),
    element("span", "", "TS" + entry.code + " " + entry.message))), "표시할 진단이 없습니다."));
  return group("div", "stack", group("div", "columns", controls, policy),
    group("div", "row", element("span", "chip", "검증 " + time(current.at)),
      element("span", data.report?.current ? "success" : "warning", data.report?.current ? "현재 인덱스와 일치" : "이전 코드에 대한 검증"),
      element("span", current.compiler.passed ? "success" : "error", current.compiler.passed ? "타입 검사 통과" : "타입 오류 " + current.compiler.errorCount + "개")),
    group("div", "columns", diagnostics("새 진단", current.diagnostics.introduced), diagnostics("기존 진단", current.diagnostics.existing)),
    current.architecture && card("새 아키텍처 위반 " + current.architecture.added.total,
      list(current.architecture.added.items.map((issue) => group("div", "trace-card", element("strong", "", issue.ruleName),
        element("code", "path", issue.location.file + (issue.location.line ? ":" + issue.location.line : "")))), "저장된 검증에 새 위반이 없습니다."),
      button("Architecture Guardian 열기", () => nav("architecture"))),
    group("div", "columns", card("새 타입 오류가 없는 변경 파일", list(current.typecheckCleanChanges.map((file) => element("code", "path", file)), "해당 파일이 없습니다.")),
      card("추가 검토", list(current.review.map(({ file, chain }) => group("div", "trace-card", element("strong", "", file),
        element("span", "path", chain.join(" → ")))), "정적 경로에서 추가 검토 대상을 찾지 못했습니다."))),
    card("테스트 결과와 확인 범위",
      current.tests && element("p", current.tests.passed ? "success" : "error", current.tests.passed ? "테스트 통과" : current.tests.timedOut ? "시간 제한에 도달했습니다." : "테스트 종료 코드 " + current.tests.exitCode),
      current.tests && element("pre", "output", current.tests.output),
      list(current.unverified.map((message) => element("span", "muted", message)), "표시할 항목이 없습니다.")));
}

function agents() {
  const { activity, root, serverEntry } = state.data;
  const sessions = list(activity.sessions.map((item) => group("div", "split", group("div", "trace-card",
    element("strong", "", item.client || "클라이언트 이름 미확인"), element("span", "path", "최근 활동 " + time(item.lastEvent))),
    element("span", item.state === "running" ? "chip success" : "chip", item.state === "running" ? "실행 중" : "종료"))), "기록된 MCP 세션이 없습니다.");
  const headers = group("tr", "", ...["시각", "클라이언트", "도구", "소요 시간", "상태"].map((name) => element("th", "", name)));
  const rows = activity.calls.map((entry) => group("tr", "",
    element("td", "", time(entry.at)), element("td", "", entry.client || "미확인"), element("td", "path", entry.tool),
    element("td", "", entry.elapsedMs + " ms"), element("td", entry.status === "ok" ? "success" : "error", entry.status === "ok" ? "성공" : "오류")));
  return group("div", "stack", card("MCP 세션", element("span", "path", root), activity.error && element("p", "error", activity.error), sessions),
    card("실제 도구 호출", rows.length ? group("table", "", group("thead", "", headers), group("tbody", "", ...rows)) : element("p", "muted", "이 프로젝트에 저장된 호출이 없습니다.")),
    card("Codex 연결", element("p", "muted", "아래 명령으로 대상 프로젝트를 등록한 뒤 새 Codex 세션을 시작하세요."),
      element("pre", "output", "codex mcp add codemind -- node " + [serverEntry, root].map((path) => JSON.stringify(path.replaceAll("\\", "/"))).join(" "))));
}

const shared = collaborationViews({ request, render, refresh, navigate: nav, state, element, group, card, button, list, disclosure, time });
const analysis = analysisViews({ request, render, state, element, group, card, button, list, disclosure, openLocation });

async function render() {
  const id = ++renderId;
  observer?.disconnect();
  const [title, subtitle] = titles[state.view];
  const head = group("div", "view-head", group("div", "", element("h1", "", title), element("p", "", subtitle)),
    state.data?.status.revision ? element("span", "chip", "리비전 " + state.data.status.revision) : null);
  try {
    if (state.progress) paintStatus(state.progress);
    if (!state.data?.overview) { outlet.replaceChildren(head, element("p", "empty", "분석 결과를 기다리고 있습니다.")); return; }
    const views = { overview, map: codeMap, impact, live, verify: guardian, ...analysis, ...shared, agents: () => shared.agents(agents()) };
    const content = await views[state.view]();
    if (id === renderId) outlet.replaceChildren(head, content);
  } catch (error) {
    if (id === renderId) outlet.replaceChildren(head, element("p", "notice error", error.message));
  }
}
void refresh();
setInterval(() => void refresh(), 1000);
