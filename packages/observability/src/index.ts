import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

import {
  context as openTelemetryContext,
  isSpanContextValid,
  trace,
} from "@opentelemetry/api";
import pino, {
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from "pino";

export interface ObservabilityContext {
  readonly correlation_id: string;
  readonly inngest_run_id?: string;
  readonly request_id: string;
}

export interface LoggerConfiguration {
  readonly appVersion: string;
  readonly environment: "local" | "production" | "staging" | "test" | "unknown";
  readonly level: "debug" | "info" | "warn";
  readonly service: "provena-web" | "provena-workflows";
}

interface HeaderReader {
  get(name: string): string | null;
}

const contextStorage = new AsyncLocalStorage<ObservabilityContext>();
const contextIdentifier = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;

const redactedPaths = [
  "authorization",
  "cookie",
  "database_url",
  "password",
  "secret",
  "token",
  "headers.authorization",
  "headers.cookie",
  "request.body",
  "request.headers.authorization",
  "request.headers.cookie",
  "*.authorization",
  "*.cookie",
  "*.database_url",
  "*.password",
  "*.secret",
  "*.token",
] as const;

function acceptedIdentifier(value: string | null): string | undefined {
  return value !== null && contextIdentifier.test(value) ? value : undefined;
}

export function contextFromHeaders(
  headers: HeaderReader,
): ObservabilityContext {
  const requestId =
    acceptedIdentifier(headers.get("x-request-id")) ?? randomUUID();
  const correlationId =
    acceptedIdentifier(headers.get("x-correlation-id")) ?? requestId;

  return Object.freeze({
    correlation_id: correlationId,
    request_id: requestId,
  });
}

export function currentObservabilityContext():
  ObservabilityContext | undefined {
  return contextStorage.getStore();
}

export function runWithObservabilityContext<T>(
  context: ObservabilityContext,
  operation: () => T,
): T {
  return contextStorage.run(Object.freeze({ ...context }), operation);
}

export function createLogger(
  configuration: LoggerConfiguration,
  destination?: DestinationStream,
): Logger {
  const options: LoggerOptions = {
    base: {
      app_version: configuration.appVersion,
      environment: configuration.environment,
      service: configuration.service,
    },
    formatters: {
      level: (level) => ({ level }),
    },
    level: configuration.level,
    messageKey: "event",
    mixin: () => {
      const spanContext = trace
        .getSpan(openTelemetryContext.active())
        ?.spanContext();

      return {
        ...currentObservabilityContext(),
        ...(spanContext !== undefined && isSpanContextValid(spanContext)
          ? {
              span_id: spanContext.spanId,
              trace_id: spanContext.traceId,
            }
          : {}),
      };
    },
    redact: {
      censor: "[redacted]",
      paths: [...redactedPaths],
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (destination !== undefined) return pino(options, destination);

  if (configuration.environment === "local") {
    return pino(
      options,
      pino.transport({
        options: {
          colorize: true,
          ignore: "pid,hostname",
          singleLine: true,
          translateTime: "SYS:standard",
        },
        target: "pino-pretty",
      }),
    );
  }

  return pino(options);
}
