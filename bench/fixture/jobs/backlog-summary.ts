import * as policy from "../src/policy/index.ts";

export function backlogSummary(code: number, attempt: number, nowSeconds: number) {
  return { name: policy.labelForJob(code), pausedUntil: nowSeconds + policy.delayForRetry(attempt) };
}
