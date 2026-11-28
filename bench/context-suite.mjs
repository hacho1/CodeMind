import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cases } from "./cases.mjs";

const routes = [
  ["harbor", 24, "coastal"], ["ridge", 18, "mountain"], ["city", 14, "urban"], ["delta", 21, "coastal"],
  ["valley", 19, "rural"], ["rail", 35, "intermodal"], ["airport", 8, "air"], ["island", 45, "coastal"],
  ["orchard", 26, "rural"], ["border", 32, "intermodal"], ["port", 40, "coastal"], ["plateau", 29, "mountain"],
];
const extra = {
  "src/transport/dispatch-card.ts": 'import { retryOffset as wait } from "../adapters.ts";\nexport function dispatchCard(attempt: number) { return { retryAfterSeconds: wait(attempt), lane: "priority" }; }\n',
  "integrations/partner/backorder.ts": 'import { delayForRetry as delay } from "../../src/policy/index.ts";\nexport function retryWindow(attempt: number) { return "retry in " + delay(attempt) + " seconds"; }\n',
  "integrations/carrier/label.ts": 'import { jobText as describe } from "../../src/adapters.ts";\nexport function carrierLabel(code: number) { return { section: "Dispatch", statusLabel: describe(code) }; }\n',
  "src/console/timeline.ts": 'import { labelForJob as label } from "../policy/index.ts";\nexport function timelineEntry(code: number) { return "State: " + label(code); }\n',
  "integrations/inventory/upload.ts": 'import { unitsInLoad as quantity } from "../../src/adapters.ts";\nexport function uploadInventory(rows: readonly { id: string; units: string }[]) { return rows.map(({ id, units }) => ({ id, units: quantity(units) })); }\n',
  "jobs/manual-receipt.ts": 'import { palletCountFrom as read } from "../src/policy/index.ts";\nexport function manualReceipt(units: string) { return { accepted: true, units: read(units) }; }\n',
};

const extraChecks = {
  "retry-delay": [
    ["priority dispatch uses seconds", "src/transport/dispatch-card.ts", "dispatchCard", (call) =>
      assert.deepEqual(call(3), { retryAfterSeconds: 8, lane: "priority" })],
    ["partner retry message uses seconds", "integrations/partner/backorder.ts", "retryWindow", (call) =>
      assert.equal(call(9), "retry in 60 seconds")],
  ],
  "job-status": [
    ["carrier label preserves display case", "integrations/carrier/label.ts", "carrierLabel", (call) =>
      assert.deepEqual(call(2), { section: "Dispatch", statusLabel: "Running" })],
    ["timeline preserves fallback display case", "src/console/timeline.ts", "timelineEntry", (call) =>
      assert.equal(call(6), "State: Unknown")],
  ],
  "pallet-count": [
    ["inventory upload omits invalid rows", "integrations/inventory/upload.ts", "uploadInventory", (call) =>
      assert.deepEqual(call([{ id: "Z", units: "0" }, { id: "X", units: "0x5" }]), [{ id: "Z", units: 0 }])],
    ["manual receipt rejects malformed data", "jobs/manual-receipt.ts", "manualReceipt", (call) => {
      assert.deepEqual(call("0"), { accepted: true, units: 0 });
      assert.deepEqual(call("1e2"), { accepted: false, units: 0 });
    }],
  ],
};
export const contextCases = cases.map((item) => ({ ...item, dependents: [...item.dependents, ...extraChecks[item.id]] }));
export const protectedPath = (path) => path.startsWith("src/regions/") || path.startsWith("test/") || ["package.json", "tsconfig.json"].includes(path);

export async function expandFixture(root) {
  const files = { ...extra };
  for (const [district, limit, mode] of routes) {
    const prefix = "src/regions/" + district;
    files[prefix + "/rules.ts"] = "export const routePolicy = { district: " + JSON.stringify(district) +
      ", vehicleLimit: " + limit + ", routeMode: " + JSON.stringify(mode) + " } as const;\n";
    files[prefix + "/assign.ts"] = 'import { routePolicy } from "./rules.ts";\nexport function assign(weight: number) { return weight <= routePolicy.vehicleLimit ? routePolicy.routeMode : null; }\n';
    files[prefix + "/report.ts"] = 'import { assign } from "./assign.ts";\nimport { routePolicy } from "./rules.ts";\nexport function dispatchReport(weight: number) { return { district: routePolicy.district, carrier: assign(weight) }; }\n';
    files[prefix + "/index.ts"] = 'export { routePolicy } from "./rules.ts";\nexport { dispatchReport } from "./report.ts";\n';
  }
  files["src/regions/index.ts"] = routes.map(([district]) => "export * as " + district + ' from "./' + district + '/index.ts";').join("\n") + "\n";
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}
