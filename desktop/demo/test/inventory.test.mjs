import assert from "node:assert/strict";
import test from "node:test";
import { inventoryReport } from "../src/api.ts";
import { summary } from "../src/ui/summary.ts";
import { totalInventoryValue } from "../src/service/value.ts";

test("the API and UI present the same inventory value", () => {
  assert.deepEqual(inventoryReport(), { total: 165, currency: "USD" });
  assert.equal(summary(), "Inventory value: $165");
});

test("an empty inventory has zero value", () => {
  assert.equal(totalInventoryValue([]), 0);
});
