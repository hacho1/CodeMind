import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const packageVersion = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;
const folder = join(fileURLToPath(new URL("../release/", import.meta.url)), packageVersion);
const expected = ["CodeMind-" + packageVersion + "-Setup-x64.exe", "CodeMind-" + packageVersion + "-Portable-x64.zip"];
const present = await readdir(folder);
const artifacts = [];
for (const file of expected) {
  if (!present.includes(file)) throw new Error("Missing distribution artifact " + file);
  const full = join(folder, file);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(full)) hash.update(chunk);
  artifacts.push({ file, bytes: (await stat(full)).size, sha256: hash.digest("hex") });
}
await writeFile(join(folder, "SHA256SUMS.txt"), artifacts.map(({ file, sha256 }) => sha256 + "  " + file).join("\n") + "\n");
await writeFile(join(folder, "artifacts.json"), JSON.stringify({ version: packageVersion, platform: "win32-x64", signed: false, artifacts }, null, 2) + "\n");
console.log(JSON.stringify(artifacts, null, 2));
