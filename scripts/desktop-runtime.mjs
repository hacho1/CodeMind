import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const version = "24.22.3";
const expected = "86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6";
const folder = fileURLToPath(new URL("../.local/desktop-runtime/", import.meta.url));
const executable = join(folder, "node.exe");
const license = join(folder, "LICENSE.Node.txt");
const checksum = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The desktop build targets a Windows x64 host.");
await mkdir(folder, { recursive: true });
if (await checksum(executable).catch(() => "") !== expected) {
  const staged = executable + ".download-" + process.pid;
  try {
    const response = await fetch("https://nodejs.org/dist/v" + version + "/win-x64/node.exe", { signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw new Error("The official Node runtime download failed.");
    await pipeline(Readable.fromWeb(response.body), createWriteStream(staged, { flags: "wx" }));
    if (await checksum(staged) !== expected) throw new Error("Bundled Node runtime checksum mismatch.");
    await rename(staged, executable);
  } finally { await rm(staged, { force: true }); }
}
if (!(await stat(license).catch(() => undefined))?.size) {
  const response = await fetch("https://raw.githubusercontent.com/nodejs/node/v" + version + "/LICENSE", { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("Node runtime license download failed.");
  await writeFile(license, await response.text(), { flag: "wx" });
}
console.log("Verified bundled Node.js " + version + " (Windows x64)");
