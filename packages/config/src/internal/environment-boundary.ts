import { isHosted, type AppEnv } from "./base.ts";
import {
  ConfigValidationError,
  configIssue,
  type ConfigIssue,
} from "./errors.ts";
import {
  WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
  WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
} from "./runtime-env.ts";
import { WEB_PUBLIC_ENVIRONMENT_NAMES } from "./web-public-env.ts";

const PUBLIC_NAMES = new Set<string>(WEB_PUBLIC_ENVIRONMENT_NAMES);

const RELEASE_ONLY_NAMES = [
  "INNGEST_API_KEY",
  "SENTRY_AUTH_TOKEN",
  "SENTRY_ORG",
  "SENTRY_PROJECT",
  "SENTRY_WEB_DSN",
  "SENTRY_WEB_OTLP_TRACES_ENDPOINT",
  "SENTRY_WEB_OTLP_HEADERS",
  "SENTRY_WEB_PROJECT",
  "SENTRY_WORKFLOWS_DSN",
  "SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT",
  "SENTRY_WORKFLOWS_OTLP_HEADERS",
  "SENTRY_WORKFLOWS_PROJECT",
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_ORG_ID",
  "SUPABASE_PROJECT_REF",
  "PRODUCTION_SUPABASE_PROJECT_REF",
  "STAGING_SUPABASE_PROJECT_REF",
  "SUPABASE_REGION",
  "DIRECT_URL",
  "WEB_DATABASE_URL",
  "VERCEL_TOKEN",
  "VERCEL_ORG_ID",
  "VERCEL_WEB_PROJECT_ID",
  "VERCEL_WORKFLOWS_PROJECT_ID",
] as const;

const BACKUP_ONLY_NAMES = [
  "BACKUP_DATABASE_URL",
  "SUPABASE_STORAGE_S3_ENDPOINT",
  "SUPABASE_STORAGE_S3_REGION",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
  "AWS_BACKUP_ROLE_ARN",
  "AWS_RESTORE_ROLE_ARN",
  "AWS_BACKUP_BUCKET",
  "AWS_BACKUP_KMS_KEY_ARN",
] as const;

const DATASET_ONLY_NAMES = [
  "DATASET_DATABASE_URL",
  "TRAINING_DATASET_PSEUDONYM_KEY",
] as const;

const RUNTIME_FORBIDDEN_NAMES = new Set<string>([
  ...RELEASE_ONLY_NAMES,
  ...BACKUP_ONLY_NAMES,
  ...DATASET_ONLY_NAMES,
]);

function setDifference(
  source: readonly string[],
  allowed: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(source.filter((name) => !allowed.has(name)));
}

const WEB_ALLOWED_NAMES = new Set<string>([
  ...WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
  ...WEB_PUBLIC_ENVIRONMENT_NAMES,
]);
const WORKFLOWS_ALLOWED_NAMES = new Set<string>(
  WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
);

const WEB_HOSTED_FORBIDDEN_NAMES = setDifference(
  WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
  WEB_ALLOWED_NAMES,
);

const WORKFLOWS_HOSTED_FORBIDDEN_NAMES = setDifference(
  WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
  WORKFLOWS_ALLOWED_NAMES,
);

function configuredNames(names: Iterable<string>): ReadonlySet<string> {
  return new Set(names);
}

function addForbiddenIssues(
  names: ReadonlySet<string>,
  forbidden: ReadonlySet<string>,
  issues: ConfigIssue[],
): void {
  for (const name of forbidden) {
    if (names.has(name)) {
      issues.push(
        configIssue(name, "belongs to a different deployment boundary"),
      );
    }
  }
}

function throwForBoundary(scope: string, issues: ConfigIssue[]): void {
  if (issues.length > 0) {
    throw new ConfigValidationError(scope, issues);
  }
}

export function assertWebDeploymentBoundary(
  appEnv: AppEnv,
  names: Iterable<string>,
): void {
  const configured = configuredNames(names);
  const issues: ConfigIssue[] = [];

  addForbiddenIssues(configured, RUNTIME_FORBIDDEN_NAMES, issues);
  for (const name of configured) {
    if (name.startsWith("NEXT_PUBLIC_") && !PUBLIC_NAMES.has(name)) {
      issues.push(
        configIssue(
          name,
          "is not in the reviewed browser environment allowlist",
        ),
      );
    }
  }

  if (isHosted(appEnv)) {
    addForbiddenIssues(configured, WEB_HOSTED_FORBIDDEN_NAMES, issues);
  }

  throwForBoundary("web deployment", issues);
}

export function assertWorkflowsDeploymentBoundary(
  appEnv: AppEnv,
  names: Iterable<string>,
): void {
  const configured = configuredNames(names);
  const issues: ConfigIssue[] = [];

  addForbiddenIssues(configured, RUNTIME_FORBIDDEN_NAMES, issues);
  for (const name of configured) {
    if (name.startsWith("NEXT_PUBLIC_") && !PUBLIC_NAMES.has(name)) {
      issues.push(
        configIssue(
          name,
          "is not in the reviewed browser environment allowlist",
        ),
      );
    }
  }

  if (isHosted(appEnv)) {
    addForbiddenIssues(configured, WORKFLOWS_HOSTED_FORBIDDEN_NAMES, issues);
    for (const name of configured) {
      if (name.startsWith("NEXT_PUBLIC_") && PUBLIC_NAMES.has(name)) {
        issues.push(
          configIssue(name, "belongs to the web deployment boundary"),
        );
      }
    }
  }

  throwForBoundary("workflows deployment", issues);
}
