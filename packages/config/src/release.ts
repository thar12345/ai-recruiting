import {
  HOSTED_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  parseHostedDatabaseProvisioningEnv,
  parseHostedReleaseRunContext,
  type HostedDatabaseProvisioningConfig,
  type HostedEnvironment,
} from "./internal/release-env.ts";

export type {
  HostedDatabaseProvisioningConfig,
  HostedDatabaseSlot,
  HostedEnvironment,
} from "./internal/release-env.ts";

const environment = {
  GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
  GITHUB_RUN_ID: process.env.GITHUB_RUN_ID,
  GITHUB_RUN_ATTEMPT: process.env.GITHUB_RUN_ATTEMPT,
  SUPABASE_ORG_ID: process.env.SUPABASE_ORG_ID,
  SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
  SUPABASE_REGION: process.env.SUPABASE_REGION,
  DIRECT_URL: process.env.DIRECT_URL,
  WEB_DATABASE_URL: process.env.WEB_DATABASE_URL,
  WORKER_DATABASE_URL: process.env.WORKER_DATABASE_URL,
};

export function loadHostedDatabaseProvisioningConfig(
  environmentName: HostedEnvironment,
): HostedDatabaseProvisioningConfig {
  return parseHostedDatabaseProvisioningEnv(environmentName, environment);
}

export { HOSTED_DATABASE_PROVISIONING_ENVIRONMENT_NAMES };

export function loadHostedReleaseRunContext() {
  return parseHostedReleaseRunContext(environment);
}
