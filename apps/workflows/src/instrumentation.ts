import * as Sentry from "@sentry/nextjs";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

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
      "deployment.environment.name": process.env.APP_ENV ?? "unknown",
      "service.version": process.env.APP_VERSION ?? "unknown",
    },
    instrumentations: ["auto", new PrismaInstrumentation()],
    serviceName: "provena-workflows",
    ...(exportConfigured ? {} : { spanProcessors: [] }),
  });

  await import("./sentry.server.config");
}

export const onRequestError = Sentry.captureRequestError;
