import { translate } from "/strings.js";
import { labels as mindyLabels, translate as mindyTranslate } from "/mindy-labels.js";

const api = window.codeMind;
const screen = document.querySelector("#screen");
const workspacePane = document.querySelector("#workspace-pane");
const page = document.querySelector("#desktop-page");
const message = document.querySelector("#message");
let state;
let route = "welcome";
let setup;
let renameId;
let busy = false;
let workspaceKey;
let currentNotice = "";
let mindyDestination;
let readyFrame;
let dashboardPreferencesKey;

const t = (message) => {
  const language = state?.preferences?.language ?? "en";
  return mindyTranslate(language, translate(language, message));
};
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
function group(tag, className, ...children) {
  const element = node(tag, undefined, className);
  element.append(...children.filter(Boolean));
  return element;
}
function button(label, callback, className) {
  const element = node("button", t(label), className);
  element.type = "button";
  element.disabled = busy;
  element.addEventListener("click", callback);
  return element;
}

function notify(text, error = false) {
  currentNotice = text;
  message.textContent = text;
  message.classList.toggle("error", error);
  message.hidden = !text;
}

async function perform(method, input, done) {
  if (busy) return;
  busy = true;
  notify(["choose", "locate"].includes(method) ? t("Opening the folder picker…") : "");
  render();
  try {
    const response = await api.request(method, input);
    if (response?.projects) state = response;
    if (done) done(response);
    if (currentNotice === t("Opening the folder picker…")) notify("");
  } catch (error) {
    notify(t(error.message), true);
  } finally {
    busy = false;
    render();
  }
}

function navigate(next) {
  route = next;
  notify("");
  render();
  const heading = next === "workspace" ? workspacePane.querySelector(".workspace-bar") : page.querySelector("h1");
  if (heading) { heading.tabIndex = -1; heading.focus(); }
}

function choose(method = "choose", id) {
  void perform(method, id ? { id } : {}, (result) => {
    if (!result) return;
    setup = result;
    route = "setup";
  });
}

function activate(method, input = {}) {
  void perform(method, input, () => { route = "workspace"; });
}

function projectRow(project) {
  const info = group("div", "project-info",
    node("strong", project.demo ? t("Inventory demo") : project.name),
    node("span", project.demo ? t("Seeded scenario") : project.root, "path"));
  const actions = group("div", "actions");
  if (renameId === project.id) {
    const name = node("input");
    name.maxLength = 90;
    name.value = project.name;
    name.setAttribute("aria-label", t("Project name"));
    const save = () => void perform("rename", { id: project.id, name: name.value }, () => { renameId = undefined; });
    name.addEventListener("keydown", (event) => { if (event.key === "Enter") save(); });
    actions.append(name, button("Save", save), button("Cancel", () => { renameId = undefined; render(); }));
    queueMicrotask(() => name.focus());
  } else {
    actions.append(button("Open", () => activate("open", { id: project.id })),
      button("Locate", () => choose("locate", project.id), "quiet"),
      button("Rename", () => { renameId = project.id; render(); }, "quiet"),
      button(project.favorite ? "Unfavorite" : "Favorite", () => void perform("favorite", { id: project.id }), "quiet"),
      button("Remove", () => {
        if (confirm(t("Remove this registration? Project files and CodeMind records stay in the project."))) {
          void perform("remove", { id: project.id });
        }
      }, "quiet"));
  }
  return group("div", "project-row", node("span", project.demo ? "◇" : "▣", "project-glyph"), info, actions);
}

function welcome() {
  const projects = state.projects;
  return group("div", "landing", group("section", "intro",
    node("h1", t("Your code, connected.")),
    node("p", t("Understand your codebase. Connect your agents. Verify every change.")),
    group("div", "actions", button("Open Project", () => choose(), "primary"), button("Try Demo", () => activate("demo")))),
    node("h2", t("Recent projects")),
    group("div", "project-list", ...(projects.length ? projects.map(projectRow) : [node("p", t("Projects you open will appear here."), "empty")])),
    node("p", t("Analysis runs on this device. Connected agents can receive data you expose through MCP."), "foot"));
}

function select(choices, current) {
  const field = node("select");
  for (const [value, label] of choices) {
    const option = node("option", label);
    option.value = value;
    field.append(option);
  }
  field.value = current;
  return field;
}

function label(name, input, note) {
  input.setAttribute("aria-label", t(name));
  return group("label", "", node("span", t(name)), input, note && node("small", t(note)));
}

function inputLines(value) {
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function preflight() {
  const config = select([["", t("All detected configurations")], ...setup.configs.map((item) => [item, item])], setup.settings.config ?? "");
  const exclude = node("textarea");
  const tests = node("textarea");
  exclude.rows = 2;
  tests.rows = 2;
  exclude.value = setup.settings.exclude.join("\n");
  tests.value = setup.settings.tests.join("\n");
  const supported = setup.configs.length > 0 || setup.limited;
  const analyze = button("Analyze project", () => {
    setup.settings = { config: config.value || null, exclude: inputLines(exclude.value), tests: inputLines(tests.value) };
    activate("activate", { key: setup.key, settings: setup.settings });
  }, "primary");
  analyze.disabled ||= !supported;
  const facts = group("dl", "facts",
    node("dt", t("Files seen during setup")), node("dd", "TypeScript " + setup.typescript + " · JavaScript " + setup.javascript),
    node("dt", t("Git repository")), node("dd", t(setup.git ? "Folder contains a Git repository marker." : "No Git repository marker.")),
    node("dt", t("Project compiler")), node("dd", setup.projectCompiler ?? t("Not detected")),
    node("dt", t("Bundled analyzer")), node("dd", "TypeScript " + state.engineVersion),
    setup.workspace && node("dt", t("Workspace")), setup.workspace && node("dd", setup.workspace));
  return group("div", "landing narrow", node("h1", t("Project setup")), node("p", setup.root, "path"),
    group("section", "panel", facts,
      setup.missingDependencies && node("p", t("Dependencies are not installed. External types may be unresolved."), "warning"),
      setup.limited && node("p", t("Preflight scan was bounded. The analysis scope is resolved when indexing starts.")),
      !supported && node("p", t("No supported configuration was found. Select a folder with tsconfig.json, jsconfig.json, or a configured workspace."), "error")),
    group("section", "panel form", label("Select an analysis scope", config), label("Exclude directories", exclude, "Use one project-relative directory per line."),
      label("Test files for Guardian", tests, "List Node test files you want to make available for manual approval.")),
    group("div", "actions", analyze, button("Cancel", () => navigate(state.current ? "workspace" : "welcome"))));
}

const stageMessage = {
  discovery: "Finding configurations", compiler: "Starting TypeScript", relations: "Extracting code relationships", save: "Saving the index",
};
function projectStatus(current) {
  const { status, project } = current;
  const name = status.state === "indexing" ? stageMessage[status.stage] ?? "Preparing analysis" :
    ({ ready: "Index ready", stale: "Previous index", paused: "Analysis paused", error: "Analysis stopped" })[status.state];
  const scope = project.settings.config || project.settings.exclude.length ? t("Partial scope") : t("Full configured scope");
  return { name: t(name), scope, metrics: status.metrics
    ? [t("Files") + " " + status.metrics.indexedFiles, t("Symbols") + " " + status.metrics.symbols,
      t("Relations") + " " + status.metrics.relations,
      status.metrics.excludedFiles && t("Unindexed in scope") + " " + status.metrics.excludedFiles,
      t("RSS") + " " + status.metrics.rssMiB + " MiB"].filter(Boolean).join(" · ") : "" };
}
function setWorkspaceStatus(current) {
  const status = projectStatus(current);
  screen.querySelector("#desktop-stage").textContent = status.name;
  screen.querySelector("#desktop-stage").dataset.state = current.status.state;
  screen.querySelector("#desktop-scope").textContent = status.scope;
  screen.querySelector("#desktop-metrics").textContent = status.metrics;
  const close = screen.querySelector("#close-project");
  close.textContent = t(current.status.state === "indexing" ? "Cancel analysis" : "Close project");
}

function demoGuide() {
  return group("details", "demo-guide", node("summary", t("Demo guide")),
    node("p", t("Start the Inventory walkthrough in Guided Workflow to follow the contract and verification steps.")),
    group("ol", "",
      node("li", t("In Code Map, find totalInventoryValue and follow calls between the UI, service, and data modules.")),
      node("li", t("Open Impact Analysis to see priority candidates before changing that function.")),
      node("li", t("In Change Guardian, capture a baseline. Then apply the demo fix and inspect the resolved architecture violation.")),
      node("li", t("Open Handoff Center to inspect the prepared task packet. Its source is the demo fixture."))),
    group("div", "actions",
      button("Apply demo fix", () => {
        if (confirm(t("Apply the example change to the CodeMind demo copy?"))) {
          void perform("fixDemo", {}, () => notify(t("Demo fix saved. Check Architecture Guardian after indexing.")));
        }
      }),
      button("Reset demo", () => {
        if (confirm(t("Reset the CodeMind demo? The previous demo copy is kept as a backup."))) activate("resetDemo");
      })));
}

function renderWorkspace() {
  const current = state.current;
  if (!current) {
    workspaceKey = undefined;
    workspacePane.replaceChildren();
    return;
  }
  const key = [current.project.id, current.url, current.status.state === "error"].join(":");
  if (key === workspaceKey && screen.querySelector("#desktop-stage")) {
    workspacePane.querySelector("#close-project").textContent = t("Close project");
    workspacePane.querySelector("#edit-scope").textContent = t("Analysis scope");
    const guide = workspacePane.querySelector(".demo-guide");
    if (guide && guide.lang !== state.preferences.language) {
      const translated = demoGuide();
      translated.lang = state.preferences.language;
      translated.open = guide.open;
      guide.replaceWith(translated);
    }
    setWorkspaceStatus(current);
    sendDashboardPreferences();
    return;
  }
  workspaceKey = key;
  readyFrame = undefined;
  dashboardPreferencesKey = undefined;
  const { status, project, url } = current;
  const close = button("Close project", () => void perform("close", {}, () => { route = "welcome"; }), "quiet");
  close.id = "close-project";
  const editScope = button("Analysis scope", () => {
      void perform("inspect", { id: project.id }, (result) => { setup = result; route = "setup"; });
    }, "quiet");
  editScope.id = "edit-scope";
  const bar = group("div", "workspace-bar", node("span", "", "signal"),
    node("span", ""), node("span", ""), group("div", "actions", editScope, close));
  bar.tabIndex = -1;
  bar.children[0].id = "desktop-stage";
  bar.children[0].setAttribute("role", "status");
  bar.children[1].id = "desktop-scope";
  bar.children[2].id = "desktop-metrics";
  if (url && status.state !== "error") {
    const canvas = node("iframe", undefined, "embedded");
    const params = new URLSearchParams({ lang: state.preferences.language, theme: state.preferences.theme, mode: state.preferences.mode, embed: "1" });
    canvas.src = url + "/?" + params;
    canvas.title = "CodeMind workspace";
    canvas.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-downloads");
    const guide = project.demo && demoGuide();
    if (guide) guide.lang = state.preferences.language;
    workspacePane.replaceChildren(bar, ...(guide ? [guide] : []), canvas);
  } else {
    workspacePane.replaceChildren(bar, group("div", "landing narrow", node("h1", project.demo ? t("Inventory demo") : project.name),
      status.error && node("p", status.error, "error"),
      status.state === "error" && button("Retry", () => activate("retry"), "primary")));
  }
  setWorkspaceStatus(current);
}

function companionSettings() {
  const settings = state.companion;
  if (!settings) return null;
  const update = (patch) => void perform("companionSettings", patch);
  const toggle = (key, title) => {
    const input = node("input");
    input.type = "checkbox";
    input.checked = settings[key];
    input.disabled = busy;
    input.addEventListener("change", () => update({ [key]: input.checked }));
    return group("label", "mindy-toggle", input, node("span", t(title)));
  };
  const size = select(["small", "medium", "large"].map((key) => [key, t(key)]), settings.size);
  size.disabled = busy;
  size.addEventListener("change", () => update({ size: size.value }));
  const preview = node("img");
  preview.alt = "";
  preview.src = settings.appearance ? "/mindy-appearance.png?v=" + settings.appearance.key : "/mindy.svg";
  const look = group("div", "mindy-preview", preview);
  look.dataset.mode = settings.appearance?.mode ?? "default";
  const recent = settings.recent.map((event) => {
    const { title } = mindyLabels(state.preferences.language, event.reason, event.alerts, event.exception);
    return group("li", "", node("span", title),
      node("time", new Date(event.at).toLocaleTimeString(state.preferences.language, { hour: "2-digit", minute: "2-digit" })));
  });
  return group("section", "panel form mindy-settings",
    group("div", "mindy-heading", node("h2", t("Desktop Companion")), toggle("enabled", "Enable Mindy")),
    group("div", "mindy-grid", label("Character size", size), toggle("alwaysOnTop", "Always on top"),
      toggle("bubble", "Show speech bubbles"), toggle("importantOnly", "Important notifications only"),
      toggle("paused", "Pause notifications"), toggle("animate", "Animate character"), toggle("reducedMotion", "Reduce motion")),
    group("div", "actions",
      settings.enabled && button(settings.visible ? "Hide Mindy" : "Show Mindy",
        () => void perform(settings.visible ? "companionHide" : "companionShow")),
      button("Reset position", () => update({ resetPosition: true }), "quiet")),
    group("div", "mindy-appearance", look, group("div", "form",
      node("h3", t("Appearance")), node("p", t("Preview") + " · " + t(settings.appearance?.mode === "sheet" ?
        "Custom pose sheet" : settings.appearance ? "Custom PNG" : "Default Mindy")),
      group("div", "actions", button("Import PNG", () => void perform("companionImport", { mode: "image" })),
        button("Import pose sheet", () => void perform("companionImport", { mode: "sheet" })),
        settings.appearance && button("Restore default appearance", () => void perform("companionRestore"), "quiet")),
      group("details", "", node("summary", t("PNG format")),
        node("p", t("Use a PNG up to 8 MB and 2048 × 2048 pixels. Transparency is supported.")),
        node("p", t("For poses, use eight equal square cells in four columns and two rows.")),
        node("p", t("The top row shows idle, activity, review and verification. The bottom row shows violation, attention, verified and disconnected."))))),
    group("details", "mindy-recent", node("summary", t("Recent notifications")), recent.length ? group("ol", "", ...recent) :
      node("p", t("Notifications appear here as project status changes."))));
}

function preferences() {
  const language = select([["en", t("English")], ["ko", t("Korean")]], state.preferences.language);
  const theme = select([["dark", t("Dark")], ["light", t("Light")]], state.preferences.theme);
  const mode = select([["simple", t("Simple Mode")], ["expert", t("Expert Mode")]], state.preferences.mode);
  for (const [key, control] of Object.entries({ language, theme, mode })) {
    control.id = "preference-" + key;
    control.disabled = busy;
    control.addEventListener("change", async () => {
      await perform("preferences", { [key]: control.value });
      page.querySelector("#" + control.id)?.focus({ preventScroll: true });
    });
  }
  return group("div", "landing narrow", node("h1", t("Settings")),
    group("section", "panel form", label("Language", language), label("Theme", theme), label("Workspace mode", mode,
      "Simple Mode starts with the guided workflow. Expert Mode shows all analysis and collaboration views.")),
    companionSettings(),
    node("p", t("Changing projects keeps existing agent registrations bound to their own project.")),
    node("p", t("Use the workspace settings to review the scope, dependency availability, and test files before analysis.")),
    group("div", "actions", button(state.current ? "Back to workspace" : "Back to home", () => navigate(state.current ? "workspace" : "welcome")),
      button("Open local log folder", () => void perform("logs"), "quiet")));
}

function sendDashboardPreferences() {
  const current = state.current;
  const next = JSON.stringify(state.preferences);
  if (!current?.url || !readyFrame || dashboardPreferencesKey === next) return;
  readyFrame.contentWindow.postMessage({ type: "codemind:workspace:preferences", preferences: state.preferences }, current.url);
  dashboardPreferencesKey = next;
}

function deliverMindyDestination() {
  const frame = screen.querySelector("iframe");
  const current = state?.current;
  if (!mindyDestination || !current?.url || mindyDestination.projectId !== current.project.id ||
    readyFrame !== frame) return;
  frame.contentWindow.postMessage({ type: "codemind:mindy:route", destination: mindyDestination }, current.url);
  mindyDestination = undefined;
}

window.addEventListener("message", (event) => {
  const frame = screen.querySelector("iframe");
  if (state?.current?.url !== event.origin || event.source !== frame?.contentWindow) return;
  if (event.data === "codemind:preferences") navigate("settings");
  if (event.data === "codemind:mindy:ready") {
    readyFrame = frame;
    sendDashboardPreferences();
    deliverMindyDestination();
  }
});

function render() {
  if (!state) return;
  document.documentElement.lang = state.preferences.language;
  document.documentElement.dataset.theme = state.preferences.theme;
  document.body.dataset.route = route;
  document.querySelector("#version").textContent = "v" + state.version;
  const project = state.current?.project;
  document.querySelector("#bar-project").textContent = project?.demo && project.name === "Inventory demo" ? t(project.name) : project?.name ?? "";
  document.querySelector("#documentation").textContent = t("Documentation");
  document.querySelector("#settings").textContent = t("Settings");
  document.querySelector("#home").setAttribute("aria-label", t("Home"));
  if (route === "workspace" && !state.current) route = "welcome";
  workspacePane.hidden = route !== "workspace";
  page.hidden = route === "workspace";
  renderWorkspace();
  if (!page.hidden) page.replaceChildren(route === "setup" ? preflight() : route === "settings" ? preferences() : welcome());
}

document.querySelector("#home").addEventListener("click", () => navigate("welcome"));
document.querySelector("#documentation").addEventListener("click", () => void perform("docs"));
document.querySelector("#settings").addEventListener("click", () => navigate("settings"));
api.subscribe((event) => {
  const changed = JSON.stringify(state?.companion) !== JSON.stringify(event.companion);
  state = event;
  if (mindyDestination?.projectId !== state.current?.project.id) mindyDestination = undefined;
  if (route === "workspace") render();
  else renderWorkspace();
  if (route === "settings" && changed && !busy) {
    // Keep the open preferences controls and their focus while new notifications arrive.
    const list = screen.querySelector(".mindy-recent");
    const next = companionSettings()?.querySelector(".mindy-recent");
    if (list && next) list.replaceChildren(...next.childNodes);
  }
});
api.onCompanionOpen((destination) => {
  if (!destination || destination.projectId !== (state?.current?.project.id ?? null)) return;
  if (!state.current?.url) { navigate(state.current ? "workspace" : "welcome"); return; }
  mindyDestination = destination;
  if (route !== "workspace") navigate("workspace");
  deliverMindyDestination();
});
state = await api.request("state");
render();
