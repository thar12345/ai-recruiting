import { z } from "zod";

import {
  isHosted,
  isLoopbackHostname,
  parseAbsoluteUrl,
  type AppEnv,
} from "./base.ts";
import { configIssue, type ConfigIssue } from "./errors.ts";

export const logLevelSchema = z.enum(["debug", "info", "warn"]);

export function validateVersion(
  appEnv: AppEnv,
  value: string,
): ConfigIssue | undefined {
  if (isHosted(appEnv) && !/^[0-9a-f]{40}$/.test(value)) {
    return configIssue(
      "APP_VERSION",
      "must be a full lowercase Git commit SHA when hosted",
    );
  }

  return undefined;
}

export function validateLogLevel(
  appEnv: AppEnv,
  value: "debug" | "info" | "warn",
): ConfigIssue | undefined {
  if (!isHosted(appEnv) && value !== "debug") {
    return configIssue("LOG_LEVEL", "must be debug in local and test");
  }

  if (isHosted(appEnv) && value === "debug") {
    return configIssue("LOG_LEVEL", "cannot be debug when hosted");
  }

  return undefined;
}

interface UrlRule {
  readonly path: string;
  readonly appEnv: AppEnv;
  readonly localPort: string;
  readonly localAlternativePorts?: readonly string[];
  readonly requireOriginShape?: boolean;
}

export function validateSentryDsn(
  value: string,
  appEnv: AppEnv,
  path: "SENTRY_DSN" | "NEXT_PUBLIC_SENTRY_DSN",
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.endsWith(".")
  ) {
    return configIssue(path, "must be an HTTP or HTTPS DSN");
  }

  if (isHosted(appEnv)) {
    if (parsed.protocol !== "https:" || isLoopbackHostname(parsed.hostname)) {
      return configIssue(path, "must use a hosted HTTPS endpoint");
    }
  }

  return undefined;
}

export function validateEnvironmentUrl(
  value: string,
  rule: UrlRule,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (parsed === undefined) {
    return configIssue(rule.path, "must be an absolute URL");
  }

  if (parsed.hostname.endsWith(".")) {
    return configIssue(rule.path, "must not use a trailing-dot hostname");
  }

  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return configIssue(
      rule.path,
      "must not contain credentials, a query, or a fragment",
    );
  }

  if (rule.requireOriginShape === true) {
    if (value !== parsed.origin) {
      return configIssue(
        rule.path,
        "must be an origin without a path or trailing slash",
      );
    }
  }

  if (isHosted(rule.appEnv)) {
    if (parsed.protocol !== "https:") {
      return configIssue(rule.path, "must use HTTPS when hosted");
    }

    if (isLoopbackHostname(parsed.hostname)) {
      return configIssue(rule.path, "cannot target loopback when hosted");
    }

    return undefined;
  }

  if (
    parsed.protocol !== "http:" ||
    !isLoopbackHostname(parsed.hostname) ||
    (parsed.port !== rule.localPort &&
      !rule.localAlternativePorts?.includes(parsed.port))
  ) {
    return configIssue(
      rule.path,
      `must use HTTP on loopback port ${rule.localPort} in local and test`,
    );
  }

  return undefined;
}

export function validateTelemetry(
  appEnv: AppEnv,
  sentryDsn: string | undefined,
  otlpEndpoint: string | undefined,
  otlpHeaders: string | undefined,
  issues: ConfigIssue[],
): void {
  if (isHosted(appEnv) && sentryDsn === undefined) {
    issues.push(configIssue("SENTRY_DSN", "is required when hosted"));
  }

  if (sentryDsn !== undefined) {
    const issue = validateSentryDsn(sentryDsn, appEnv, "SENTRY_DSN");
    if (issue !== undefined) issues.push(issue);
  }

  if (
    isHosted(appEnv) &&
    otlpEndpoint === undefined &&
    otlpHeaders === undefined
  ) {
    issues.push(
      configIssue(
        "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        "and OTEL_EXPORTER_OTLP_HEADERS are required when hosted",
      ),
    );
    return;
  }

  if ((otlpEndpoint === undefined) !== (otlpHeaders === undefined)) {
    issues.push(
      configIssue(
        "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        "and OTEL_EXPORTER_OTLP_HEADERS must be configured together",
      ),
    );
    return;
  }

  if (otlpEndpoint !== undefined) {
    const issue = validateEnvironmentUrl(otlpEndpoint, {
      path: "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      appEnv,
      localPort: parseAbsoluteUrl(otlpEndpoint)?.port ?? "0",
    });
    if (issue !== undefined) issues.push(issue);
  }
}

type RuntimeDatabaseRole = "web" | "worker";

const LOCAL_DATABASE_ROLES: Record<RuntimeDatabaseRole, string> = {
  web: "provena_web_login",
  worker: "provena_worker_login",
};

const HOSTED_DATABASE_ROLES: Record<RuntimeDatabaseRole, RegExp> = {
  web: /^provena_web_login_(?:blue|green)$/,
  worker: /^provena_worker_login_(?:blue|green)$/,
};

function decodeUrlComponent(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function hasOnlySupportedDatabaseParameters(parsed: URL): boolean {
  const supportedKeys = new Set(["pgbouncer", "sslmode"]);
  for (const key of parsed.searchParams.keys()) {
    if (!supportedKeys.has(key)) return false;
  }

  const pgbouncerValues = parsed.searchParams.getAll("pgbouncer");
  return (
    pgbouncerValues.length <= 1 &&
    (pgbouncerValues.length === 0 || pgbouncerValues[0] === "true")
  );
}

export function validateRuntimeDatabaseUrl(
  value: string,
  appEnv: AppEnv,
  role: RuntimeDatabaseRole,
  path: "DATABASE_URL" | "WORKER_DATABASE_URL",
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")
  ) {
    return configIssue(path, "must be a PostgreSQL URL");
  }

  const username = decodeUrlComponent(parsed.username);
  const password = decodeUrlComponent(parsed.password);
  const database = decodeUrlComponent(parsed.pathname.slice(1));
  if (
    username === undefined ||
    username === "" ||
    password === undefined ||
    password === "" ||
    database === undefined ||
    database === "" ||
    database.includes("/") ||
    parsed.hash !== "" ||
    !hasOnlySupportedDatabaseParameters(parsed)
  ) {
    return configIssue(
      path,
      "must include one runtime login/database and only supported connection parameters",
    );
  }

  if (!isHosted(appEnv)) {
    const sslModes = parsed.searchParams.getAll("sslmode");
    if (
      !isLoopbackHostname(parsed.hostname) ||
      !["54322", "55832", "55922"].includes(parsed.port) ||
      username !== LOCAL_DATABASE_ROLES[role] ||
      sslModes.length > 1 ||
      (sslModes.length === 1 && sslModes[0] !== "disable")
    ) {
      return configIssue(
        path,
        `must use the local ${role} login on loopback port 54322, 55832 or 55922`,
      );
    }

    return undefined;
  }

  const hostedUsername = /^(.*)\.([a-z0-9]{20})$/.exec(username);
  if (
    hostedUsername === null ||
    !HOSTED_DATABASE_ROLES[role].test(hostedUsername[1] ?? "") ||
    !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(parsed.hostname) ||
    parsed.port !== "6543"
  ) {
    return configIssue(
      path,
      `must use an active hosted ${role} login through the Supabase transaction pooler`,
    );
  }

  if (password === "fake-local-only") {
    return configIssue(path, "cannot use a local placeholder when hosted");
  }

  const sslModes = parsed.searchParams.getAll("sslmode");
  if (
    sslModes.length !== 1 ||
    !new Set(["require", "verify-ca", "verify-full"]).has(sslModes[0] ?? "")
  ) {
    return configIssue(path, "must require TLS exactly once when hosted");
  }

  return undefined;
}

export function rejectPlaceholder(
  appEnv: AppEnv,
  path: string,
  value: string,
): ConfigIssue | undefined {
  if (isHosted(appEnv) && value === "fake-local-only") {
    return configIssue(path, "cannot use a local placeholder when hosted");
  }

  return undefined;
}

export function validateInternalServiceToken(
  appEnv: AppEnv,
  value: string,
): ConfigIssue | undefined {
  if (!isHosted(appEnv)) return undefined;

  if (value.startsWith("fake-local-only")) {
    return configIssue(
      "INTERNAL_SERVICE_TOKEN",
      "cannot use a local placeholder when hosted",
    );
  }

  if (value.length < 32) {
    return configIssue(
      "INTERNAL_SERVICE_TOKEN",
      "must contain at least 32 characters when hosted",
    );
  }

  return undefined;
}

export function validateHealthcheckToken(
  appEnv: AppEnv,
  value: string,
): ConfigIssue | undefined {
  if (isHosted(appEnv) && value.length < 64) {
    return configIssue(
      "HEALTHCHECK_TOKEN",
      "must contain at least 64 characters when hosted",
    );
  }

  return undefined;
}
