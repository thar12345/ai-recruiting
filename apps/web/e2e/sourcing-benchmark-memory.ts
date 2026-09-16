import { appendFileSync, mkdirSync } from "node:fs";
import { getHeapStatistics } from "node:v8";

// Explicitly preloaded only by the disposable synthetic production benchmark.
mkdirSync("test-results/sourcing-evidence", { recursive: true });
const startedAt = performance.now();
setInterval(() => {
  const memory = process.memoryUsage();
  appendFileSync(
    "test-results/sourcing-evidence/memory.ndjson",
    `${JSON.stringify({ at: Date.now(), pid: process.pid, elapsedMs: performance.now() - startedAt, ...memory, maxRssKiB: process.resourceUsage().maxRSS, heapLimitBytes: getHeapStatistics().heap_size_limit })}\n`,
  );
}, 100).unref();
