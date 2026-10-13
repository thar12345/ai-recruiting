import { z } from "zod";

import { type Environment, nonEmptyStringSchema } from "./base.ts";
import {
  ConfigValidationError,
  configIssue,
  issuesFromZod,
  throwForIssues,
  type ConfigIssue,
} from "./errors.ts";
import {
  hostedDatabaseUrlPassword,
  validateHostedDatabaseLoginUrl,
  validateHostedOwnerUrl,
} from "./hosted-database-url.ts";

/**
 * The training dataset is exported only from production. This is the same
 * project the reviewed production maintenance sources are pinned to
 * (`scripts/backup/staging-maintenance-source-profile.ts`); a script test keeps
 * the two equal.
 */
export const productionTrainingDatasetProjectRef = "rnhlaavrhzcjalzhsomi";

export const DATASET_DATABASE_PROVISIONING_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "DATASET_DATABASE_URL",
  "DIRECT_URL",
  "SUPABASE_PROJECT_REF",
] as const;

export const PRODUCTION_TRAINING_DATASET_ENVIRONMENT_NAMES = [
  "APP_ENV",
  "APP_VERSION",
  "DATASET_DATABASE_URL",
  "SUPABASE_PROJECT_REF",
  "TRAINING_DATASET_PSEUDONYM_KEY",
] as const;

export interface DatasetDatabaseProvisioningConfig {
  readonly datasetUrl: string;
  readonly directUrl: string;
  readonly password: string;
  readonly projectRef: string;
}

export interface ProductionTrainingDatasetConfig {
  readonly appVersion: string;
  readonly datasetUrl: string;
  readonly projectRef: string;
  readonly pseudonymKey: string;
}

const projectIdentifier = /^[a-z0-9]{20}$/u;
const gitSha = /^[0-9a-f]{40}$/u;
const pseudonymKey = /^[0-9a-f]{64}$/u;

const provisioningSchema = z.object({
  APP_ENV: nonEmptyStringSchema,
  DATASET_DATABASE_URL: nonEmptyStringSchema,
  DIRECT_URL: nonEmptyStringSchema,
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
});
const exportSchema = z.object({
  APP_ENV: nonEmptyStringSchema,
  APP_VERSION: nonEmptyStringSchema.regex(gitSha),
  DATASET_DATABASE_URL: nonEmptyStringSchema,
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
  TRAINING_DATASET_PSEUDONYM_KEY: nonEmptyStringSchema.regex(pseudonymKey),
});

function productionTargetIssues(
  appEnv: string,
  projectRef: string,
): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (appEnv !== "production") {
    issues.push(configIssue("APP_ENV", "must be production"));
  }
  if (projectRef !== productionTrainingDatasetProjectRef) {
    issues.push(
      configIssue("SUPABASE_PROJECT_REF", "must be the production project"),
    );
  }
  return issues;
}

function validateDatasetDatabaseUrl(
  value: string,
  projectRef: string,
): ConfigIssue | undefined {
  return validateHostedDatabaseLoginUrl(value, projectRef, {
    path: "DATASET_DATABASE_URL",
    login: "provena_dataset_reader_login",
    requirement:
      "must use the production dataset reader login over a TLS direct or session connection",
  });
}

export function parseDatasetDatabaseProvisioningEnv(
  environment: Environment,
): DatasetDatabaseProvisioningConfig {
  const parsed = provisioningSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "dataset database provisioning",
      issuesFromZod(parsed.error),
    );
  }
  const issues = productionTargetIssues(
    parsed.data.APP_ENV,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  const directIssue = validateHostedOwnerUrl(
    parsed.data.DIRECT_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  const datasetIssue = validateDatasetDatabaseUrl(
    parsed.data.DATASET_DATABASE_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (directIssue !== undefined) issues.push(directIssue);
  if (datasetIssue !== undefined) issues.push(datasetIssue);

  const directPassword = hostedDatabaseUrlPassword(parsed.data.DIRECT_URL);
  const datasetPassword = hostedDatabaseUrlPassword(
    parsed.data.DATASET_DATABASE_URL,
  );
  if (
    directPassword !== undefined &&
    datasetPassword !== undefined &&
    directPassword === datasetPassword
  ) {
    issues.push(
      configIssue(
        "DATASET_DATABASE_URL",
        "dataset reader and owner credentials must be distinct",
      ),
    );
  }
  throwForIssues("dataset database provisioning", issues);
  if (datasetPassword === undefined) {
    throw new ConfigValidationError("dataset database provisioning", [
      configIssue("DATASET_DATABASE_URL", "could not be normalized"),
    ]);
  }
  return Object.freeze({
    datasetUrl: parsed.data.DATASET_DATABASE_URL,
    directUrl: parsed.data.DIRECT_URL,
    password: datasetPassword,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
  });
}

export function parseProductionTrainingDatasetEnv(
  environment: Environment,
): ProductionTrainingDatasetConfig {
  const parsed = exportSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "production training dataset",
      issuesFromZod(parsed.error),
    );
  }
  const issues = productionTargetIssues(
    parsed.data.APP_ENV,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  const datasetIssue = validateDatasetDatabaseUrl(
    parsed.data.DATASET_DATABASE_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (datasetIssue !== undefined) issues.push(datasetIssue);
  throwForIssues("production training dataset", issues);
  return Object.freeze({
    appVersion: parsed.data.APP_VERSION,
    datasetUrl: parsed.data.DATASET_DATABASE_URL,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
    pseudonymKey: parsed.data.TRAINING_DATASET_PSEUDONYM_KEY,
  });
}
