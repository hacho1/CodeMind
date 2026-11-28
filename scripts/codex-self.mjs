import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const tomlPath = (path) => path.replaceAll("\\", "/");
const cli = process.env.CODEMIND_CODEX || "codex";
const args = [
  "-c", "mcp_servers.codemind.command=" + JSON.stringify(tomlPath(process.execPath)),
  "-c", "mcp_servers.codemind.args=" + JSON.stringify([tomlPath(entry), tomlPath(root)]),
  "-c", "mcp_servers.codemind.required=true",
  "-c", "mcp_servers.codemind.startup_timeout_sec=30",
  ...process.argv.slice(2),
];
try {
  const child = spawn(cli, args, { cwd: root, stdio: "inherit", windowsHide: true });
  const [exitCode] = await once(child, "close");
  process.exitCode = exitCode ?? 1;
} catch (error) {
  console.error("Unable to launch Codex:", error.message);
  process.exitCode = 1;
}
