const { BrowserWindow, Menu, dialog, ipcMain, nativeImage, screen, session } = require("electron");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { importAppearance, loadAppearance } = require("./appearance.cjs");
const { clampBounds, normalSettings, notifications, selectState, sizes } = require("./state.cjs");

const home = "codemind://companion/";
const mime = new Map([
  ["/", ["index.html", "text/html"]], ["/renderer.js", ["renderer.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]], ["/labels.js", ["labels.js", "text/javascript"]],
  ["/mindy.svg", ["assets/mindy.svg", "image/svg+xml"]],
]);
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const channels = ["state", "open", "menu"];
const editable = ["enabled", "alwaysOnTop", "size", "bubble", "importantOnly", "paused", "animate", "reducedMotion"];
const maxAge = 12_000;

async function createCompanion({ registry, offscreen, mainWindow, open, publish, enqueue }) {
  const sandbox = session.fromPartition("codemind-companion");
  sandbox.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  sandbox.setPermissionCheckHandler(() => false);
  sandbox.on("will-download", (event) => event.preventDefault());
  let window, poll, deferred, moveTimer, pending, current, indexKey, appearance;
  let counter = 0;
  let hidden = false;
  let stopped = false;
  let status = selectState(null, null, Date.now());
  let history = [];
  let bubbleUntil = 0;
  const announce = notifications();
  const { translate } = await import("./labels.js");
  const settings = () => registry.data.companion;
  const preferences = () => registry.data.preferences;
  const label = (name) => translate(preferences().language, name);
  appearance = await loadAppearance(registry.directory, settings().appearance);

  function imageResponse(url) {
    if (!appearance || url.search !== "?v=" + appearance.selection.key) return new Response(null, { status: 404 });
    return new Response(appearance.data, { headers: { "content-type": "image/png", "cache-control": "no-store",
      "x-content-type-options": "nosniff" } });
  }
  await sandbox.protocol.handle("codemind", async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "companion" || request.method !== "GET") return new Response(null, { status: 404 });
    if (url.pathname === "/appearance.png") return imageResponse(url);
    const entry = mime.get(url.pathname);
    if (!entry) return new Response(null, { status: 404 });
    return new Response(await readFile(join(__dirname, entry[0])), { headers: {
      "content-type": entry[1] + "; charset=utf-8", "content-security-policy": csp, "x-content-type-options": "nosniff",
    } });
  });

  const state = () => ({
    state: status.state, reason: status.reason, alerts: status.alerts, missing: status.missing, exception: status.exception,
    bubbleUntil, language: preferences().language, theme: preferences().theme, animate: settings().animate, reducedMotion: settings().reducedMotion,
    appearance: appearance?.selection ?? null,
  });
  function render() {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send("codemind:mindy:status", state());
  }
  function update(next) {
    const latestNotification = history[0];
    if (next.reason !== status.reason || next.projectId !== status.projectId || next.contractId !== status.contractId) bubbleUntil = 0;
    status = next;
    const notification = announce(status, settings(), Date.now());
    if (notification.show) bubbleUntil = Date.now() + 6800;
    if (!settings().bubble || settings().paused) bubbleUntil = 0;
    history = notification.history;
    render();
    if (history[0] !== latestNotification) publish();
  }
  const fallback = () => update(selectState(current?.project?.id ?? null, null, Date.now()));
  function sample() {
    if (!window || stopped) return;
    const now = Date.now();
    if (now - status.at > maxAge && status.state !== "disconnected") fallback();
    if (pending && now - pending.at <= maxAge) return;
    pending = null;
    if (current?.status?.state !== "ready" || !current.child.connected) return;
    const request = { id: ++counter, at: now, current, indexKey, dirty: false };
    pending = request;
    current.child.send({ type: "companion-status", id: request.id }, (error) => {
      if (error && pending === request) { pending = null; fallback(); }
    });
  }
  function dirty() {
    if (!window || stopped) return;
    if (pending) pending.dirty = true;
    if (!deferred) deferred = setTimeout(() => { deferred = undefined; sample(); }, 60);
  }
  function workspace(next) {
    const key = next ? [next.status?.state, next.status?.revision, next.status?.freshness?.generation].join(":") : "";
    if (current === next && indexKey === key) return;
    const changedProject = current !== next;
    const changedGeneration = current === next && indexKey?.split(":")[2] !== key.split(":")[2];
    indexKey = key;
    current = next;
    if (changedProject || changedGeneration || next?.status?.state !== "ready") {
      pending = null;
      bubbleUntil = 0;
      if (window) fallback();
    }
    dirty();
  }
  function receive(sender, message) {
    if (sender !== current || !window) return;
    if (message.type === "companion-dirty") { dirty(); return; }
    if (message.type !== "companion-status" || !pending || pending.id !== message.id) return;
    const request = pending;
    pending = null;
    if (request.current === current && request.indexKey === indexKey && current.status?.state === "ready" && Date.now() - request.at < maxAge) {
      update(selectState(current.project.id, message.facts, Date.now()));
    }
    if (request.dirty) dirty();
  }

  function bounds(position) {
    const size = sizes[settings().size];
    const displays = screen.getAllDisplays();
    // A lost display returns the character to the primary work area. Electron screen and bounds use DIP.
    const contains = (area, x, y) => x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
    const chosen = position && (displays.find(({ workArea }) => contains(workArea, position.x + size.width / 2, position.y + size.height / 2)) ??
      displays.find(({ workArea }) => contains(workArea, position.x, position.y)));
    return clampBounds(chosen ? position : null, (chosen || screen.getPrimaryDisplay()).workArea, size);
  }
  function place(position) {
    if (!window || window.isDestroyed()) return;
    const next = bounds(position);
    const previous = window.getBounds();
    // On fractional Windows scaling, the physical rectangle can round back by one DIP.
    if (Object.keys(next).some((key) => Math.abs(next[key] - previous[key]) > 1)) window.setBounds(next);
  }
  async function save(patch) {
    const previous = settings();
    registry.data.companion = normalSettings({ ...previous, ...patch });
    try { await registry.save(); }
    catch (error) { registry.data.companion = previous; throw error; }
  }
  function queuePosition(position) {
    void enqueue(async () => {
      const old = settings().position;
      if (settings().enabled && (old?.x !== position.x || old?.y !== position.y)) await save({ position });
    }).catch(() => {});
  }
  const displayChanged = () => {
    if (!window || window.isDestroyed()) return;
    const { x, y } = window.getBounds();
    place({ x, y });
  };
  const displayEvents = ["display-added", "display-removed", "display-metrics-changed"];
  function teardown() {
    clearInterval(poll);
    clearTimeout(deferred);
    clearTimeout(moveTimer);
    poll = deferred = moveTimer = pending = undefined;
    for (const event of displayEvents) screen.off(event, displayChanged);
    bubbleUntil = 0;
  }
  function closeWindow(remember = true) {
    const previous = window;
    if (previous && !previous.isDestroyed() && remember && moveTimer) {
      const { x, y } = previous.getBounds();
      queuePosition({ x, y });
    }
    window = undefined;
    teardown();
    if (previous && !previous.isDestroyed()) previous.destroy();
  }
  async function sync(position = false) {
    if (stopped || hidden || !settings().enabled || !mainWindow() || mainWindow().isDestroyed()) { closeWindow(); return; }
    if (window && !window.isDestroyed()) {
      window.setAlwaysOnTop(settings().alwaysOnTop);
      if (position) place(settings().position);
      if (!settings().bubble || settings().paused) bubbleUntil = 0;
      render();
      return;
    }
    try {
      const pet = new BrowserWindow({ ...bounds(settings().position), title: "CodeMind Mindy",
        show: false, transparent: true, backgroundColor: "#00000000", frame: false, alwaysOnTop: settings().alwaysOnTop,
        resizable: false, maximizable: false, minimizable: false, fullscreenable: false, focusable: false, skipTaskbar: true,
        hasShadow: false, autoHideMenuBar: true,
        webPreferences: { session: sandbox, preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true,
          nodeIntegration: false, webSecurity: true, offscreen },
      });
      window = pet;
      pet.setMenu(null);
      pet.webContents.on("will-navigate", (event) => event.preventDefault());
      pet.webContents.on("will-frame-navigate", (event) => event.preventDefault());
      pet.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      pet.once("ready-to-show", () => { if (!offscreen && window === pet) pet.showInactive(); });
      pet.webContents.once("render-process-gone", () => {
        if (window === pet) { hidden = true; closeWindow(); publish(); }
      });
      pet.on("move", () => {
        clearTimeout(moveTimer);
        moveTimer = setTimeout(() => {
          moveTimer = undefined;
          if (window !== pet) return;
          displayChanged();
          const { x, y } = pet.getBounds();
          queuePosition({ x, y });
        }, 250);
      });
      pet.on("closed", () => {
        if (window !== pet) return;
        hidden = true;
        window = undefined;
        teardown();
        publish();
      });
      for (const event of displayEvents) screen.on(event, displayChanged);
      fallback();
      poll = setInterval(sample, 2000);
      dirty();
      await pet.loadURL(home);
    } catch {
      hidden = true;
      closeWindow();
    }
  }
  async function change(input) {
    const patch = Object.fromEntries(editable.filter((key) => Object.hasOwn(input, key)).map((key) => [key, input[key]]));
    if (input.resetPosition === true) patch.position = null;
    await save(patch);
    if (input.enabled === true) hidden = false;
    await sync(Object.hasOwn(patch, "position") || Object.hasOwn(patch, "size"));
    publish();
  }
  async function show() {
    hidden = false;
    await sync();
    publish();
  }
  function hide() {
    hidden = true;
    closeWindow();
    publish();
  }
  async function choose(mode) {
    if (mode !== "image" && mode !== "sheet") throw new Error("Choose a PNG image or a PNG pose sheet.");
    const result = await dialog.showOpenDialog(mainWindow(), { title: label(mode === "sheet" ? "Import pose sheet" : "Import PNG"),
      properties: ["openFile"], filters: [{ name: "PNG", extensions: ["png"] }] });
    if (result.canceled || result.filePaths.length !== 1) return;
    const selected = await importAppearance(registry.directory, result.filePaths[0], mode, nativeImage);
    await save({ appearance: selected.selection });
    appearance = selected;
    render();
    publish();
  }
  async function resetAppearance() {
    await save({ appearance: null });
    appearance = null;
    render();
    publish();
  }
  function go(overview = false) {
    const next = current?.status?.state === "ready" && status.projectId === current.project.id && Date.now() - status.at < maxAge ? status : null;
    open({ view: overview ? "overview" : next?.view ?? "overview", projectId: current?.project?.id ?? null,
      contractId: overview ? null : next?.contractId, revision: overview ? null : next?.revision,
      arenaId: overview ? null : next?.arenaId });
  }
  function menu() {
    const config = settings();
    const run = (task) => () => { void enqueue(task).catch(() => {}); };
    Menu.buildFromTemplate([
      { label: label("Open CodeMind"), click: () => go(true) },
      { label: label("View current status"), click: () => go() },
      { type: "separator" },
      { label: label("Always on top"), type: "checkbox", checked: config.alwaysOnTop, click: run(() => change({ alwaysOnTop: !config.alwaysOnTop })) },
      { label: label("Pause notifications"), type: "checkbox", checked: config.paused, click: run(() => change({ paused: !config.paused })) },
      { label: label("Character size"), submenu: ["small", "medium", "large"].map((size) => ({
        label: label(size), type: "radio", checked: config.size === size, click: run(() => change({ size })),
      })) },
      { type: "separator" },
      { label: label("Hide Mindy"), click: hide },
      { label: label("Disable Mindy"), click: run(() => change({ enabled: false })) },
    ]).popup({ window });
  }
  for (const name of channels) ipcMain.handle("codemind:mindy:" + name, (event) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== home) return null;
    if (name === "state") return state();
    if (name === "open") go();
    if (name === "menu") menu();
    return null;
  });
  return {
    sync, workspace, receive, change, choose, resetAppearance, show, hide, imageResponse,
    snapshot: () => ({ ...settings(), appearance: appearance?.selection ?? null, visible: Boolean(window), recent: history }),
    close: () => { stopped = true; closeWindow(); for (const name of channels) ipcMain.removeHandler("codemind:mindy:" + name); },
  };
}

module.exports = { createCompanion };
