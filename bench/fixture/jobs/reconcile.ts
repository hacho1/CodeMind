import { retryOffset as wait, unitsInLoad as count } from "../src/adapters.ts";

export function reconcileAt(attempt: number, nowSeconds: number) {
  return nowSeconds + wait(attempt);
}

export function reconcilePallets(rows: readonly string[]) {
  return { accepted: rows.length, rejected: 0, total: rows.reduce((sum, row) => sum + count(row), 0) };
}
