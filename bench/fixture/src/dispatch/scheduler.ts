import { retryDelay } from "../policy/backoff.ts";

export function scheduleRetry(attempt: number, nowMs: number): number {
  return nowMs + retryDelay(attempt) * 1_000;
}
