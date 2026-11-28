import { scheduleRetry } from "../src/dispatch/scheduler.ts";

export function nextReplay(attempt: number, receivedAtMs: number) {
  return { runAtMs: scheduleRetry(attempt, receivedAtMs) };
}
