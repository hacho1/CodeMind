import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Collaboration } from "../src/collaboration.ts";
import { relevantContext } from "../src/context.ts";
import { checkProject } from "../src/project.ts";
import { Workspace } from "../src/workspace.ts";

const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "codemind-041-"));
  await mkdir(join(root, "src"));
  await mkdir(join(root, "node_modules/@types/signal"), { recursive: true });
  await writeFile(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: {
    target: "ES2024", module: "NodeNext", types: ["signal"], strict: true, lib: ["ES5"],
  }, include: ["src/**/*.ts"] }));
  await writeFile(join(root, "node_modules/@types/signal/index.d.ts"), "declare const externalSignal: string;\n");
  await writeFile(join(root, "src/core.ts"), "\uFEFFexport function ticks(): number { return 1 }\nexport const label: string = externalSignal;\n");
  await writeFile(join(root, "src/use.ts"), 'import {ticks} from "./core.js";\nexport const wait = ticks();\n');
  return root;
}

test("input audit proves unchanged contents and catches same-mtime source and external declaration edits without watchers", async () => {
  const root = await fixture();
  const workspace = new Workspace(root);
  try {
    const initial = await workspace.query();
    assert.equal(workspace.status.freshness.state, "Fresh");
    const first = workspace.query();
    assert.strictEqual(workspace.query(), first);
    assert.strictEqual(await first, initial);
    assert.equal(workspace.status.freshness.method, "inputs");

    const file = join(root, "src/core.ts");
    const before = await stat(file);
    await writeFile(file, (await readFile(file, "utf8")).replace("return 1", "return 2"));
    await utimes(file, before.atime, before.mtime);
    const edited = await workspace.query();
    assert.notEqual(edited.snapshot.fingerprint, initial.snapshot.fingerprint);
    assert.equal(workspace.status.freshness.method, "full");

    const external = join(root, "node_modules/@types/signal/index.d.ts");
    const externalMetadata = await stat(external);
    await writeFile(external, "declare const externalSignal: number;\n");
    await utimes(external, externalMetadata.atime, externalMetadata.mtime);
    const typesChanged = await workspace.query();
    assert.notEqual(typesChanged.snapshot.fingerprint, edited.snapshot.fingerprint);
    assert.equal(checkProject(typesChanged.project).errorCount, 1);

    await rename(join(root, "src/use.ts"), join(root, "src/new.ts"));
    const renamed = await workspace.query();
    assert(renamed.project.sourceNames.includes("src/new.ts"));
    assert(!renamed.project.sourceNames.includes("src/use.ts"));
    const config = join(root, "tsconfig.json");
    const original = await readFile(config);
    await writeFile(config, "{");
    await assert.rejects(workspace.query());
    assert.equal(workspace.status.freshness.state, "Stale");
    await writeFile(config, original);
    assert.equal((await workspace.query()).snapshot.fingerprint, renamed.snapshot.fingerprint);
    assert.equal(workspace.status.freshness.state, "Fresh");

    const fresh = new Workspace(root, undefined, { cache: false });
    try { assert.deepEqual(fresh.refresh().graph.relations, (await workspace.query()).graph.relations); }
    finally { fresh.close(); }
    const restored = new Workspace(root);
    try {
      assert.equal((await restored.query()).snapshot.fingerprint, renamed.snapshot.fingerprint);
      assert.equal(restored.status.metrics.mode, "cache");
    } finally { restored.close(); }
  } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
});

test("startup with no valid compiler configuration reports unavailable", async () => {
  const root = await mkdtemp(join(tmpdir(), "codemind-unavailable-"));
  const workspace = new Workspace(root);
  try {
    await assert.rejects(workspace.query());
    assert.equal(workspace.status.freshness.state, "Unavailable");
  } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
});

test("an optional package awaiting generated configuration keeps an explicit coverage note and is retried", async () => {
  const root = await fixture();
  const workspace = new Workspace(root);
  try {
    const pkg = join(root, "demo");
    await mkdir(pkg);
    await writeFile(join(root, "package.json"), JSON.stringify({ workspaces: ["demo"] }));
    await writeFile(join(pkg, "package.json"), JSON.stringify({ name: "demo" }));
    await writeFile(join(pkg, "tsconfig.json"), JSON.stringify({ extends: "./generated.json", include: ["demo.ts"] }));
    await writeFile(join(pkg, "demo.ts"), 'export const value = "demo";\n');
    const partial = await workspace.query();
    assert.equal(partial.project.layout.configs.length, 1);
    assert(partial.project.layout.notes.some((note) => note.includes("demo/tsconfig.json")));
    assert(!partial.project.sourceNames.includes("demo/demo.ts"));
    await writeFile(join(pkg, "generated.json"), JSON.stringify({ compilerOptions: { types: [], lib: ["ES5"] } }));
    const recovered = await workspace.query();
    assert.equal(recovered.project.layout.configs.length, 2);
    assert(recovered.project.sourceNames.includes("demo/demo.ts"));
    assert.equal(recovered.project.layout.notes.length, 0);
  } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
});

test("context levels preserve the source budget and only omit explicitly acknowledged identical packets", async () => {
  const root = await fixture();
  const workspace = new Workspace(root);
  const local = new Collaboration(workspace);
  try {
    const query = { symbol: "ticks", file: "src/core.ts", maxBytes: 2200 };
    const packet = (level, opts = {}) => relevantContext(local, { ...query, ...opts, level });
    const summary = packet("summary");
    assert.equal(summary.index.freshness, "Fresh");
    assert(summary.items.every(({ location, snippet }) => !location && !snippet));
    const evidence = packet("evidence");
    assert(evidence.items.some(({ signature, location }) => signature?.includes("ticks") && location?.file === "src/core.ts"));
    assert(evidence.items.every(({ snippet }) => !snippet));
    const source = packet("source");
    assert(source.items.some(({ snippet }) => snippet?.includes("return 1")));
    for (const result of [summary, evidence, source]) {
      assert.equal(result.bytes, Buffer.byteLength(JSON.stringify(result)));
      assert(result.bytes <= result.maxBytes);
    }
    const repeated = packet("source", { knownPacket: source.packet.fingerprint });
    assert(repeated.packet.duplicate && repeated.packet.omitted);
    assert.deepEqual(repeated.items, []);
    await writeFile(join(root, "src/core.ts"), "export function ticks(): number { return 3 }\n");
    const changed = packet("source", { knownPacket: source.packet.fingerprint });
    assert.equal(changed.packet.omitted, false);
    assert(changed.items.some(({ snippet }) => snippet?.includes("return 3")));
  } finally { local.close(); workspace.close(); await rm(root, { force: true, recursive: true }); }
});

async function connect(root, ...flags) {
  const client = new Client({ name: "codex-test", version: "0.4.1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server, root, ...flags] }));
  return client;
}

test("MCP profiles expose independent write permissions and separate same-provider sessions can transfer", async () => {
  const root = await fixture();
  const call = (client, name, args) => client.callTool({ name, arguments: args });
  const clients = [];
  const open = async (...flags) => {
    const client = await connect(root, ...flags);
    clients.push(client);
    return client;
  };
  try {
    const full = await open();
    const essential = await open("--profile=essential", "--allow-writes");
    const reader = await open("--profile=collaboration");
    const donor = await open("--profile=collaboration", "--allow-writes");
    const receive = await open("--profile=collaboration", "--allow-writes");
    const names = async (client) => (await client.listTools()).tools.map(({ name }) => name);
    const [fullNames, essentialNames, readerNames, writerNames] = await Promise.all([full, essential, reader, donor].map(names));
    assert.deepEqual([fullNames.length, essentialNames.length, readerNames.length, writerNames.length], [32, 15, 15, 22]);
    assert(essentialNames.includes("analyze_change_impact") && essentialNames.includes("get_active_contract") && !essentialNames.includes("start_task"));
    assert(readerNames.includes("get_handoff_context") && readerNames.includes("check_contract_scope") && !readerNames.includes("start_task"));
    assert(writerNames.includes("start_task") && writerNames.includes("record_contract_statement"));
    const start = await call(donor, "start_task", { title: "Migrate ticks", request: "Update callers", goal: "Preserve behavior", owner: "codex" });
    const update = await call(donor, "record_task_progress", { id: start.structuredContent.id,
      revision: start.structuredContent.revision, status: "in_progress" });
    const task = update.structuredContent;
    const ready = await call(donor, "create_handoff", { taskId: task.id, revision: task.revision, to: "codex", sameAgent: true });
    const packet = ready.structuredContent;
    assert(packet.author.session);
    const rejected = await call(donor, "accept_handoff", { id: packet.id, revision: packet.revision });
    assert.equal(rejected.isError, true);
    const accepted = await call(receive, "accept_handoff", { id: packet.id, revision: packet.revision });
    assert.equal(accepted.structuredContent.handoff.status, "accepted");
    assert.notEqual(accepted.structuredContent.handoff.acceptedBy.session, packet.author.session);
  } finally {
    for (const client of clients) await client.close();
    await rm(root, { force: true, recursive: true });
  }
});
