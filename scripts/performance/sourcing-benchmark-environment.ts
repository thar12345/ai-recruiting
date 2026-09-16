/** Benchmark-only: never send synthetic payloads to a hosted telemetry sink. */
export const sourcingBenchmarkTelemetry = Object.freeze({
  SENTRY_DSN: "",
  NEXT_PUBLIC_SENTRY_DSN: "",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "",
  OTEL_EXPORTER_OTLP_ENDPOINT: "",
  OTEL_EXPORTER_OTLP_HEADERS: "",
  OTEL_EXPORTER_OTLP_TRACES_HEADERS: "",
});
