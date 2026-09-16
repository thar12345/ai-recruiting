import { sourcingBenchmarkTelemetry } from "../../scripts/performance/sourcing-benchmark-environment";
import { localWebDatabaseUrl } from "../../scripts/local/environment";
import { createBrowserSuite } from "./playwright.shared";

// The supported runner blanks these names for build and fixture subprocesses.
// Direct invocation refuses inherited external telemetry instead of mutating env.
if (
  [
    process.env.SENTRY_DSN,
    process.env.NEXT_PUBLIC_SENTRY_DSN,
    process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    process.env.OTEL_EXPORTER_OTLP_HEADERS,
    process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS,
  ].some((value) => value?.trim())
)
  throw new Error(
    "Sourcing benchmark requires external telemetry to be disabled.",
  );

export default createBrowserSuite({
  baseURL: "http://127.0.0.1:3100",
  command:
    "mkdir -p test-results/sourcing-evidence && node --import tsx --import ./e2e/sourcing-benchmark-memory.ts node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100 > test-results/sourcing-evidence/server.ndjson 2>&1",
  environment: {
    ...sourcingBenchmarkTelemetry,
    APP_ENV: "test",
    NEXT_PUBLIC_APP_ENV: "test",
    DATABASE_URL: localWebDatabaseUrl,
    LOG_LEVEL: "debug",
  },
  readinessPath: "/api/health",
  reportName: "benchmark",
  testMatch: "**/sourcing-benchmark.spec.ts",
});
