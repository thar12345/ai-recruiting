import {
  BACKUP_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  HOSTED_PRODUCTION_RECOVERY_ENVIRONMENT_NAMES,
  parseBackupDatabaseProvisioningEnv,
  parseHostedProductionRecoveryEnv,
  parseProductionBackupDestinationEnv,
  parseProductionBackupEnv,
  parseProductionBackupRestoreEnv,
  parseProductionBackupSourceEnv,
  PRODUCTION_BACKUP_ENVIRONMENT_NAMES,
  PRODUCTION_BACKUP_RESTORE_ENVIRONMENT_NAMES,
  type BackupDatabaseProvisioningConfig,
  type HostedProductionRecoveryConfig,
  type ProductionBackupConfig,
  type ProductionBackupDestinationConfig,
  type ProductionBackupSourceConfig,
} from "./internal/backup-env.ts";

export type {
  BackupDatabaseProvisioningConfig,
  HostedProductionRecoveryConfig,
  ProductionBackupConfig,
  ProductionBackupDestinationConfig,
  ProductionBackupSourceConfig,
} from "./internal/backup-env.ts";

const environment = {
  APP_VERSION: process.env.APP_VERSION,
  AWS_BACKUP_BUCKET: process.env.AWS_BACKUP_BUCKET,
  AWS_BACKUP_KMS_KEY_ARN: process.env.AWS_BACKUP_KMS_KEY_ARN,
  AWS_BACKUP_ROLE_ARN: process.env.AWS_BACKUP_ROLE_ARN,
  AWS_RESTORE_ROLE_ARN: process.env.AWS_RESTORE_ROLE_ARN,
  AWS_REGION: process.env.AWS_REGION,
  BACKUP_DATABASE_URL: process.env.BACKUP_DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL,
  PRODUCTION_SUPABASE_PROJECT_REF: process.env.PRODUCTION_SUPABASE_PROJECT_REF,
  STAGING_SUPABASE_PROJECT_REF: process.env.STAGING_SUPABASE_PROJECT_REF,
  SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
  SUPABASE_REGION: process.env.SUPABASE_REGION,
  SUPABASE_STORAGE_S3_ENDPOINT: process.env.SUPABASE_STORAGE_S3_ENDPOINT,
  SUPABASE_STORAGE_S3_REGION: process.env.SUPABASE_STORAGE_S3_REGION,
  SUPABASE_STORAGE_S3_ACCESS_KEY_ID:
    process.env.SUPABASE_STORAGE_S3_ACCESS_KEY_ID,
  SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY:
    process.env.SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY,
};

export function loadProductionBackupConfig(): ProductionBackupConfig {
  return parseProductionBackupEnv(environment);
}

export function loadProductionBackupSourceConfig(): ProductionBackupSourceConfig {
  return parseProductionBackupSourceEnv(environment);
}

export function loadProductionBackupDestinationConfig(): ProductionBackupDestinationConfig {
  return parseProductionBackupDestinationEnv(environment);
}

export function loadProductionBackupRestoreConfig(): ProductionBackupDestinationConfig {
  return parseProductionBackupRestoreEnv(environment);
}

export function loadHostedProductionRecoveryConfig(): HostedProductionRecoveryConfig {
  return parseHostedProductionRecoveryEnv(environment);
}

export function loadBackupDatabaseProvisioningConfig(): BackupDatabaseProvisioningConfig {
  return parseBackupDatabaseProvisioningEnv(environment);
}

export {
  BACKUP_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  HOSTED_PRODUCTION_RECOVERY_ENVIRONMENT_NAMES,
  PRODUCTION_BACKUP_ENVIRONMENT_NAMES,
  PRODUCTION_BACKUP_RESTORE_ENVIRONMENT_NAMES,
};
