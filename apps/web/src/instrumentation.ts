import * as Sentry from "@sentry/nextjs";
import type { Attributes } from "@opentelemetry/api";
import type { Configuration } from "@vercel/otel";

type SpanProcessor = Exclude<
  NonNullable<Configuration["spanProcessors"]>[number],
  string
>;

type TraceSpan = Readonly<{
  attributes: Attributes;
}>;

const traceUrlAttributeNames = [
  "http.referer",
  "http.request.header.referer",
  "http.target",
  "http.url",
  "url.full",
];

function removeQueryAndFragment(value: string): string {
  const queryStart = value.indexOf("?");
  const fragmentStart = value.indexOf("#");
  const candidates = [queryStart, fragmentStart].filter((index) => index >= 0);
  const end = candidates.length === 0 ? value.length : Math.min(...candidates);
  return value.slice(0, end);
}

function redactTraceQueryAttributes(span: TraceSpan): void {
  for (const attributeName of traceUrlAttributeNames) {
    const value = span.attributes[attributeName];
    if (typeof value === "string") {
      span.attributes[attributeName] = removeQueryAndFragment(value);
    }
  }

  if (span.attributes["url.query"] !== undefined) {
    span.attributes["url.query"] = "";
  }
}

export const traceQueryRedactionProcessor = {
  forceFlush: () => Promise.resolve(),
  onEnd: redactTraceQueryAttributes,
  onStart: () => undefined,
  shutdown: () => Promise.resolve(),
} satisfies SpanProcessor;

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
    serviceName: "provena-web",
    // @vercel/otel forwards onEnd in array order, so redact before export.
    spanProcessors: exportConfigured
      ? [traceQueryRedactionProcessor, "auto"]
      : [],
  });

  await import("./sentry.server.config");
}

export const onRequestError = Sentry.captureRequestError;
