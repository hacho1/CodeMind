const { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { appendFile, cp, mkdir, readFile, rename, rm, stat, writeFile } = require("node:fs/promises");
const { isAbsolute, join, relative, resolve, sep } = require("node:path");
const { Registry, inspectProject, projectRoot, projectSettings, present } = require("./projects.cjs");
const { createCompanion } = require("./companion/window.cjs");

const home = "codemind://app/";
const docs = "https://github.com/hacho1/CodeMind/blob/codex/mvp/docs/QUICKSTART.md";
const assets = new Map([["/", ["index.html", "text/html"]], ["/shell.css", ["shell.css", "text/css"]],
  ["/renderer.js", ["renderer.js", "text/javascript"]], ["/strings.js", ["strings.js", "text/javascript"]],
  ["/mindy-labels.js", ["companion/labels.js", "text/javascript"]], ["/mindy.svg", ["companion/assets/mindy.svg", "image/svg+xml"]]]);
const requestedData = process.env.CODEMIND_USER_DATA;
const hidden = process.env.CODEMIND_DESKTOP_NO_SHOW === "1";
if (hidden) app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: "codemind", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setName("CodeMind");
app.setAppUserModelId("dev.codemind.desktop");
if (requestedData && isAbsolute(requestedData)) app.setPath("userData", requestedData);

let win, registry, active, draft, companion;
let serial = Promise.resolve();
let quitting = false;
let cleared = false;
let logs = Promise.resolve();
const detached = new Set();
const safeError = (error) => (error instanceof Error ? error.message : String(error)).slice(0, 600);

const dataDirectory = () => app.getPath("userData");
function logLifecycle(event, detail = {}) {
  logs = logs.then(async () => {
    const folder = dataDirectory();
    const path = join(folder, "desktop-events.jsonl");
    await mkdir(folder, { recursive: true });
    const info = await stat(path).catch(() => undefined);
    if (info?.size > 128 * 1024) await rename(path, path + ".previous");
    await appendFile(path, JSON.stringify({ time: new Date().toISOString(), event, ...detail }) + "\n");
  }).catch(() => {});
}

function snapshot() {
  return {
    version: app.getVersion(), engineVersion: require("../package.json").dependencies.typescript,
    projects: registry.list(), preferences: registry.data.preferences,
    companion: companion?.snapshot() ?? null,
    current: active ? { project: active.project, url: active.url ?? null, status: active.status ?? { state: "indexing", stage: "discovery" } } : null,
  };
}

function publish() {
  companion?.workspace(active);
  if (win && !win.isDestroyed()) win.webContents.send("codemind:state", snapshot());
}

function enqueue(action) {
  const pending = serial.then(action);
  serial = pending.catch(() => {});
  return pending;
}

function openCompanionDestination(destination) {
  if (!win || win.isDestroyed() || destination.projectId !== (active?.project.id ?? null)) return;
  if (!hidden) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  win.webContents.send("codemind:companion-open", destination);
}

const engine = () => join(app.getAppPath(), "dist");
const runtime = () => app.isPackaged ? join(process.resourcesPath, "runtime", "node.exe")
  : process.env.CODEMIND_DESKTOP_NODE || join(app.getAppPath(), ".local", "desktop-runtime", "node.exe");

function childEnvironment(token) {
  const keep = /^(?:path|systemroot|systemdrive|windir|userprofile|localappdata|appdata|home|temp|tmp|pathext|programfiles(?:\(x86\))?|comspec|codemind_(?:codex|claude|agy)|codex_app_runtime_cli_path)$/i;
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.test(key))), CODEMIND_DESKTOP_TOKEN: token };
}

async function stop(current) {
  if (!current || current.child.exitCode !== null || current.child.signalCode) return;
  detached.add(current);
  await new Promise((done) => {
    const stopWaiting = () => { clearTimeout(timer); detached.delete(current); done(); };
    const timer = setTimeout(() => {
      current.child.kill();
      stopWaiting();
    }, 7_000);
    current.child.once("exit", stopWaiting);
    if (current.child.connected) current.child.send({ type: "shutdown" }, () => {});
    else current.child.kill();
  });
}

async function closeProject() {
  const previous = active;
  active = undefined;
  publish();
  await stop(previous);
}

async function begin(project) {
  await projectRoot(project.root);
  await closeProject();
  const node = runtime();
  if (!(await present(node))?.isFile()) throw new Error("The bundled Node.js runtime is missing. Reinstall CodeMind from the same package.");
  const token = randomBytes(32).toString("hex");
  const args = [project.root, "--port", "0"];
  const { config, exclude, tests } = project.settings;
  if (config || exclude.length) args.push("--scope", JSON.stringify({ config, exclude }));
  if (project.demo) args.push("--demo", "fixture");
  for (const path of tests) args.push("--test", path);
  const child = spawn(node, [join(engine(), "dashboard.js"), ...args], {
    cwd: app.getAppPath(), env: childEnvironment(token), windowsHide: true,
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const current = { project, token, child, status: undefined, url: undefined, failure: undefined };
  active = current;
  const started = performance.now();
  logLifecycle("workspace-started", { scoped: !!config || !!exclude.length, demo: project.demo });
  child.stderr.resume();
  child.on("message", (message) => {
    if (active !== current || !message || typeof message !== "object") return;
    if (message.type === "companion-status" || message.type === "companion-dirty") {
      companion?.receive(current, message);
      return;
    }
    if (message.type === "status" && message.status && typeof message.status.state === "string") {
      if (message.status.state === "error") logLifecycle("worker-error", { memoryLimit: /memory limit/i.test(message.status.error ?? "") });
      if (message.status.state === "ready" && current.status?.state !== "ready") {
        logLifecycle("index-ready", { millisecondsFromOpen: Math.round(performance.now() - started), mode: message.status.metrics?.mode });
      }
      current.status = message.status;
    }
    if (message.type === "ready" && Number.isInteger(message.port) && message.port > 0 && message.port < 65536) {
      current.url = "http://127.0.0.1:" + message.port;
      current.status = message.status;
    }
    if (message.type === "error") current.failure = message.code === "EADDRINUSE"
      ? "The local analysis port was unavailable. Retry to select a new port." : "The local analysis service could not listen.";
    publish();
  });
  child.on("error", () => {
    if (active !== current) return;
    current.failure = "CodeMind could not start its analysis runtime. Check the installation and try again.";
    current.url = undefined;
    current.status = { state: "error", error: current.failure };
    logLifecycle("workspace-start-failed");
    publish();
  });
  child.on("exit", (code, signal) => {
    detached.delete(current);
    logLifecycle("workspace-exited", { code, signal, requested: active !== current || quitting });
    if (active !== current || quitting) return;
    current.url = undefined;
    current.status = { state: "error", error: current.failure ??
      (code === 134 || code === 137 ? "Analysis reached a process memory limit. Narrow the scope and retry." :
        "The analysis process stopped. Retry or choose a smaller analysis scope.") };
    publish();
  });
  publish();
  return snapshot();
}

async function chooseProject(replace) {
  const selected = await dialog.showOpenDialog(win, { properties: ["openDirectory"], title: "Open a CodeMind project" });
  if (selected.canceled || selected.filePaths.length !== 1) return null;
  const facts = await inspectProject(selected.filePaths[0]);
  const previous = registry.data.projects.find((p) => p.root.toLowerCase() === facts.root.toLowerCase() || p.id === replace);
  draft = { ...facts, key: randomUUID(), replace, settings: previous?.settings ?? projectSettings() };
  return draft;
}

const demoFolder = () => join(app.getPath("userData"), "demo-workspace");
const demoMarker = "codemind-demo-v1";
const demoSettings = { tests: ["test/inventory.test.mjs"] };

async function ownedDemo() {
  const folder = demoFolder();
  const info = await present(folder);
  if (!info) return null;
  const marker = await present(join(folder, ".codemind-demo"));
  if (!info.isDirectory() || info.isSymbolicLink() || !marker?.isFile() || marker.isSymbolicLink() || marker.size > 64 ||
    (await readFile(join(folder, ".codemind-demo"), "utf8")).trim() !== demoMarker) {
    throw new Error("This location is already in use. CodeMind only resets demo copies it created.");
  }
  return folder;
}

async function demo(reset = false) {
  const folder = demoFolder();
  const existing = await ownedDemo();
  if (existing && reset) {
    if (active?.project.demo) await closeProject();
    await rename(existing, join(app.getPath("userData"), "demo-backup-" + randomUUID()));
  }
  if (!existing || reset) {
    const staging = join(app.getPath("userData"), "demo-preparing-" + randomUUID());
    await cp(join(app.getAppPath(), "desktop", "demo"), staging, { recursive: true, force: false, errorOnExist: true });
    await writeFile(join(staging, ".codemind-demo"), demoMarker, { flag: "wx" });
    await rename(staging, folder);
  }
  const root = await projectRoot(folder);
  const project = registry.register(root, "Inventory demo", { demo: true, settings: demoSettings });
  await registry.save();
  return begin(project);
}

async function fixDemo() {
  const owned = await ownedDemo();
  if (!owned || !active?.project.demo || active.project.root !== await projectRoot(owned)) {
    throw new Error("Open the CodeMind demo before applying its example change.");
  }
  const expected = await readFile(join(app.getAppPath(), "desktop", "demo", "src", "ui", "summary.ts"), "utf8");
  const { resolveProjectFile } = await import("./../dist/project-paths.js");
  const path = resolveProjectFile(active.project.root, "src/ui/summary.ts");
  if (!path || (await readFile(path, "utf8")).replaceAll("\r\n", "\n") !== expected.replaceAll("\r\n", "\n")) {
    throw new Error("The demo source has changed. Review it manually or reset the demo.");
  }
  const next = 'import { inventoryValueForDisplay } from "../service/value.ts";\n\nexport function summary(): string {\n  return "Inventory value: $" + inventoryValueForDisplay();\n}\n';
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, next, { flag: "wx" });
    if (resolveProjectFile(active.project.root, "src/ui/summary.ts") !== path ||
      (await readFile(path, "utf8")).replaceAll("\r\n", "\n") !== expected.replaceAll("\r\n", "\n")) {
      throw new Error("The example file changed during the update.");
    }
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

function knownLink(url) {
  if (url === docs) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port &&
      ["platform.openai.com", "developers.openai.com", "learn.chatgpt.com", "code.claude.com", "antigravity.google", "github.com"].includes(parsed.hostname) &&
      (parsed.hostname !== "github.com" || parsed.pathname.startsWith("/hacho1/CodeMind/"));
  } catch { return false; }
}

async function openLink(url) {
  if (knownLink(url)) await shell.openExternal(url);
  // Editor links are validated against the current project's physical root.
  else if (active && typeof url === "string" && url.startsWith("vscode://file/")) {
    const match = /^vscode:\/\/file\/([A-Za-z]:\/.+):(\d+)(?::\d+)?$/.exec(decodeURI(url));
    if (!match) return;
    const rel = relative(active.project.root, resolve(match[1]));
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) return;
    const { resolveProjectFile } = await import("./../dist/project-paths.js");
    if (resolveProjectFile(active.project.root, rel)) await shell.openExternal(url);
  }
}

async function action(method, input) {
  switch (method) {
    case "state": return snapshot();
    case "choose": return chooseProject();
    case "locate": return chooseProject(registry.get(input.id).id);
    case "activate": {
      if (!draft || input.key !== draft.key) throw new Error("Choose the project folder again.");
      const settings = projectSettings(input.settings);
      if (settings.config && !draft.configs.includes(settings.config)) throw new Error("Select a configuration found in the chosen project.");
      if (!draft.configs.length && !draft.limited) throw new Error("No TypeScript or JavaScript project configuration found.");
      const previous = registry.data.projects.find((project) => project.id === draft.replace);
      const project = registry.register(draft.root, previous?.name ?? draft.name, {
        settings, replace: draft.replace, demo: previous?.demo && draft.root === previous.root,
      });
      draft = undefined;
      await registry.save();
      return begin(project);
    }
    case "open": {
      const old = registry.get(input.id);
      await projectRoot(old.root);
      old.opened = Date.now();
      await registry.save();
      return begin(old);
    }
    case "inspect": {
      const current = registry.get(input.id);
      const facts = await inspectProject(current.root);
      draft = { ...facts, key: randomUUID(), replace: current.id, settings: current.settings };
      return draft;
    }
    case "rename": {
      const project = registry.get(input.id);
      if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 90) throw new Error("Use a project name of 1–90 characters.");
      project.name = input.name.trim();
      break;
    }
    case "favorite": {
      const project = registry.get(input.id);
      project.favorite = !project.favorite;
      break;
    }
    case "remove": {
      registry.get(input.id);
      if (active?.project.id === input.id) await closeProject();
      registry.data.projects = registry.data.projects.filter((p) => p.id !== input.id);
      break;
    }
    case "preferences": registry.data.preferences = registry.preferences(input); break;
    case "companionSettings": await companion?.change(input); return snapshot();
    case "companionShow": await companion?.show(); return snapshot();
    case "companionHide": companion?.hide(); return snapshot();
    case "companionImport": await companion?.choose(input.mode); return snapshot();
    case "companionRestore": await companion?.resetAppearance(); return snapshot();
    case "logs": await shell.openPath(dataDirectory()); return null;
    case "close": await closeProject(); return snapshot();
    case "retry": if (active) return begin(active.project); else return snapshot();
    case "demo": return demo();
    case "resetDemo": return demo(true);
    case "fixDemo": await fixDemo(); return snapshot();
    case "docs": await openLink(docs); return null;
    default: throw new Error("Unknown CodeMind action.");
  }
  await registry.save();
  if (method === "preferences") await companion?.sync();
  publish();
  return snapshot();
}

async function createWindow() {
  registry = new Registry(app.getPath("userData"), app.getPreferredSystemLanguages()[0] ?? app.getLocale());
  await registry.load();
  logLifecycle("desktop-started", { version: app.getVersion(), packaged: app.isPackaged });
  const desktopSession = session.fromPartition("codemind-desktop");
  const canWriteClipboard = (contents, permission, origin) => contents === win?.webContents && permission === "clipboard-sanitized-write" &&
    (origin === active?.url || origin === home.slice(0, -1));
  desktopSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestingUrl = URL.parse(details.requestingUrl);
    callback(!!requestingUrl && canWriteClipboard(contents, permission, requestingUrl.origin));
  });
  desktopSession.setPermissionCheckHandler(canWriteClipboard);
  desktopSession.protocol.handle("codemind", async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "app" || request.method !== "GET") return new Response(null, { status: 404 });
    if (url.pathname === "/mindy-appearance.png") return companion?.imageResponse(url) ?? new Response(null, { status: 404 });
    const asset = assets.get(url.pathname);
    if (!asset) return new Response(null, { status: 404 });
    return new Response(await readFile(join(__dirname, asset[0])), { headers: {
      "content-type": asset[1] + "; charset=utf-8", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; frame-src http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    } });
  });
  win = new BrowserWindow({
    title: "CodeMind", width: 1390, height: 940, minWidth: 760, minHeight: 610, show: false, autoHideMenuBar: true,
    backgroundColor: "#11131b",
    webPreferences: { session: desktopSession, preload: join(__dirname, "preload.cjs"), sandbox: true,
      contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, offscreen: hidden },
  });
  desktopSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    for (const key of Object.keys(headers)) if (key.toLowerCase() === "x-codemind-session") delete headers[key];
    if (active?.url && details.webContentsId === win?.webContents.id && new URL(details.url).origin === active.url) {
      headers["X-CodeMind-Session"] = active.token;
    }
    callback({ requestHeaders: headers });
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame || !active?.url || new URL(event.url).origin !== active.url) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openLink(url).catch(() => {});
    return { action: "deny" };
  });
  win.on("ready-to-show", () => { if (!hidden) win.show(); });
  win.on("closed", () => { companion?.close(); });
  ipcMain.handle("codemind:request", (event, method, input = {}) => {
    if (event.sender !== win?.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== home ||
      typeof method !== "string" || !input || typeof input !== "object" || Array.isArray(input)) {
      return { error: "This request is outside the desktop shell." };
    }
    const pending = enqueue(() => action(method, input));
    return pending.then((value) => ({ value }), (error) => ({ error: safeError(error) }));
  });
  companion = await createCompanion({ registry, offscreen: hidden, mainWindow: () => win, open: openCompanionDestination, publish, enqueue })
    .catch(() => { logLifecycle("companion-unavailable"); return undefined; });
  await win.loadURL(home);
  void companion?.sync();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!win || win.isDestroyed() || hidden) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(createWindow).catch((error) => {
    console.error("CodeMind startup failed:", safeError(error));
    if (!hidden) dialog.showErrorBox("CodeMind could not start", "Check that the application can write to its local data folder, then try again.");
    app.exit(1);
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (cleared) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    companion?.close();
    void serial.catch(() => {}).then(async () => {
      const current = active;
      active = undefined;
      await stop(current);
      for (const old of detached) old.child.kill();
      logLifecycle("desktop-exited");
      await logs;
      cleared = true;
      app.quit();
    });
  });
}
