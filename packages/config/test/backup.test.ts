import { describe, expect, it } from "vitest";

import {
  parseBackupDatabaseProvisioningEnv,
  parseHostedProductionRecoveryEnv,
  parseProductionBackupEnv,
  parseProductionBackupRestoreEnv,
} from "../src/internal/backup-env.js";
import { renderThrownValue } from "./fixtures.js";

const accountId = "123456789012";
const projectRef = "abcdefghijklmnopqrst";
const validEnvironment = {
  APP_VERSION: "a".repeat(40),
  AWS_BACKUP_BUCKET: `provena-production-backups-${accountId}-us-east-1`,
  AWS_BACKUP_KMS_KEY_ARN: `arn:aws:kms:us-east-1:${accountId}:key/12345678-1234-1234-1234-123456789abc`,
  AWS_BACKUP_ROLE_ARN: `arn:aws:iam::${accountId}:role/provena-production-backup-github`,
  AWS_REGION: "us-east-1",
  BACKUP_DATABASE_URL: `postgresql://provena_backup_login.${projectRef}:backup-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
  SUPABASE_PROJECT_REF: projectRef,
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "storage-access-key",
  SUPABASE_STORAGE_S3_ENDPOINT: `https://${projectRef}.storage.supabase.co/storage/v1/s3`,
  SUPABASE_STORAGE_S3_REGION: "us-east-1",
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "storage-secret-key",
} as const;

describe("production backup environment", () => {
  it("returns one exact frozen backup target", () => {
    const config = parseProductionBackupEnv(validEnvironment);

    expect(config).toMatchObject({
      appVersion: validEnvironment.APP_VERSION,
      destination: {
        bucket: validEnvironment.AWS_BACKUP_BUCKET,
        kmsKeyArn: validEnvironment.AWS_BACKUP_KMS_KEY_ARN,
        region: "us-east-1",
        roleArn: validEnvironment.AWS_BACKUP_ROLE_ARN,
      },
      projectRef,
      storage: {
        endpoint: validEnvironment.SUPABASE_STORAGE_S3_ENDPOINT,
        region: "us-east-1",
      },
    });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.destination)).toBe(true);
    expect(Object.isFrozen(config.storage)).toBe(true);
  });

  it("accepts a direct database endpoint", () => {
    const config = parseProductionBackupEnv({
      ...validEnvironment,
      BACKUP_DATABASE_URL: `postgresql://provena_backup_login:backup-secret@db.${projectRef}.supabase.co:5432/postgres?sslmode=require`,
    });

    expect(config.databaseUrl).toContain(`db.${projectRef}.supabase.co:5432`);
  });

  it("always requires the complete Storage credential set", () => {
    expect(() =>
      parseProductionBackupEnv({
        ...validEnvironment,
        SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: undefined,
      }),
    ).toThrow(/SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY/u);
  });

  it.each([
    {
      BACKUP_DATABASE_URL: `postgresql://provena_backup_login.${projectRef}:backup-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    },
    {
      BACKUP_DATABASE_URL: `postgresql://postgres.${projectRef}:backup-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    },
    {
      BACKUP_DATABASE_URL: `postgresql://provena_backup_login.${projectRef}:backup-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    },
    { AWS_BACKUP_BUCKET: "another-bucket" },
    {
      AWS_BACKUP_KMS_KEY_ARN:
        "arn:aws:kms:us-west-2:123456789012:key/12345678-1234-1234-1234-123456789abc",
    },
    {
      SUPABASE_STORAGE_S3_ENDPOINT:
        "https://another-project.storage.supabase.co/storage/v1/s3",
    },
  ])("rejects a mismatched backup boundary", (overrides) => {
    expect(() =>
      parseProductionBackupEnv({ ...validEnvironment, ...overrides }),
    ).toThrow();
  });

  it("does not include backup credentials in validation errors", () => {
    const secret = "do-not-print-backup-secret";
    const invalidUrl = `postgresql://postgres:${secret}@localhost:5432/postgres?sslmode=require`;
    const rendered = renderThrownValue(() =>
      parseProductionBackupEnv({
        ...validEnvironment,
        BACKUP_DATABASE_URL: invalidUrl,
        SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: secret,
      }),
    );

    expect(rendered).toContain("BACKUP_DATABASE_URL");
    expect(rendered).not.toContain(secret);
    expect(rendered).not.toContain(invalidUrl);
  });
});

describe("backup database provisioning environment", () => {
  const directUrl = `postgresql://postgres.${projectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`;

  it("returns only the exact owner and backup connections", () => {
    expect(
      parseBackupDatabaseProvisioningEnv({
        BACKUP_DATABASE_URL: validEnvironment.BACKUP_DATABASE_URL,
        DIRECT_URL: directUrl,
        SUPABASE_PROJECT_REF: projectRef,
      }),
    ).toEqual({
      backupUrl: validEnvironment.BACKUP_DATABASE_URL,
      directUrl,
      password: "backup-secret",
      projectRef,
    });
  });

  it("requires distinct owner and backup credentials", () => {
    expect(() =>
      parseBackupDatabaseProvisioningEnv({
        BACKUP_DATABASE_URL: validEnvironment.BACKUP_DATABASE_URL.replace(
          "backup-secret",
          "owner-secret",
        ),
        DIRECT_URL: directUrl,
        SUPABASE_PROJECT_REF: projectRef,
      }),
    ).toThrow(/credentials must be distinct/u);
  });
});

describe("production backup restore environment", () => {
  it("uses the read-only restore role in the retained destination account", () => {
    expect(
      parseProductionBackupRestoreEnv({
        AWS_BACKUP_BUCKET: validEnvironment.AWS_BACKUP_BUCKET,
        AWS_BACKUP_KMS_KEY_ARN: validEnvironment.AWS_BACKUP_KMS_KEY_ARN,
        AWS_REGION: "us-east-1",
        AWS_RESTORE_ROLE_ARN: `arn:aws:iam::${accountId}:role/provena-production-backup-restore`,
      }),
    ).toEqual({
      bucket: validEnvironment.AWS_BACKUP_BUCKET,
      kmsKeyArn: validEnvironment.AWS_BACKUP_KMS_KEY_ARN,
      region: "us-east-1",
      roleArn: `arn:aws:iam::${accountId}:role/provena-production-backup-restore`,
    });
  });

  it("rejects a restore role from another destination account", () => {
    expect(() =>
      parseProductionBackupRestoreEnv({
        AWS_BACKUP_BUCKET: validEnvironment.AWS_BACKUP_BUCKET,
        AWS_BACKUP_KMS_KEY_ARN: validEnvironment.AWS_BACKUP_KMS_KEY_ARN,
        AWS_REGION: "us-east-1",
        AWS_RESTORE_ROLE_ARN:
          "arn:aws:iam::999999999999:role/provena-production-backup-restore",
      }),
    ).toThrow(/AWS_BACKUP_BUCKET/u);
  });
});

describe("hosted production recovery environment", () => {
  const productionProjectRef = "p".repeat(20);
  const stagingProjectRef = "s".repeat(20);
  const recoveryEnvironment = {
    DIRECT_URL: `postgresql://postgres.${projectRef}:recovery-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    PRODUCTION_SUPABASE_PROJECT_REF: productionProjectRef,
    STAGING_SUPABASE_PROJECT_REF: stagingProjectRef,
    SUPABASE_PROJECT_REF: projectRef,
    SUPABASE_REGION: "us-east-1",
    SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "recovery-storage-access-key",
    SUPABASE_STORAGE_S3_ENDPOINT: `https://${projectRef}.storage.supabase.co/storage/v1/s3`,
    SUPABASE_STORAGE_S3_REGION: "us-east-1",
    SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "recovery-storage-secret-key",
  } as const;

  it("returns one distinct TLS recovery target", () => {
    const config = parseHostedProductionRecoveryEnv(recoveryEnvironment);

    expect(config).toEqual({
      directUrl: recoveryEnvironment.DIRECT_URL,
      productionProjectRef,
      projectRef,
      region: "us-east-1",
      stagingProjectRef,
      storage: {
        accessKeyId: "recovery-storage-access-key",
        endpoint: recoveryEnvironment.SUPABASE_STORAGE_S3_ENDPOINT,
        region: "us-east-1",
        secretAccessKey: "recovery-storage-secret-key",
      },
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    { PRODUCTION_SUPABASE_PROJECT_REF: projectRef },
    { STAGING_SUPABASE_PROJECT_REF: projectRef },
    {
      DIRECT_URL: `postgresql://postgres.${productionProjectRef}:recovery-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    },
    {
      DIRECT_URL: `postgresql://postgres.${projectRef}:fake-local-only@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`,
    },
    {
      DIRECT_URL: `postgresql://postgres.${projectRef}:recovery-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=disable`,
    },
    {
      SUPABASE_STORAGE_S3_ENDPOINT: `https://${productionProjectRef}.storage.supabase.co/storage/v1/s3`,
    },
  ])("rejects a non-isolated recovery boundary", (overrides) => {
    expect(() =>
      parseHostedProductionRecoveryEnv({
        ...recoveryEnvironment,
        ...overrides,
      }),
    ).toThrow();
  });
});
