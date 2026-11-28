import { delayForRetry, labelForJob } from "../policy/index.ts";

export function incidentRecord(code: number, attempt: number) {
  return { status: { label: labelForJob(code) }, delay_seconds: delayForRetry(attempt) };
}
