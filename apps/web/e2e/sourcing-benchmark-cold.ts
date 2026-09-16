import { sourcingBenchmarkTelemetry } from "../../../scripts/performance/sourcing-benchmark-environment.js";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { openSync, closeSync } from "node:fs";
import type { BrowserContext } from "@playwright/test";
import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";

/** Three fresh Node processes, already-warm Postgres. No claim of cold p95. */
export async function benchmarkCold(
  context: BrowserContext,
  fixture: { roleId: string; runId: string },
  ready: (page: import("@playwright/test").Page) => Promise<void>,
) {
  const samples = [];
  for (let ordinal = 0; ordinal < 3; ordinal += 1) {
    const reserved = createServer();
    await new Promise<void>((resolve, reject) => {
      reserved.once("error", reject);
      reserved.listen(3102, "127.0.0.1", resolve);
    });
    await new Promise<void>((resolve, reject) =>
      reserved.close((error) => (error ? reject(error) : resolve())),
    );
    const log = openSync(
      "test-results/sourcing-evidence/cold-server.ndjson",
      "a",
    );
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        "./e2e/sourcing-benchmark-memory.ts",
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        "3102",
      ],
      {
        env: providerFreeTestEnvironment({
          ...providerFreeTestEnvironment(),
          ...sourcingBenchmarkTelemetry,
          APP_ORIGIN: "http://127.0.0.1:3102",
          APP_ENV: "test",
          NEXT_PUBLIC_APP_ENV: "test",
          LOG_LEVEL: "debug",
          DATABASE_URL: localWebDatabaseUrl,
        }),
        stdio: ["ignore", log, log],
      },
    );
    const tab = await context.newPage();
    try {
      const deadline = Date.now() + 30000;
      let healthy = false;
      while (Date.now() < deadline && child.exitCode === null) {
        healthy = await fetch("http://127.0.0.1:3102/api/health")
          .then((response) => response.ok)
          .catch(() => false);
        if (healthy) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!healthy || child.exitCode !== null)
        throw new Error("Fresh benchmark process did not become ready.");
      const start = performance.now();
      await tab.goto(
        `http://127.0.0.1:3102/roles/${fixture.roleId}/sourcing?runId=${fixture.runId}`,
        { waitUntil: "commit" },
      );
      await ready(tab);
      samples.push({
        ordinal,
        pid: child.pid,
        firstUsableMs: performance.now() - start,
      });
    } finally {
      await tab.close();
      if (child.exitCode === null && child.signalCode === null) {
        const ended = new Promise((resolve) => child.once("exit", resolve));
        const terminate = setTimeout(() => child.kill("SIGKILL"), 10000);
        child.kill("SIGTERM");
        await ended;
        clearTimeout(terminate);
      }
      closeSync(log);
    }
  }
  return samples;
}
