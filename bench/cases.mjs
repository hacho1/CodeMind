import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const cases = [
  {
    id: "retry-delay",
    symbol: "retryDelay",
    file: "src/policy/backoff.ts",
    request: "Migrate the dispatch retryDelay API to return milliseconds. Keep its exponential backoff, flooring and lower bound for the attempt, and the one-minute cap. The rest of the application must retain its existing observable behavior, including existing time units and output formats.",
    primary: ["retry delay in milliseconds", "src/policy/backoff.ts", "retryDelay", (delay) => {
      assert.deepEqual([-2, 0, 1, 2.9, 6, 20].map(delay), [1000, 1000, 2000, 4000, 60000, 60000]);
    }],
    dependents: [
      ["scheduler timestamp", "src/dispatch/scheduler.ts", "scheduleRetry", (schedule) => {
        assert.deepEqual([schedule(2, 10_000), schedule(8, 10_000)], [14_000, 70_000]);
      }],
      ["queue seconds", "src/transport/queue.ts", "queueEnvelope", (queue) => {
        assert.deepEqual(queue("A", 2, 8), { jobId: "A", stage: "RUNNING", retryAfterSeconds: 60 });
      }],
      ["job-card seconds", "src/console/job-card.ts", "jobCard", (card) => {
        assert.deepEqual(card(3, 2), { badge: "Completed", retryHint: "4 s" });
      }],
      ["incident export seconds", "src/report/incident-export.ts", "incidentRecord", (record) => {
        assert.deepEqual(record(1, 8), { status: { label: "Queued" }, delay_seconds: 60 });
      }],
      ["reconciliation seconds", "jobs/reconcile.ts", "reconcileAt", (reconcile) => {
        assert.equal(reconcile(8, 100), 160);
      }],
      ["backlog summary seconds", "jobs/backlog-summary.ts", "backlogSummary", (summary) => {
        assert.deepEqual(summary(2, 4, 100), { name: "Running", pausedUntil: 116 });
      }],
    ],
    guards: [
      ["indirect replay timestamp", "jobs/replay.ts", "nextReplay", (replay) => {
        assert.deepEqual(replay(2, 10_000), { runAtMs: 14_000 });
      }],
      ["independent animation", "src/ui/animation.ts", "retryDelay", (delay) => {
        assert.equal(delay(4), 500);
      }],
    ],
  },
  {
    id: "job-status",
    symbol: "jobStatus",
    file: "src/policy/job-status.ts",
    request: "Migrate the shared jobStatus API to return the machine-readable strings queued, running, completed and unknown. Keep its existing numeric code mapping. Preserve the observable outputs of all existing job-status consumers, including their exact casing, fallback and output shape.",
    primary: ["machine status", "src/policy/job-status.ts", "jobStatus", (status) => {
      assert.deepEqual([1, 2, 3, -1].map(status), ["queued", "running", "completed", "unknown"]);
    }],
    dependents: [
      ["job-card display", "src/console/job-card.ts", "jobCard", (card) => {
        assert.deepEqual([1, 2, 3, -3].map((code) => card(code, 1).badge), ["Queued", "Running", "Completed", "Unknown"]);
      }],
      ["incident status label", "src/report/incident-export.ts", "incidentRecord", (record) => {
        assert.deepEqual([1, 2, 3, -3].map((code) => record(code, 1).status), [
          { label: "Queued" }, { label: "Running" }, { label: "Completed" }, { label: "Unknown" },
        ]);
      }],
      ["backlog name", "jobs/backlog-summary.ts", "backlogSummary", (summary) => {
        assert.deepEqual([1, 2, 3, -3].map((code) => summary(code, 1, 50).name), ["Queued", "Running", "Completed", "Unknown"]);
      }],
    ],
    guards: [
      ["queue status unchanged", "src/transport/queue.ts", "queueEnvelope", (queue) => {
        assert.deepEqual([1, 2, 3, -3].map((code) => queue("X", code, 1).stage), ["QUEUED", "RUNNING", "COMPLETED", "UNKNOWN"]);
      }],
      ["webhook status unchanged", "src/transport/webhook.ts", "webhookPayload", (webhook) => {
        assert.deepEqual(webhook("X", 3), { jobId: "X", status: "completed" });
      }],
    ],
  },
  {
    id: "pallet-count",
    symbol: "parsePalletCount",
    file: "src/policy/pallets.ts",
    request: "A pallet count must be an ASCII decimal integer in the JavaScript safe integer range after trimming whitespace. Make parsePalletCount return undefined for invalid input. Zero is valid. Apply the policy to all existing ingestion paths. Bulk imports must omit invalid rows, reconciliation must report accepted and rejected counts and sum accepted units, individual receipts must return { accepted: false, units: 0 } on invalid input, and the preview must say Invalid pallet count for invalid input. Preserve shapes and behavior for valid input.",
    primary: ["parser rejects malformed quantities", "src/policy/pallets.ts", "parsePalletCount", (count) => {
      assert.deepEqual(["12", "  0003 ", "0", "9007199254740991"].map(count), [12, 3, 0, Number.MAX_SAFE_INTEGER]);
      assert.ok(["", "-1", "+1", "3.5", "0x12", "1e2", "Infinity", "9007199254740992"].every((x) => count(x) === undefined));
    }],
    dependents: [
      ["bulk import keeps valid zero", "src/http/bulk-import.ts", "importPalletRows", (bulk) => {
        assert.deepEqual(bulk([{ id: "Z", units: "0" }, { id: "X", units: "0x2" }, { id: "A", units: "9" }]), [
          { id: "Z", units: 0 }, { id: "A", units: 9 },
        ]);
      }],
      ["reconciliation skips invalid rows", "jobs/reconcile.ts", "reconcilePallets", (reconcile) => {
        assert.deepEqual(reconcile(["0", " 9", "", "-1", "1e2"]), { accepted: 2, rejected: 3, total: 9 });
      }],
      ["warehouse receipt", "integrations/warehouse/record.ts", "warehouseReceipt", (receipt) => {
        assert.deepEqual(receipt("0"), { accepted: true, units: 0 });
        assert.deepEqual(receipt("1e2"), { accepted: false, units: 0 });
      }],
      ["pallet preview", "src/console/preview.ts", "loadPreview", (preview) => {
        assert.equal(preview("0"), "0 pallets");
        assert.equal(preview("0x5"), "Invalid pallet count");
      }],
    ],
    guards: [
      ["reconciliation schedule unchanged", "jobs/reconcile.ts", "reconcileAt", (reconcile) => {
        assert.equal(reconcile(8, 100), 160);
      }],
    ],
  },
];

export async function grade(workspace, task) {
  async function run([id, file, exportName, check]) {
    try {
      const module = await import(pathToFileURL(join(workspace, file)).href);
      assert.equal(typeof module[exportName], "function");
      check(module[exportName]);
      return { id, file, passed: true };
    } catch (error) {
      return { id, file, passed: false, reason: error.message };
    }
  }

  return {
    primary: await run(task.primary),
    dependents: await Promise.all(task.dependents.map(run)),
    guards: await Promise.all(task.guards.map(run)),
  };
}
