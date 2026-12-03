import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const version = "24.23.0";
const folder = fileURLToPath(new URL("../.local/desktop-runtime/", import.meta.url));
const assets = [
  ["node.exe", "https://nodejs.org/dist/v" + version + "/win-x64/node.exe",
    "1a86b01b32f129527aaf4226c334a8f75a0d318fd021c9f05112f3b8bac08c25"],
  ["LICENSE.Node.txt", "https://raw.githubusercontent.com/nodejs/node/v" + version + "/LICENSE",
    "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b"],
];
const checksum = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The desktop build targets a Windows x64 host.");
await mkdir(folder, { recursive: true });
for (const [name, url, expected] of assets) {
  const target = join(folder, name);
  if (await checksum(target).catch(() => "") === expected) continue;
  const staged = target + ".download-" + process.pid;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw new Error("The official Node download failed for " + name + ".");
    await pipeline(Readable.fromWeb(response.body), createWriteStream(staged, { flags: "wx" }));
    if (await checksum(staged) !== expected) throw new Error("Bundled Node checksum mismatch for " + name + ".");
    await rename(staged, target);
  } finally { await rm(staged, { force: true }); }
}
console.log("Verified bundled Node.js " + version + " and its license (Windows x64)");
