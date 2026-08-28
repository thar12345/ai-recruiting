import "server-only";

import { createLogger, type LoggerConfiguration } from "@provena/observability";

function environment(
  value: string | undefined,
): LoggerConfiguration["environment"] {
  if (
    value === "local" ||
    value === "production" ||
    value === "staging" ||
    value === "test"
  ) {
    return value;
  }

  return "unknown";
}

function logLevel(value: string | undefined): LoggerConfiguration["level"] {
  if (value === "debug" || value === "info" || value === "warn") {
    return value;
  }

  return "info";
}

export const workflowsLogger = createLogger({
  appVersion: process.env.APP_VERSION ?? "unknown",
  environment: environment(process.env.APP_ENV),
  level: logLevel(process.env.LOG_LEVEL),
  service: "provena-workflows",
});
