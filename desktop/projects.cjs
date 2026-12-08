const { createHash, randomUUID } = require("node:crypto");
const { lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } = require("node:fs/promises");
const { basename, isAbsolute, join, relative, sep } = require("node:path");
const { normalSettings } = require("./companion/state.cjs");

const ignored = new Set([".git", ".codemind", ".local", ".codemind-bench", "node_modules", "dist", "coverage", ".next", ".turbo", ".cache"]);
const configName = /^(?:tsconfig(?:\.[\w.-]+)?|jsconfig)\.json$/i;

function relativeNames(value, maximum) {
  if (!Array.isArray(value) || value.length > maximum) throw new Error("Too many project paths were supplied.");
  return [...new Set(value.map((name) => {
    if (typeof name !== "string" || !name.trim() || name.length > 320 || /[:\u0000-\u001f]/u.test(name)) throw new Error("Use project-relative paths.");
    const clean = name.trim().replaceAll("\\", "/").replace(/\/+$/, "");
    if (clean.split("/").some((part) => !part || part === "." || part === "..")) throw new Error("Use project-relative paths.");
    return clean;
  }))];
}

function projectSettings(input = {}) {
  const config = input.config ? relativeNames([input.config], 1)[0] : null;
  if (config && !configName.test(basename(config))) throw new Error("Select a TypeScript or JavaScript configuration.");
  return { config, exclude: relativeNames(input.exclude ?? [], 20), tests: relativeNames(input.tests ?? [], 20) };
}

async function projectRoot(path) {
  if (typeof path !== "string" || path.length > 750 || !isAbsolute(path)) throw new Error("Choose a local project folder.");
  try {
    const root = await realpath(path);
    if (!(await stat(root)).isDirectory()) throw new Error("Folder required.");
    return root;
  } catch {
    throw new Error("The project folder is unavailable. Use Locate to choose its new location.");
  }
}

async function readJson(path, limit = 262_144) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw new Error("A project descriptor could not be safely read.");
  return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
}

async function present(path) {
  try { return await lstat(path); } catch { return null; }
}

async function inspectProject(path) {
  const root = await projectRoot(path);
  const directories = [{ path: root, depth: 0 }];
  const configs = [];
  let seen = 0, typescript = 0, javascript = 0, limited = false;
  while (directories.length) {
    const folder = directories.shift();
    const entries = await readdir(folder.path, { withFileTypes: true }).catch(() => []);
    for (const item of entries) {
      if (++seen > 6000) { limited = true; break; }
      if (item.isSymbolicLink() || ignored.has(item.name.toLowerCase())) continue;
      const full = join(folder.path, item.name);
      if (item.isDirectory()) {
        if (folder.depth < 6 && directories.length < 180) directories.push({ path: full, depth: folder.depth + 1 });
        else limited = true;
      } else if (item.isFile()) {
        if (configName.test(item.name)) configs.push(relative(root, full).split(sep).join("/"));
        else if (/\.(?:[cm]?ts|tsx)$/i.test(item.name)) typescript++;
        else if (/\.(?:[cm]?js|jsx)$/i.test(item.name)) javascript++;
      }
    }
    if (seen > 6000) break;
  }
  const [pkg, git, modules, pnpm] = await Promise.all([
    readJson(join(root, "package.json")).catch(() => null),
    present(join(root, ".git")), present(join(root, "node_modules")), present(join(root, "pnpm-workspace.yaml")),
  ]);
  let projectCompiler = null;
  try {
    const compiler = await realpath(join(root, "node_modules", "typescript", "package.json"));
    const under = relative(root, compiler);
    if (under && !isAbsolute(under) && under !== ".." && !under.startsWith(".." + sep)) {
      const version = (await readJson(compiler)).version;
      if (typeof version === "string" && /^[\w.+-]{1,48}$/.test(version)) projectCompiler = version;
    }
  } catch { /* A local TypeScript installation is optional for the bundled engine. */ }
  return {
    root, name: typeof pkg?.name === "string" && pkg.name.length <= 90 ? pkg.name : basename(root),
    configs: configs.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)).slice(0, 100),
    typescript, javascript, limited, git: !!git, workspace: pnpm ? "pnpm" : pkg?.workspaces ? "npm" : null,
    manifest: !!pkg, missingDependencies: !!((Object.keys(pkg?.dependencies ?? {}).length || Object.keys(pkg?.devDependencies ?? {}).length) && !modules),
    projectCompiler,
  };
}

class Registry {
  constructor(directory, systemLanguage = "en") {
    this.directory = directory;
    this.path = join(directory, "workspaces.json");
    this.data = { version: 1, projects: [], preferences: {
      language: /^ko(?:-|$)/i.test(systemLanguage) ? "ko" : "en", theme: "dark", mode: "simple",
    }, companion: normalSettings() };
  }

  async load() {
    await mkdir(this.directory, { recursive: true });
    if (!await present(this.path)) return;
    try {
      const saved = await readJson(this.path, 768_000);
      if (saved.version !== 1 || !Array.isArray(saved.projects) || saved.projects.length > 100) throw new Error("Unsupported workspace registry.");
      this.data.projects = saved.projects.filter((p) => p && /^[0-9a-f]{24}$/.test(p.id) && typeof p.root === "string" &&
        isAbsolute(p.root) && typeof p.name === "string" && p.name.length <= 90 && Number.isFinite(p.opened)).map((p) =>
        ({ id: p.id, root: p.root, name: p.name, opened: p.opened, favorite: !!p.favorite, demo: !!p.demo, settings: projectSettings(p.settings) }));
      this.data.preferences = this.preferences(saved.preferences ?? {}, { ...this.data.preferences, mode: "expert" });
      this.data.companion = normalSettings(saved.companion);
    } catch {
      // Keep an unreadable registry available for recovery when the next setting is saved.
      const backup = this.path + ".unreadable-" + randomUUID();
      await rename(this.path, backup);
      this.data.projects = [];
    }
  }

  preferences(value, previous = this.data.preferences) {
    return {
      language: ["en", "ko"].includes(value.language) ? value.language : previous.language,
      theme: ["light", "dark"].includes(value.theme) ? value.theme : previous.theme,
      mode: ["simple", "expert"].includes(value.mode) ? value.mode : previous.mode,
    };
  }

  async save() {
    const temp = this.path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, JSON.stringify(this.data, null, 2), { flag: "wx" });
      await rename(temp, this.path);
    } finally { await unlink(temp).catch(() => {}); }
  }

  list() {
    return [...this.data.projects].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.opened - a.opened);
  }

  get(id) {
    const item = this.data.projects.find((p) => p.id === id);
    if (!item) throw new Error("This project is no longer registered.");
    return item;
  }

  register(root, name, options = {}) {
    const id = createHash("sha256").update(root.toLowerCase()).digest("hex").slice(0, 24);
    const old = this.data.projects.find((p) => p.id === id || p.id === options.replace);
    const project = { id, root, name: old?.name ?? name, opened: Date.now(), favorite: old?.favorite ?? false,
      demo: options.demo === true, settings: projectSettings(options.settings ?? old?.settings) };
    this.data.projects = [project, ...this.data.projects.filter((p) => p.id !== id && p.id !== options.replace)].slice(0, 100);
    return project;
  }
}

module.exports = { Registry, inspectProject, projectRoot, projectSettings, relativeNames, present, readJson };
