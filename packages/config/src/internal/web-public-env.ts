import { z } from "zod";

import {
  appEnvSchema,
  isHosted,
  isLoopbackHostname,
  nonEmptyStringSchema,
  optionalStringSchema,
  parseAbsoluteUrl,
  type AppEnv,
  type Environment,
} from "./base.ts";
import {
  ConfigValidationError,
  configIssue,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";

export const WEB_PUBLIC_ENVIRONMENT_NAMES = [
  "NEXT_PUBLIC_APP_ENV",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SENTRY_DSN",
] as const;

const WEB_PUBLIC_KEYS = new Set<string>(WEB_PUBLIC_ENVIRONMENT_NAMES);

const webPublicSchema = z.object({
  NEXT_PUBLIC_APP_ENV: appEnvSchema,
  NEXT_PUBLIC_SUPABASE_URL: nonEmptyStringSchema,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nonEmptyStringSchema,
  NEXT_PUBLIC_SENTRY_DSN: optionalStringSchema,
});

export interface WebPublicConfig {
  readonly appEnv: AppEnv;
  readonly supabaseUrl: string;
  readonly supabasePublishableKey: string;
  readonly sentryDsn?: string;
}

function pushIssue(
  issues: ConfigIssue[],
  issue: ConfigIssue | undefined,
): void {
  if (issue !== undefined) issues.push(issue);
}

function validateSupabaseUrl(
  value: string,
  appEnv: AppEnv,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (parsed === undefined || value !== parsed.origin) {
    return configIssue(
      "NEXT_PUBLIC_SUPABASE_URL",
      "must be a canonical origin without credentials, a path, or a trailing slash",
    );
  }

  if (parsed.hostname.endsWith(".")) {
    return configIssue(
      "NEXT_PUBLIC_SUPABASE_URL",
      "must not use a trailing-dot hostname",
    );
  }

  if (isHosted(appEnv)) {
    if (parsed.protocol !== "https:" || isLoopbackHostname(parsed.hostname)) {
      return configIssue(
        "NEXT_PUBLIC_SUPABASE_URL",
        "must use a hosted HTTPS origin",
      );
    }
    return undefined;
  }

  if (
    parsed.protocol !== "http:" ||
    !isLoopbackHostname(parsed.hostname) ||
    !["54321", "55921"].includes(parsed.port)
  ) {
    return configIssue(
      "NEXT_PUBLIC_SUPABASE_URL",
      "must use HTTP on loopback port 54321 or 55921 in local and test",
    );
  }

  return undefined;
}

function decodeLegacyJwtRole(value: string): string | undefined {
  const payload = value.split(".")[1];
  if (payload === undefined || value.split(".").length !== 3) return undefined;

  try {
    const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const decoded: unknown = JSON.parse(globalThis.atob(padded));
    if (
      typeof decoded === "object" &&
      decoded !== null &&
      "role" in decoded &&
      typeof decoded.role === "string"
    ) {
      return decoded.role;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

function validatePublishableKey(
  value: string,
  appEnv: AppEnv,
): ConfigIssue | undefined {
  if (!isHosted(appEnv) && value === "fake-local-only") return undefined;

  if (/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(value)) return undefined;
  if (decodeLegacyJwtRole(value) === "anon") return undefined;

  return configIssue(
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "must be a publishable key or a legacy anon key",
  );
}

function validatePublicSentryDsn(
  value: string,
  appEnv: AppEnv,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.password !== "" ||
    parsed.hostname.endsWith(".")
  ) {
    return configIssue(
      "NEXT_PUBLIC_SENTRY_DSN",
      "must be a public HTTP or HTTPS DSN without password material",
    );
  }

  if (
    isHosted(appEnv) &&
    (parsed.protocol !== "https:" || isLoopbackHostname(parsed.hostname))
  ) {
    return configIssue(
      "NEXT_PUBLIC_SENTRY_DSN",
      "must use a hosted HTTPS endpoint",
    );
  }

  return undefined;
}

function selectedEnvironment(environment: Environment) {
  return {
    NEXT_PUBLIC_APP_ENV: environment.NEXT_PUBLIC_APP_ENV,
    NEXT_PUBLIC_SUPABASE_URL: environment.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SENTRY_DSN: environment.NEXT_PUBLIC_SENTRY_DSN,
  };
}

function rejectUnknownPublicVariables(
  environment: Environment,
  issues: ConfigIssue[],
): void {
  for (const [key, value] of Object.entries(environment)) {
    if (
      key.startsWith("NEXT_PUBLIC_") &&
      !WEB_PUBLIC_KEYS.has(key) &&
      value !== undefined
    ) {
      issues.push(
        configIssue(
          key,
          "is not in the reviewed browser environment allowlist",
        ),
      );
    }
  }
}

export function parseWebPublicEnv(environment: Environment): WebPublicConfig {
  const scope = "web public";
  const result = webPublicSchema.safeParse(selectedEnvironment(environment));
  if (!result.success) {
    throw new ConfigValidationError(scope, issuesFromZod(result.error));
  }

  const parsed = result.data;
  const issues: ConfigIssue[] = [];
  rejectUnknownPublicVariables(environment, issues);
  pushIssue(
    issues,
    validateSupabaseUrl(
      parsed.NEXT_PUBLIC_SUPABASE_URL,
      parsed.NEXT_PUBLIC_APP_ENV,
    ),
  );
  pushIssue(
    issues,
    validatePublishableKey(
      parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      parsed.NEXT_PUBLIC_APP_ENV,
    ),
  );

  if (
    isHosted(parsed.NEXT_PUBLIC_APP_ENV) &&
    parsed.NEXT_PUBLIC_SENTRY_DSN === undefined
  ) {
    issues.push(
      configIssue("NEXT_PUBLIC_SENTRY_DSN", "is required when hosted"),
    );
  } else if (parsed.NEXT_PUBLIC_SENTRY_DSN !== undefined) {
    pushIssue(
      issues,
      validatePublicSentryDsn(
        parsed.NEXT_PUBLIC_SENTRY_DSN,
        parsed.NEXT_PUBLIC_APP_ENV,
      ),
    );
  }

  throwForIssues(scope, issues);

  return Object.freeze({
    appEnv: parsed.NEXT_PUBLIC_APP_ENV,
    supabaseUrl: parsed.NEXT_PUBLIC_SUPABASE_URL,
    supabasePublishableKey: parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ...(parsed.NEXT_PUBLIC_SENTRY_DSN === undefined
      ? {}
      : { sentryDsn: parsed.NEXT_PUBLIC_SENTRY_DSN }),
  });
}
