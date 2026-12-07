const { dirname, join } = require("node:path");
const { rm } = require("node:fs/promises");
const { version, devDependencies } = require("../package.json");
const artifact = (kind) => "CodeMind-" + version + "-" + kind + "-x64." + "$" + "{ext}";

module.exports = {
  appId: "dev.codemind.desktop",
  productName: "CodeMind",
  electronVersion: devDependencies.electron,
  electronDist: dirname(require("electron")),
  asar: false,
  directories: { output: join("release", version) },
  files: ["desktop/main.cjs", "desktop/preload.cjs", "desktop/projects.cjs", "desktop/demo/**", "desktop/companion/**",
    "desktop/index.html", "desktop/shell.css", "desktop/renderer.js", "desktop/strings.js",
    "dist/**", "web/**", "schemas/**", "package.json", "THIRD_PARTY_NOTICES",
    "!**/*.map"],
  // Builder's ZIP cache uses the directory timestamp, which can miss edited descendants.
  afterPack: ({ outDir }) => rm(join(outDir, "CodeMind-" + version + "-Portable-x64.zip"), { force: true }),
  extraResources: [
    { from: ".local/desktop-runtime", to: "runtime", filter: ["node.exe", "LICENSE.Node.txt"] },
    // The normal dependency filter excludes declarations that the bundled analyzer needs.
    { from: "node_modules/typescript/lib", to: "app/node_modules/typescript/lib", filter: ["lib*.d.ts"] },
  ],
  electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false },
  win: { signExecutable: false, icon: "desktop/icon.ico", artifactName: artifact("Portable") },
  nsis: {
    artifactName: artifact("Setup"),
    include: "desktop/installer.nsh",
    oneClick: false, perMachine: false, allowElevation: false, allowToChangeInstallationDirectory: true,
    createDesktopShortcut: "always", createStartMenuShortcut: true, deleteAppDataOnUninstall: false,
  },
};
