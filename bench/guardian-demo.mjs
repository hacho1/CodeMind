import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { captureBaseline, verify } from "../src/guardian.ts";
import { Workspace } from "../src/workspace.ts";

const output = fileURLToPath(new URL("../.codemind-bench/", import.meta.url));
const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, "guardian-demo-"));
const write = async (file, contents) => {
  const location = join(root, file);
  await mkdir(dirname(location), { recursive: true });
  await writeFile(location, contents);
};
const compliant = 'import { loadInventory } from "../service/inventory.ts";\nexport const items = () => loadInventory();\n';
const violation = 'import { table } from "../data/table.ts";\nexport const items = () => table;\n';
await write("tsconfig.json", JSON.stringify({ compilerOptions: {
  module: "NodeNext", target: "ES2024", noEmit: true, allowImportingTsExtensions: true, types: [], lib: ["ES5", "ES2015.Promise"],
}, include: ["src/**/*.ts"] }));
await write("codemind.rules.json", JSON.stringify({
  version: 1, rules: [{ id: "ui-through-service", name: "UI accesses inventory through the service", kind: "dependency",
    from: ["src/ui/**"], deny: ["src/data/**"], severity: "error",
    except: [{ from: "src/ui/exempt.ts", to: "src/data/table.ts", reason: "Approved temporary adapter" }],
  }],
}));
await write("src/data/table.ts", "export const table = ['potion'];\n");
await write("src/service/inventory.ts", 'import { table } from "../data/table.ts";\nexport const loadInventory = () => table;\n');
await write("src/ui/inventory.ts", compliant);
await write("src/ui/exempt.ts", violation);
await write("src/ui/older.ts", violation);
await write("src/ui/runtime.ts", 'export const load = (name: string) => import("../" + name);\n');
await write("test/inventory.test.mjs", 'import assert from "node:assert/strict";\nimport { items } from "../src/ui/inventory.ts";\nassert.deepEqual(items(), ["potion"]);');

const workspace = new Workspace(root);
const client = new Client({ name: "codemind-guardian-demo", version: "0.4.1" });
try {
  captureBaseline(workspace);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, root, "--profile=essential"] }));
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert(!result.isError, result.content?.[0]?.text);
    return result.structuredContent;
  };
  const before = await call("get_architecture_rules", { files: ["src/ui/inventory.ts"] });
  assert.equal(before.rules.items[0].id, "ui-through-service");
  await write("src/ui/inventory.ts", violation);
  const broken = await call("check_architecture_violations", {});
  assert.equal(broken.added.total, 1);
  assert.equal(broken.existing.total, 1);
  assert.equal(broken.exemptionCount, 1);
  assert.equal(broken.unresolvedCount, 1);
  assert.equal(broken.added.items[0].location.line, 1);
  assert.equal(broken.added.items[0].path[0].to, "src/data/table.ts");
  const brokenVerification = await verify(workspace, ["test/inventory.test.mjs"], true);
  assert.equal(brokenVerification.tests.exitCode, 0);
  assert.equal(brokenVerification.architecture.added.total, 1);
  captureBaseline(workspace);
  await write("src/ui/inventory.ts", compliant);
  const fixed = await call("check_architecture_violations", {});
  const fixedVerification = await verify(workspace, ["test/inventory.test.mjs"], true);
  assert.equal(fixed.added.total, 0);
  assert.equal(fixed.resolved.total, 1);
  assert.equal(fixedVerification.architecture.resolved.total, 1);
  assert.equal(fixedVerification.tests.exitCode, 0);
  const report = { changeAuthor: "deliberate synthetic fixture", before, broken, fixed,
    tests: { broken: brokenVerification.tests.exitCode, fixed: fixedVerification.tests.exitCode } };
  await write("report.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ newViolation: broken.added.total, existing: broken.existing.total, resolved: fixed.resolved.total,
    exemptions: broken.exemptionCount, unresolved: broken.unresolvedCount, tests: report.tests }));
  console.log("Guardian demo report " + join(root, "report.json"));
} finally { await client.close(); workspace.close(); }
