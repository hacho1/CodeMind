import { writeSync } from "node:fs";
import type { TestEvent } from "node:test/reporters";

// Read the runner's structured events separately from output from test files.
export default async function* captureSummaries(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  for await (const event of events) {
    if (event.type !== "test:summary") continue;
    const { file, counts, success } = event.data;
    writeSync(3, JSON.stringify({ file, counts, success }) + "\n");
  }
}
