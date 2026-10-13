import {
  DATASET_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  parseDatasetDatabaseProvisioningEnv,
  parseProductionTrainingDatasetEnv,
  PRODUCTION_TRAINING_DATASET_ENVIRONMENT_NAMES,
  productionTrainingDatasetProjectRef,
  type DatasetDatabaseProvisioningConfig,
  type ProductionTrainingDatasetConfig,
} from "./internal/dataset-env.ts";

export type {
  DatasetDatabaseProvisioningConfig,
  ProductionTrainingDatasetConfig,
} from "./internal/dataset-env.ts";

const environment = {
  APP_ENV: process.env.APP_ENV,
  APP_VERSION: process.env.APP_VERSION,
  DATASET_DATABASE_URL: process.env.DATASET_DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL,
  SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
  TRAINING_DATASET_PSEUDONYM_KEY: process.env.TRAINING_DATASET_PSEUDONYM_KEY,
};

export function loadDatasetDatabaseProvisioningConfig(): DatasetDatabaseProvisioningConfig {
  return parseDatasetDatabaseProvisioningEnv(environment);
}

export function loadProductionTrainingDatasetConfig(): ProductionTrainingDatasetConfig {
  return parseProductionTrainingDatasetEnv(environment);
}

export {
  DATASET_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  PRODUCTION_TRAINING_DATASET_ENVIRONMENT_NAMES,
  productionTrainingDatasetProjectRef,
};
