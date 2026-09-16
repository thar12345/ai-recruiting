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

const appEnvironment = environment(process.env.APP_ENV);

export const webLogger = createLogger({
  appVersion: process.env.APP_VERSION ?? "unknown",
  environment: appEnvironment,
  level: logLevel(process.env.LOG_LEVEL),
  service: "provena-web",
});

/** Local synthetic runs retain all timings; hosted success reads sample 1/16. */
export const sourcingReadSuccessSampleRate =
  appEnvironment === "local" || appEnvironment === "test" ? 1 : 1 / 16;
