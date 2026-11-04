import * as Sentry from "@sentry/nextjs";

import { createTraceRedactionProcessor } from "@provena/observability/trace-redaction";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const appEnvironment = process.env.APP_ENV;
  const appVersion = process.env.APP_VERSION;
  const tracesEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  const otlpHeaders = process.env.OTEL_EXPORTER_OTLP_HEADERS;
  const exportConfigured = Boolean(
    tracesEndpoint?.trim() && otlpHeaders?.trim(),
  );
  const [{ PrismaInstrumentation }, { registerOTel }] = await Promise.all([
    import("@prisma/instrumentation"),
    import("@vercel/otel"),
  ]);

  registerOTel({
    attributes: {
      "deployment.environment.name": appEnvironment ?? "unknown",
      "service.version": appVersion ?? "unknown",
    },
    instrumentations: ["auto", new PrismaInstrumentation()],
    serviceName: "provena-workflows",
    // @vercel/otel forwards onEnd in array order, so redact before export.
    spanProcessors: exportConfigured
      ? [
          createTraceRedactionProcessor({
            environment: appEnvironment,
            release: appVersion,
          }),
          "auto",
        ]
      : [],
  });

  await import("./sentry.server.config");
}

export const onRequestError = Sentry.captureRequestError;
