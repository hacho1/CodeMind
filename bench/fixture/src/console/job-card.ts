import { jobText, retryOffset } from "../adapters.ts";

export function jobCard(code: number, attempt: number) {
  return { badge: jobText(code), retryHint: `${retryOffset(attempt)} s` };
}
