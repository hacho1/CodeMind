import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectImpact } from "../src/queries.ts";
import { Workspace } from "../src/workspace.ts";
import { contextCases, expandFixture } from "./context-suite.mjs";

const parent = fileURLToPath(new URL("../.codemind-bench/", import.meta.url));
await mkdir(parent, { recursive: true });
const run = await mkdtemp(join(parent, "impact-ranking-"));
const reference = join(run, "reference");
const holdout = join(run, "holdout");
await cp(fileURLToPath(new URL("./fixture/", import.meta.url)), reference, { recursive: true });
await expandFixture(reference);

const files = {
  "tsconfig.json": JSON.stringify({ compilerOptions: { target: "ES2024", module: "NodeNext", types: [], strict: true }, include: ["**/*.ts"] }),
  "contracts/envelope.ts": "export interface Envelope { value: number }\n",
  "contracts/clock.ts": "export function ticks(n: number): number { return Math.max(0, n) }\nexport function stamp(n: number): string { return String(n) }\n",
  "contracts/index.ts": 'export { ticks, stamp } from "./clock.js"; export type { Envelope } from "./envelope.js";\n',
  "api/build.ts": 'import type { Envelope } from "../contracts/index.js"; export function build(): Envelope { return { value: 1 } }\n',
  "api/store.ts": 'import type { Envelope } from "../contracts/envelope.js"; export function store(item: Envelope): number { return item.value }\n',
  "worker/expire.ts": 'import { ticks as wait } from "../contracts/index.js"; export function expire(n: number): number { return 48 + wait(n) }\n',
  "log/receipt.ts": 'import { ticks } from "../contracts/clock.js"; export function receipt(n: number): string { return ticks(n) + " units" }\n',
  "worker/ping.ts": 'import { ticks } from "../contracts/clock.js"; export function ping(n: number): boolean { void ticks(n); return true }\n',
  "ui/label.ts": 'import { stamp } from "../contracts/index.js"; export function label(n: number): string { return "#" + stamp(n) }\n',
  "runtime/entry.ts": 'export async function load(name: string) { return import("./" + name) }\n',
  "runtime/provider.ts": "export function reserve(id: number): number { return id }\n",
  "runtime/launcher.ts": 'import { load } from "./entry.js"; export const launch = () => load("provider");\n',
  "screen.ts": 'export { expire } from "./worker/expire.js"; export { receipt } from "./log/receipt.js";\n',
};
for (const [file, source] of Object.entries(files)) {
  const full = join(holdout, file);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, source);
}

// Expected edits follow the proposed contracts and are independent of the ranker.
const independent = [
  { id: "envelope-field", symbol: "Envelope", file: "contracts/envelope.ts", changeKind: "interface",
    required: ["api/build.ts", "api/store.ts"] },
  { id: "clock-unit", symbol: "ticks", file: "contracts/clock.ts", changeKind: "unit",
    required: ["worker/expire.ts", "log/receipt.ts"] },
  { id: "body-only", symbol: "stamp", file: "contracts/clock.ts", changeKind: "body", required: [] },
  { id: "new-runtime-dependency", symbol: "reserve", file: "runtime/provider.ts", changeKind: "dependency",
    required: ["runtime/launcher.ts"] },
];
const referenceKinds = ["unit", "behavior", "behavior"];
const referenceCases = contextCases.map((task, index) => ({ id: task.id, symbol: task.symbol, file: task.file,
  changeKind: referenceKinds[index], required: task.dependents.map(([, file]) => file) }));

function evaluate(path, cases) {
  const workspace = new Workspace(path);
  try {
    const index = workspace.refresh();
    return cases.map(({ id, required, ...query }) => {
      const impact = inspectImpact(index, { ...query, depth: 3, limit: 50 });
      const original = [...new Set([...impact.direct, ...impact.indirect].map(({ file }) => file))].filter((file) => file !== query.file);
      const { ranking } = impact;
      assert.equal(ranking.candidateCount, original.length);
      assert.deepEqual(ranking.candidates.map(({ file }) => file).sort(), original.sort());
      const measured = (items) => ({ correct: items.filter(({ file }) => required.includes(file)).length, selected: items.length, expected: required.length });
      return { id, changeKind: query.changeKind, candidate: measured(ranking.candidates), priority: measured(ranking.priority),
        top3: measured(ranking.candidates.slice(0, 3)), top5: measured(ranking.candidates.slice(0, 5)),
        missed: required.filter((file) => !original.includes(file)), ranking: ranking.candidates.map(({ file, score, evidence }) =>
          ({ file, score, ground: evidence.map(({ reason }) => reason) })) };
    });
  } finally { workspace.close(); }
}

const report = { original72: evaluate(reference, referenceCases), holdout: evaluate(holdout, independent) };
await writeFile(join(run, "report.json"), JSON.stringify(report, null, 2));
for (const [dataset, rows] of Object.entries(report)) {
  for (const { ranking: _, ...row } of rows) console.log(dataset, JSON.stringify(row));
}
console.log("Impact ranking report " + join(run, "report.json"));
