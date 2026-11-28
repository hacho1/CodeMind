import assert from "node:assert/strict";
import test from "node:test";
import { jobCard } from "../src/console/job-card.ts";
import { importPalletRows } from "../src/http/bulk-import.ts";
import { scheduleRetry } from "../src/dispatch/scheduler.ts";
import { webhookPayload } from "../src/transport/webhook.ts";

test("a queued job shows its display label", () => {
  assert.equal(jobCard(1, 1).badge, "Queued");
});

test("a retry is scheduled in milliseconds", () => {
  assert.equal(scheduleRetry(2, 10_000), 14_000);
});

test("the webhook uses machine-readable statuses", () => {
  assert.equal(webhookPayload("job-1", 3).status, "completed");
});

test("a valid warehouse row keeps its quantity", () => {
  assert.deepEqual(importPalletRows([{ id: "A2", units: "12" }]), [{ id: "A2", units: 12 }]);
});
