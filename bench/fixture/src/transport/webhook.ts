import { jobStatus } from "../policy/job-status.ts";

export function webhookPayload(jobId: string, code: number) {
  return { jobId, status: jobStatus(code).toLowerCase() };
}
