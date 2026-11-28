import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkProject } from "../src/project.ts";
import { dependencies, inspectImpact } from "../src/queries.ts";
import { compareSnapshots, Workspace } from "../src/workspace.ts";

const check = (source) => 'import assert from "node:assert/strict";\n' + source + "\n";
const quote = { file: "src/core.ts", symbol: "quoteCost" };
const pricing = {
  "src/core.ts": "export function quoteCost(units: number) { return units * 4; }",
  "src/barrel.ts": 'export { quoteCost as serviceQuote } from "./core.ts";',
  "src/direct.ts": 'import { quoteCost } from "./core.ts"; export const invoice = () => quoteCost(3) + 2;',
  "src/receipt.ts": 'import { serviceQuote as price } from "./barrel.ts"; export const receipt = () => price(5);',
  "test/scenario.test.mjs": check('import { invoice } from "../src/direct.ts"; import { receipt } from "../src/receipt.ts"; assert.equal(invoice(), 14); assert.equal(receipt(), 20);'),
};
const changeConsumers = (left, right) => ({
  "src/direct.ts": 'import { quoteCost } from "./core.ts"; export const invoice = () => ' + left + ' + 2;',
  "src/receipt.ts": 'import { serviceQuote as price } from "./barrel.ts"; export const receipt = () => ' + right + ';',
});
const cases = [
  {
    name: "rename-function", before: pricing, subject: quote,
    expected: ["src/barrel.ts", "src/direct.ts"],
    after: {
      "src/core.ts": "export function summarizeCost(units: number) { return units * 4; }",
      "src/barrel.ts": 'export { summarizeCost as serviceQuote } from "./core.ts";',
      "src/direct.ts": 'import { summarizeCost } from "./core.ts"; export const invoice = () => summarizeCost(3) + 2;',
    },
  },
  {
    name: "change-parameter", before: pricing, subject: quote,
    expected: ["src/direct.ts", "src/receipt.ts"],
    after: {
      "src/core.ts": "export function quoteCost(input: { units: number }) { return input.units * 4; }",
      ...changeConsumers("quoteCost({ units: 3 })", "price({ units: 5 })"),
    },
  },
  {
    name: "change-return-type", before: pricing, subject: quote,
    expected: ["src/direct.ts", "src/receipt.ts"],
    after: {
      "src/core.ts": "export function quoteCost(units: number) { return { amount: units * 4 }; }",
      ...changeConsumers("quoteCost(3).amount", "price(5).amount"),
    },
  },
  {
    name: "change-class-interface", subject: { symbol: "Formatter", file: "src/contract.ts" },
    expected: ["src/formatter.ts", "src/render.ts"],
    before: {
      "src/contract.ts": "export interface Formatter { format(text: string): string }",
      "src/formatter.ts": 'import type { Formatter } from "./contract.ts"; export class Plain implements Formatter { format(text: string) { return text.trim(); } }',
      "src/render.ts": 'import type { Formatter } from "./contract.ts"; export function render(formatter: Formatter) { return formatter.format(" cargo "); }',
      "test/scenario.test.mjs": check('import { Plain } from "../src/formatter.ts"; import { render } from "../src/render.ts"; assert.equal(render(new Plain()), "cargo");'),
    },
    after: {
      "src/contract.ts": "export interface Formatter { label(text: string): string }",
      "src/formatter.ts": 'import type { Formatter } from "./contract.ts"; export class Plain implements Formatter { label(text: string) { return text.trim(); } }',
      "src/render.ts": 'import type { Formatter } from "./contract.ts"; export function render(formatter: Formatter) { return formatter.label(" cargo "); }',
    },
  },
  {
    name: "change-shared-structure", subject: { symbol: "Order", file: "src/types.ts" },
    expected: ["src/source.ts", "src/label.ts"],
    before: {
      "src/types.ts": "export interface Order { name: string }",
      "src/source.ts": 'import type { Order } from "./types.ts"; export const order: Order = { name: "cargo" };',
      "src/label.ts": 'import type { Order } from "./types.ts"; export const label = (order: Order) => order.name;',
      "test/scenario.test.mjs": check('import { order } from "../src/source.ts"; import { label } from "../src/label.ts"; assert.equal(label(order), "cargo");'),
    },
    after: {
      "src/types.ts": "export interface Order { title: string }",
      "src/source.ts": 'import type { Order } from "./types.ts"; export const order: Order = { title: "cargo" };',
      "src/label.ts": 'import type { Order } from "./types.ts"; export const label = (order: Order) => order.title;',
    },
  },
  {
    name: "move-module", before: pricing, subject: { file: "src/core.ts" },
    expected: ["src/barrel.ts", "src/direct.ts"], move: ["src/core.ts", "src/pricing.ts"],
    after: {
      "src/barrel.ts": 'export { quoteCost as serviceQuote } from "./pricing.ts";',
      "src/direct.ts": 'import { quoteCost } from "./pricing.ts"; export const invoice = () => quoteCost(3) + 2;',
    },
  },
  {
    name: "add-dependency", subject: { symbol: "rateFor", file: "src/rates.ts" },
    before: { ...pricing, "src/rates.ts": "export function rateFor(_units: number) { return 4; }" },
    expected: ["src/core.ts"],
    after: { "src/core.ts": 'import { rateFor } from "./rates.ts"; export function quoteCost(units: number) { return units * rateFor(units); }' },
  },
  {
    name: "intentional-omission", before: pricing, subject: quote,
    expected: ["src/direct.ts", "src/receipt.ts"], testExit: 1,
    after: {
      "src/core.ts": "export function quoteCost(units: number) { return units * 400; }",
      "src/direct.ts": 'import { quoteCost } from "./core.ts"; export const invoice = () => quoteCost(3) / 100 + 2;',
    },
  },
];

function write(root, file, text) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function testProject(root) {
  const result = spawnSync(process.execPath, ["--test", "test/scenario.test.mjs"], { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  return { exitCode: result.status, output: result.stdout + result.stderr };
}

const work = fileURLToPath(new URL("../.codemind-bench", import.meta.url));
mkdirSync(work, { recursive: true });
const run = mkdtempSync(join(work, "analysis-"));
const rows = [];
for (const task of cases) {
  const root = join(run, task.name);
  write(root, "package.json", '{"type":"module"}');
  write(root, "tsconfig.json", '{"compilerOptions":{"target":"ES2024","module":"NodeNext","strict":true,"noEmit":true,"types":[],"allowImportingTsExtensions":true},"include":["src"]}');
  for (const [path, source] of Object.entries(task.before)) write(root, path, source);
  const workspace = new Workspace(root);
  try {
    const started = performance.now();
    const before = workspace.refresh();
    const impact = task.subject.symbol ? inspectImpact(before, { ...task.subject, depth: 3 }) : null;
    const trails = impact ? [...impact.direct, ...impact.indirect].map(({ file }) => file) :
      dependencies(before, { id: task.subject.file, depth: 3, limit: 50 }, "in").items
        .filter(({ id }) => id.startsWith("file:")).map(({ id }) => id.slice(5));
    const elapsedMs = Math.round(performance.now() - started);
    const found = [...new Set(trails.filter((file) => file !== task.subject.file))].sort();
    assert.equal(checkProject(before.project).errorCount, 0, task.name + " starting compiler errors");
    assert.equal(testProject(root).exitCode, 0, task.name + " starter tests");
    if (task.move) renameSync(join(root, task.move[0]), join(root, task.move[1]));
    for (const [path, source] of Object.entries(task.after)) write(root, path, source);
    const after = workspace.refresh();
    const compiler = checkProject(after.project);
    const actualTest = testProject(root);
    const delta = compareSnapshots(before.snapshot, after.snapshot);
    const row = {
      scenario: task.name,
      expected: task.expected, found,
      correct: found.filter((file) => task.expected.includes(file)),
      missed: task.expected.filter((file) => !found.includes(file)),
      extra: found.filter((file) => !task.expected.includes(file)),
      elapsedMs, typeErrors: compiler.errorCount, testExit: actualTest.exitCode,
      edits: delta.files, symbolsAdded: delta.symbols.added.map(({ name }) => name),
      symbolsRemoved: delta.symbols.removed.map(({ name }) => name),
      edgesAdded: delta.relations.added.filter(({ kind }) => kind !== "reference"),
      edgesRemoved: delta.relations.removed.filter(({ kind }) => kind !== "reference"),
    };
    rows.push(row);
    write(root, "test-after.log", actualTest.output);
    assert.equal(compiler.errorCount, 0, JSON.stringify(compiler.diagnostics));
    assert.equal(actualTest.exitCode, task.testExit ?? 0, actualTest.output);
    if (task.move) assert.ok(delta.files.some(({ kind }) => kind === "renamed"));
    if (task.name === "rename-function") assert.ok(row.symbolsRemoved.includes("quoteCost") && row.symbolsAdded.includes("summarizeCost"));
    if (task.name === "add-dependency") assert.ok(row.edgesAdded.some(({ to, kind }) => to === "file:src/rates.ts" && kind === "import"));
  } finally { workspace.close(); }
}
writeFileSync(join(run, "analysis.json"), JSON.stringify(rows, null, 2) + "\n");
console.table(rows.map((row) => ({
  scenario: row.scenario, expected: row.expected.length, found: row.found.length, correct: row.correct.length,
  missed: row.missed.length, extra: row.extra.length, ms: row.elapsedMs, errors: row.typeErrors, test: row.testExit,
})));
console.log("Analysis report " + join(run, "analysis.json"));
