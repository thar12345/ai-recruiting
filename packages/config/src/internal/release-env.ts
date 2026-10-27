import { z } from "zod";

import {
  type Environment,
  nonEmptyStringSchema,
  parseAbsoluteUrl,
} from "./base.ts";
import {
  ConfigValidationError,
  configIssue,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";
import { validateRuntimeDatabaseUrl } from "./primitives.ts";

export const HOSTED_DATABASE_PROVISIONING_ENVIRONMENT_NAMES = [
  "SUPABASE_ORG_ID",
  "SUPABASE_PROJECT_REF",
  "SUPABASE_REGION",
  "DIRECT_URL",
  "WEB_DATABASE_URL",
  "WORKER_DATABASE_URL",
] as const;

export type HostedEnvironment = "staging" | "production";
export type HostedDatabaseSlot = "blue" | "green";

interface HostedRuntimeDatabaseConfig {
  readonly connectionString: string;
  readonly login: string;
  readonly password: string;
  readonly runtime: "web" | "worker";
}

export interface HostedDatabaseProvisioningConfig {
  readonly directUrl: string;
  readonly environment: HostedEnvironment;
  readonly organizationId: string;
  readonly projectRef: string;
  readonly region: "us-east-1";
  readonly slot: HostedDatabaseSlot;
  readonly web: HostedRuntimeDatabaseConfig;
  readonly worker: HostedRuntimeDatabaseConfig;
}

const projectIdentifier = /^[a-z0-9]{20}$/u;
const provisioningSchema = z.object({
  SUPABASE_ORG_ID: nonEmptyStringSchema.regex(projectIdentifier),
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
  SUPABASE_REGION: z.literal("us-east-1"),
  DIRECT_URL: nonEmptyStringSchema,
  WEB_DATABASE_URL: nonEmptyStringSchema,
  WORKER_DATABASE_URL: nonEmptyStringSchema,
});

function decoded(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function tlsModeIsRequired(parsed: URL): boolean {
  const values = parsed.searchParams.getAll("sslmode");
  return (
    values.length === 1 &&
    new Set(["require", "verify-ca", "verify-full"]).has(values[0] ?? "")
  );
}

function validateDirectUrl(
  value: string,
  projectRef: string,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")
  ) {
    return configIssue("DIRECT_URL", "must be a PostgreSQL URL");
  }

  const username = decoded(parsed.username);
  const password = decoded(parsed.password);
  const database = decoded(parsed.pathname.slice(1));
  const directEndpoint =
    username === "postgres" &&
    parsed.hostname === `db.${projectRef}.supabase.co` &&
    parsed.port === "5432";
  const sessionPooler =
    username === `postgres.${projectRef}` &&
    /^[a-z0-9-]+[.]pooler[.]supabase[.]com$/u.test(parsed.hostname) &&
    parsed.port === "5432";

  if (
    password === undefined ||
    password === "" ||
    password === "fake-local-only" ||
    database !== "postgres" ||
    parsed.hash !== "" ||
    parsed.searchParams.size !== 1 ||
    !tlsModeIsRequired(parsed) ||
    (!directEndpoint && !sessionPooler)
  ) {
    return configIssue(
      "DIRECT_URL",
      "must use the target Supabase owner connection with TLS",
    );
  }

  return undefined;
}

function runtimeConfig(
  value: string,
  environmentName: HostedEnvironment,
  projectRef: string,
  runtime: "web" | "worker",
  issues: ConfigIssue[],
): HostedRuntimeDatabaseConfig | undefined {
  const path = runtime === "web" ? "WEB_DATABASE_URL" : "WORKER_DATABASE_URL";
  const issue = validateRuntimeDatabaseUrl(
    value,
    environmentName,
    runtime,
    runtime === "web" ? "DATABASE_URL" : "WORKER_DATABASE_URL",
  );
  if (issue !== undefined) {
    issues.push(configIssue(path, issue.message));
    return undefined;
  }

  const parsed = new URL(value);
  const username = decoded(parsed.username);
  const password = decoded(parsed.password);
  const suffix = `.${projectRef}`;
  if (
    username === undefined ||
    password === undefined ||
    !username.endsWith(suffix)
  ) {
    issues.push(configIssue(path, "must target SUPABASE_PROJECT_REF"));
    return undefined;
  }

  return Object.freeze({
    connectionString: value,
    login: username.slice(0, -suffix.length),
    password,
    runtime,
  });
}

function slotFromLogin(login: string): HostedDatabaseSlot | undefined {
  if (login.endsWith("_blue")) return "blue";
  if (login.endsWith("_green")) return "green";
  return undefined;
}

export function parseHostedDatabaseProvisioningEnv(
  environmentName: HostedEnvironment,
  environment: Environment,
): HostedDatabaseProvisioningConfig {
  const parsed = provisioningSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      `${environmentName} database provisioning`,
      issuesFromZod(parsed.error),
    );
  }

  const issues: ConfigIssue[] = [];
  const directIssue = validateDirectUrl(
    parsed.data.DIRECT_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (directIssue !== undefined) issues.push(directIssue);

  const web = runtimeConfig(
    parsed.data.WEB_DATABASE_URL,
    environmentName,
    parsed.data.SUPABASE_PROJECT_REF,
    "web",
    issues,
  );
  const worker = runtimeConfig(
    parsed.data.WORKER_DATABASE_URL,
    environmentName,
    parsed.data.SUPABASE_PROJECT_REF,
    "worker",
    issues,
  );
  const webSlot = web === undefined ? undefined : slotFromLogin(web.login);
  const workerSlot =
    worker === undefined ? undefined : slotFromLogin(worker.login);
  if (
    webSlot !== undefined &&
    workerSlot !== undefined &&
    webSlot !== workerSlot
  ) {
    issues.push(
      configIssue(
        "WEB_DATABASE_URL",
        "and WORKER_DATABASE_URL must use the same rotation slot",
      ),
    );
  }
  if (directIssue === undefined && web !== undefined && worker !== undefined) {
    const ownerPassword = decoded(new URL(parsed.data.DIRECT_URL).password);
    if (
      ownerPassword === undefined ||
      new Set([ownerPassword, web.password, worker.password]).size !== 3
    ) {
      issues.push(
        configIssue(
          "WEB_DATABASE_URL",
          "owner, web, and worker credentials must be distinct",
        ),
      );
    }
  }

  throwForIssues(`${environmentName} database provisioning`, issues);
  if (web === undefined || worker === undefined || webSlot === undefined) {
    throw new ConfigValidationError(
      `${environmentName} database provisioning`,
      [configIssue("environment", "could not be normalized")],
    );
  }

  return Object.freeze({
    directUrl: parsed.data.DIRECT_URL,
    environment: environmentName,
    organizationId: parsed.data.SUPABASE_ORG_ID,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
    region: parsed.data.SUPABASE_REGION,
    slot: webSlot,
    web,
    worker,
  });
}

export const HOSTED_RELEASE_RUN_ENVIRONMENT_NAMES = [
  "GITHUB_ACTIONS",
  "GITHUB_RUN_ID",
  "GITHUB_RUN_ATTEMPT",
] as const;

export function parseHostedReleaseRunContext(environment: Environment) {
  const parsed = z
    .object({
      GITHUB_ACTIONS: z.literal("true"),
      GITHUB_RUN_ID: z.string().regex(/^[1-9][0-9]*$/u),
      GITHUB_RUN_ATTEMPT: z.string().regex(/^[1-9][0-9]*$/u),
    })
    .safeParse(environment);
  if (!parsed.success)
    throw new ConfigValidationError(
      "hosted release run",
      issuesFromZod(parsed.error),
    );
  return Object.freeze({
    githubActions: parsed.data.GITHUB_ACTIONS,
    id: parsed.data.GITHUB_RUN_ID,
    attempt: parsed.data.GITHUB_RUN_ATTEMPT,
  });
}
