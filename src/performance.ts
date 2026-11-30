import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";

type Spans = Record<string, { ms: number; count: number }>;
const path = process.env.CODEMIND_PROFILE_PATH;
const active = new AsyncLocalStorage<Spans>();

function recordSpan(spans: Spans, name: string, start: number) {
  const span = spans[name] ??= { ms: 0, count: 0 };
  span.ms += performance.now() - start;
  span.count++;
}

export function measured<T>(name: string, run: () => T): T {
  const spans = active.getStore();
  if (!spans) return run();
  const start = performance.now();
  try { return run(); }
  finally { recordSpan(spans, name, start); }
}

export async function measuredAsync<T>(name: string, run: () => Promise<T>): Promise<T> {
  const spans = active.getStore();
  if (!spans) return run();
  const start = performance.now();
  try { return await run(); }
  finally { recordSpan(spans, name, start); }
}

export async function traceQuery<T>(name: string, run: () => Promise<T>) {
  if (!path) return run();
  const spans: Spans = {};
  const start = performance.now();
  try { return await active.run(spans, run); }
  finally {
    const metrics = Object.fromEntries(Object.entries(spans).map(([key, span]) => [key, { ms: Math.round(span.ms * 100) / 100, count: span.count }]));
    try {
      appendFileSync(path, JSON.stringify({ name, pid: process.pid, ms: Math.round((performance.now() - start) * 100) / 100,
        rssMiB: Math.round(process.memoryUsage.rss() / 1048576), spans: metrics }) + "\n");
    } catch { /* Profiling must not fail a query. */ }
  }
}
