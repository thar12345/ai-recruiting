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

export const PRODUCTION_BACKUP_ENVIRONMENT_NAMES = [
  "APP_VERSION",
  "AWS_BACKUP_BUCKET",
  "AWS_BACKUP_KMS_KEY_ARN",
  "AWS_BACKUP_ROLE_ARN",
  "AWS_REGION",
  "BACKUP_DATABASE_URL",
  "SUPABASE_PROJECT_REF",
  "SUPABASE_STORAGE_S3_ENDPOINT",
  "SUPABASE_STORAGE_S3_REGION",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
] as const;

export const BACKUP_DATABASE_PROVISIONING_ENVIRONMENT_NAMES = [
  "BACKUP_DATABASE_URL",
  "DIRECT_URL",
  "SUPABASE_PROJECT_REF",
] as const;

export const PRODUCTION_BACKUP_RESTORE_ENVIRONMENT_NAMES = [
  "AWS_BACKUP_BUCKET",
  "AWS_BACKUP_KMS_KEY_ARN",
  "AWS_REGION",
  "AWS_RESTORE_ROLE_ARN",
] as const;

export const HOSTED_PRODUCTION_RECOVERY_ENVIRONMENT_NAMES = [
  "DIRECT_URL",
  "PRODUCTION_SUPABASE_PROJECT_REF",
  "STAGING_SUPABASE_PROJECT_REF",
  "SUPABASE_PROJECT_REF",
  "SUPABASE_REGION",
  "SUPABASE_STORAGE_S3_ENDPOINT",
  "SUPABASE_STORAGE_S3_REGION",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
] as const;

export interface BackupDatabaseProvisioningConfig {
  readonly backupUrl: string;
  readonly directUrl: string;
  readonly password: string;
  readonly projectRef: string;
}

export interface SupabaseStorageBackupConfig {
  readonly accessKeyId: string;
  readonly endpoint: string;
  readonly region: string;
  readonly secretAccessKey: string;
}

export interface ProductionBackupSourceConfig {
  readonly appVersion: string;
  readonly databaseUrl: string;
  readonly projectRef: string;
  readonly storage: SupabaseStorageBackupConfig;
}

export interface ProductionBackupDestinationConfig {
  readonly bucket: string;
  readonly kmsKeyArn: string;
  readonly region: "us-east-1";
  readonly roleArn: string;
}

export interface ProductionBackupConfig extends ProductionBackupSourceConfig {
  readonly destination: ProductionBackupDestinationConfig;
}

export interface HostedProductionRecoveryConfig {
  readonly directUrl: string;
  readonly productionProjectRef: string;
  readonly projectRef: string;
  readonly region: "us-east-1";
  readonly stagingProjectRef: string;
  readonly storage: SupabaseStorageBackupConfig;
}

const projectIdentifier = /^[a-z0-9]{20}$/u;
const gitSha = /^[0-9a-f]{40}$/u;
const environmentSchema = z.object({
  APP_VERSION: nonEmptyStringSchema.regex(gitSha),
  AWS_BACKUP_BUCKET: nonEmptyStringSchema,
  AWS_BACKUP_KMS_KEY_ARN: nonEmptyStringSchema,
  AWS_BACKUP_ROLE_ARN: nonEmptyStringSchema,
  AWS_REGION: z.literal("us-east-1"),
  BACKUP_DATABASE_URL: nonEmptyStringSchema,
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
  SUPABASE_STORAGE_S3_ENDPOINT: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_REGION: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: nonEmptyStringSchema,
});
const provisioningSchema = z.object({
  BACKUP_DATABASE_URL: nonEmptyStringSchema,
  DIRECT_URL: nonEmptyStringSchema,
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
});
const sourceSchema = environmentSchema.pick({
  APP_VERSION: true,
  BACKUP_DATABASE_URL: true,
  SUPABASE_PROJECT_REF: true,
  SUPABASE_STORAGE_S3_ENDPOINT: true,
  SUPABASE_STORAGE_S3_REGION: true,
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID: true,
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: true,
});
const destinationSchema = environmentSchema.pick({
  AWS_BACKUP_BUCKET: true,
  AWS_BACKUP_KMS_KEY_ARN: true,
  AWS_BACKUP_ROLE_ARN: true,
  AWS_REGION: true,
});
const restoreDestinationSchema = z.object({
  AWS_BACKUP_BUCKET: nonEmptyStringSchema,
  AWS_BACKUP_KMS_KEY_ARN: nonEmptyStringSchema,
  AWS_REGION: z.literal("us-east-1"),
  AWS_RESTORE_ROLE_ARN: nonEmptyStringSchema,
});
const hostedRecoverySchema = z.object({
  DIRECT_URL: nonEmptyStringSchema,
  PRODUCTION_SUPABASE_PROJECT_REF:
    nonEmptyStringSchema.regex(projectIdentifier),
  STAGING_SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
  SUPABASE_PROJECT_REF: nonEmptyStringSchema.regex(projectIdentifier),
  SUPABASE_REGION: z.literal("us-east-1"),
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_ENDPOINT: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_REGION: nonEmptyStringSchema,
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: nonEmptyStringSchema,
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
  return values.length === 1 && values[0] === "require";
}

function validateBackupDatabaseUrl(
  value: string,
  projectRef: string,
): ConfigIssue | undefined {
  const parsed = parseAbsoluteUrl(value);
  if (
    parsed === undefined ||
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")
  ) {
    return configIssue("BACKUP_DATABASE_URL", "must be a PostgreSQL URL");
  }

  const username = decoded(parsed.username);
  const password = decoded(parsed.password);
  const database = decoded(parsed.pathname.slice(1));
  const directEndpoint =
    username === "provena_backup_login" &&
    parsed.hostname === `db.${projectRef}.supabase.co` &&
    parsed.port === "5432";
  const sessionPooler =
    username === `provena_backup_login.${projectRef}` &&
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
      "BACKUP_DATABASE_URL",
      "must use the target read-only backup login over a TLS direct or session connection",
    );
  }

  return undefined;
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
    decoded(parsed.pathname.slice(1)) !== "postgres" ||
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

function storageConfig(
  data: Pick<
    z.infer<typeof sourceSchema>,
    | "SUPABASE_PROJECT_REF"
    | "SUPABASE_STORAGE_S3_ACCESS_KEY_ID"
    | "SUPABASE_STORAGE_S3_ENDPOINT"
    | "SUPABASE_STORAGE_S3_REGION"
    | "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY"
  >,
  issues: ConfigIssue[],
): SupabaseStorageBackupConfig {
  const endpoint = parseAbsoluteUrl(data.SUPABASE_STORAGE_S3_ENDPOINT ?? "");
  if (
    endpoint === undefined ||
    endpoint.protocol !== "https:" ||
    endpoint.username !== "" ||
    endpoint.password !== "" ||
    endpoint.hostname !== `${data.SUPABASE_PROJECT_REF}.storage.supabase.co` ||
    endpoint.port !== "" ||
    endpoint.pathname !== "/storage/v1/s3" ||
    endpoint.search !== "" ||
    endpoint.hash !== ""
  ) {
    issues.push(
      configIssue(
        "SUPABASE_STORAGE_S3_ENDPOINT",
        "must be the target project's direct HTTPS Storage S3 endpoint",
      ),
    );
  }
  if (data.SUPABASE_STORAGE_S3_REGION !== "us-east-1") {
    issues.push(
      configIssue(
        "SUPABASE_STORAGE_S3_REGION",
        "must match the production project region",
      ),
    );
  }

  if (endpoint === undefined) {
    throw new ConfigValidationError("production backup", issues);
  }
  return Object.freeze({
    accessKeyId: data.SUPABASE_STORAGE_S3_ACCESS_KEY_ID,
    endpoint: endpoint.href.replace(/\/$/u, ""),
    region: data.SUPABASE_STORAGE_S3_REGION,
    secretAccessKey: data.SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY,
  });
}

export function parseProductionBackupEnv(
  environment: Environment,
): ProductionBackupConfig {
  const source = parseProductionBackupSourceEnv(environment);
  const destination = parseProductionBackupDestinationEnv(environment);
  return Object.freeze({ ...source, destination });
}

export function parseProductionBackupSourceEnv(
  environment: Environment,
): ProductionBackupSourceConfig {
  const parsed = sourceSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "production backup",
      issuesFromZod(parsed.error),
    );
  }

  const issues: ConfigIssue[] = [];
  const databaseIssue = validateBackupDatabaseUrl(
    parsed.data.BACKUP_DATABASE_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (databaseIssue !== undefined) issues.push(databaseIssue);
  const storage = storageConfig(parsed.data, issues);
  throwForIssues("production backup", issues);

  return Object.freeze({
    appVersion: parsed.data.APP_VERSION,
    databaseUrl: parsed.data.BACKUP_DATABASE_URL,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
    storage,
  });
}

export function parseProductionBackupDestinationEnv(
  environment: Environment,
): ProductionBackupDestinationConfig {
  const parsed = destinationSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "production backup destination",
      issuesFromZod(parsed.error),
    );
  }
  return productionBackupDestinationConfig(
    parsed.data.AWS_BACKUP_BUCKET,
    parsed.data.AWS_BACKUP_KMS_KEY_ARN,
    parsed.data.AWS_BACKUP_ROLE_ARN,
    "AWS_BACKUP_ROLE_ARN",
  );
}

function productionBackupDestinationConfig(
  bucket: string,
  kmsKeyArn: string,
  roleArn: string,
  rolePath: "AWS_BACKUP_ROLE_ARN" | "AWS_RESTORE_ROLE_ARN",
): ProductionBackupDestinationConfig {
  const issues: ConfigIssue[] = [];
  const roleMatch =
    /^arn:aws:iam::([0-9]{12}):role\/[A-Za-z0-9+=,.@_\/-]+$/u.exec(roleArn);
  const accountId = roleMatch?.[1];
  if (accountId === undefined) {
    issues.push(
      configIssue(
        rolePath,
        "must be an IAM role ARN in the target AWS account",
      ),
    );
  } else {
    if (bucket !== `provena-production-backups-${accountId}-us-east-1`) {
      issues.push(
        configIssue(
          "AWS_BACKUP_BUCKET",
          "must be the checked production backup bucket for the role account",
        ),
      );
    }
    if (
      !new RegExp(
        `^arn:aws:kms:us-east-1:${accountId}:key/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
        "u",
      ).test(kmsKeyArn)
    ) {
      issues.push(
        configIssue(
          "AWS_BACKUP_KMS_KEY_ARN",
          "must be a KMS key ARN in the role account and backup region",
        ),
      );
    }
  }
  throwForIssues("production backup destination", issues);

  return Object.freeze({
    bucket,
    kmsKeyArn,
    region: "us-east-1",
    roleArn,
  });
}

export function parseProductionBackupRestoreEnv(
  environment: Environment,
): ProductionBackupDestinationConfig {
  const parsed = restoreDestinationSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "production backup restore destination",
      issuesFromZod(parsed.error),
    );
  }
  return productionBackupDestinationConfig(
    parsed.data.AWS_BACKUP_BUCKET,
    parsed.data.AWS_BACKUP_KMS_KEY_ARN,
    parsed.data.AWS_RESTORE_ROLE_ARN,
    "AWS_RESTORE_ROLE_ARN",
  );
}

export function parseHostedProductionRecoveryEnv(
  environment: Environment,
): HostedProductionRecoveryConfig {
  const parsed = hostedRecoverySchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "hosted production recovery",
      issuesFromZod(parsed.error),
    );
  }

  const issues: ConfigIssue[] = [];
  const projectRefs = new Set([
    parsed.data.PRODUCTION_SUPABASE_PROJECT_REF,
    parsed.data.STAGING_SUPABASE_PROJECT_REF,
    parsed.data.SUPABASE_PROJECT_REF,
  ]);
  if (projectRefs.size !== 3) {
    issues.push(
      configIssue(
        "SUPABASE_PROJECT_REF",
        "recovery, staging, and production projects must be distinct",
      ),
    );
  }
  const directIssue = validateDirectUrl(
    parsed.data.DIRECT_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (directIssue !== undefined) issues.push(directIssue);
  const storage = storageConfig(parsed.data, issues);
  throwForIssues("hosted production recovery", issues);

  return Object.freeze({
    directUrl: parsed.data.DIRECT_URL,
    productionProjectRef: parsed.data.PRODUCTION_SUPABASE_PROJECT_REF,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
    region: parsed.data.SUPABASE_REGION,
    stagingProjectRef: parsed.data.STAGING_SUPABASE_PROJECT_REF,
    storage,
  });
}

export function parseBackupDatabaseProvisioningEnv(
  environment: Environment,
): BackupDatabaseProvisioningConfig {
  const parsed = provisioningSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      "backup database provisioning",
      issuesFromZod(parsed.error),
    );
  }
  const issues: ConfigIssue[] = [];
  const directIssue = validateDirectUrl(
    parsed.data.DIRECT_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  const backupIssue = validateBackupDatabaseUrl(
    parsed.data.BACKUP_DATABASE_URL,
    parsed.data.SUPABASE_PROJECT_REF,
  );
  if (directIssue !== undefined) issues.push(directIssue);
  if (backupIssue !== undefined) issues.push(backupIssue);

  const directParsed = parseAbsoluteUrl(parsed.data.DIRECT_URL);
  const backupParsed = parseAbsoluteUrl(parsed.data.BACKUP_DATABASE_URL);
  const directPassword =
    directParsed === undefined ? undefined : decoded(directParsed.password);
  const backupPassword =
    backupParsed === undefined ? undefined : decoded(backupParsed.password);
  if (
    directPassword !== undefined &&
    backupPassword !== undefined &&
    directPassword === backupPassword
  ) {
    issues.push(
      configIssue(
        "BACKUP_DATABASE_URL",
        "backup and owner credentials must be distinct",
      ),
    );
  }
  throwForIssues("backup database provisioning", issues);
  if (backupPassword === undefined) {
    throw new ConfigValidationError("backup database provisioning", [
      configIssue("BACKUP_DATABASE_URL", "could not be normalized"),
    ]);
  }
  return Object.freeze({
    backupUrl: parsed.data.BACKUP_DATABASE_URL,
    directUrl: parsed.data.DIRECT_URL,
    password: backupPassword,
    projectRef: parsed.data.SUPABASE_PROJECT_REF,
  });
}
