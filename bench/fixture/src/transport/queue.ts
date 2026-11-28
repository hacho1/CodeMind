import { jobText, retryOffset as offset } from "../adapters.ts";

export function queueEnvelope(jobId: string, code: number, attempt: number) {
  return { jobId, stage: jobText(code).toUpperCase(), retryAfterSeconds: offset(attempt) };
}
