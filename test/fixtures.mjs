import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const scratch = fileURLToPath(new URL("../.codemind-bench", import.meta.url));
export function writeSource(root, file, text) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
export function fixture(t, files, options = {}) {
  mkdirSync(scratch, { recursive: true });
  const root = realpathSync(mkdtempSync(join(scratch, "phase2-")));
  assert.match(relative(realpathSync(scratch), root), /^phase2-[a-zA-Z0-9]+$/);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries({
    "package.json": '{"type":"module"}',
    "tsconfig.json": JSON.stringify({ compilerOptions: {
      strict: true, noEmit: true, target: "ES2024", module: "NodeNext", types: [],
      allowImportingTsExtensions: true, ...options,
    }, include: ["src/**/*.ts"] }),
    ...files,
  })) writeSource(root, path, text);
  return root;
}

export async function until(read, message, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await delay(55);
  }
  assert.fail(message);
}
