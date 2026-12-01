import { loadStagingBackupEnvironment } from "../../packages/config/src/staging-backup.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { verifyStagingMaintenance } from "../backup/staging-maintenance-snapshot.js";
import { maintenanceEnvironmentMatches } from "../backup/staging-maintenance-source-profile.js";

type Environment = ReturnType<typeof loadStagingBackupEnvironment>;

/** Read-only admission for the one reviewed production contract transition. */
export async function verifySourcingProductionMaintenance(
  environment: Environment,
  verifyPlatform = verifyStagingMaintenance,
): Promise<void> {
  const target: string = MAX_SCHEMA_REVISION;
  const floor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    environment.APP_ENV !== "production" ||
    !maintenanceEnvironmentMatches(
      environment.APP_ENV,
      environment.GITHUB_REF,
      "sourcing",
      environment.SUPABASE_PROJECT_REF,
    ) ||
    environment.INNGEST_ENVIRONMENT !== "production" ||
    target !== "20261008010000" ||
    floor !== target ||
    [
      environment.SENDING_RELEASE_ENABLED,
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
      environment.SLACK_CLIENT_APPROVAL_ENABLED,
    ].some((value) => value === "1")
  )
    throw new Error("sourcing_production_maintenance_preflight_failed");
  await verifyPlatform(environment);
}

/** Read-only admission for the reviewed Focus to client-submission transition. */
export async function verifyCandidateReviewProductionMaintenance(
  environment: Environment,
  verifyPlatform = verifyStagingMaintenance,
): Promise<void> {
  const target: string = MAX_SCHEMA_REVISION;
  const floor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    environment.APP_ENV !== "production" ||
    !maintenanceEnvironmentMatches(
      environment.APP_ENV,
      environment.GITHUB_REF,
      "focus",
      environment.SUPABASE_PROJECT_REF,
    ) ||
    environment.INNGEST_ENVIRONMENT !== "production" ||
    target !== "20261014222656" ||
    floor !== target ||
    [
      environment.SENDING_RELEASE_ENABLED,
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
      environment.SLACK_CLIENT_APPROVAL_ENABLED,
    ].some((value) => value === "1")
  )
    throw new Error("candidate_review_production_maintenance_preflight_failed");
  await verifyPlatform(environment);
}

/** Admit the reviewed client-mailbox transition through the Outreach selector. */
export async function verifyOutreachProductionMaintenance(
  environment: Environment,
  verifyPlatform = verifyStagingMaintenance,
): Promise<void> {
  const target: string = MAX_SCHEMA_REVISION;
  const floor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    environment.APP_ENV !== "production" ||
    !maintenanceEnvironmentMatches(
      environment.APP_ENV,
      environment.GITHUB_REF,
      "client_mailbox_production",
      environment.SUPABASE_PROJECT_REF,
      environment.APP_VERSION,
    ) ||
    environment.INNGEST_ENVIRONMENT !== "production" ||
    target !== "20261127071815" ||
    floor !== "20261117030958" ||
    [
      environment.SENDING_RELEASE_ENABLED,
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
      environment.SLACK_CLIENT_APPROVAL_ENABLED,
    ].some((value) => value === "1")
  )
    throw new Error("outreach_production_maintenance_preflight_failed");
  await verifyPlatform(environment);
}

/** Admit the reviewed LinkedIn schema transition from the exact release branch. */
export async function verifyLinkedInProductionMaintenance(
  environment: Environment,
  verifyPlatform = verifyStagingMaintenance,
): Promise<void> {
  const target: string = MAX_SCHEMA_REVISION;
  const floor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    environment.APP_ENV !== "production" ||
    !maintenanceEnvironmentMatches(
      environment.APP_ENV,
      environment.GITHUB_REF,
      "linkedin",
      environment.SUPABASE_PROJECT_REF,
      environment.APP_VERSION,
    ) ||
    environment.INNGEST_ENVIRONMENT !== "production" ||
    target !== "20261129093717" ||
    floor !== "20261127081500" ||
    [
      environment.SENDING_RELEASE_ENABLED,
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
      environment.SLACK_CLIENT_APPROVAL_ENABLED,
    ].some((value) => value === "1")
  )
    throw new Error("linkedin_production_maintenance_preflight_failed");
  await verifyPlatform(environment);
}

/** Admit the reviewed runtime schema transition from the exact release branch. */
export async function verifyRuntimeProductionMaintenance(
  environment: Environment,
  verifyPlatform = verifyStagingMaintenance,
): Promise<void> {
  const target: string = MAX_SCHEMA_REVISION;
  const floor: string = MINIMUM_RUNTIME_SCHEMA_REVISION;
  if (
    environment.APP_ENV !== "production" ||
    !maintenanceEnvironmentMatches(
      environment.APP_ENV,
      environment.GITHUB_REF,
      "runtime_20261129",
      environment.SUPABASE_PROJECT_REF,
      environment.APP_VERSION,
    ) ||
    environment.INNGEST_ENVIRONMENT !== "production" ||
    target !== "20261130143747" ||
    floor !== "20261130133859" ||
    [
      environment.SENDING_RELEASE_ENABLED,
      environment.INSTANTLY_PROVIDER_EXECUTION_ENABLED,
      environment.SND06_INACTIVE_CAMPAIGN_ENABLED,
      environment.TRIAGE_REPLY_SEND_ENABLED,
      environment.SLACK_CLIENT_APPROVAL_ENABLED,
    ].some((value) => value === "1")
  )
    throw new Error("runtime_production_maintenance_preflight_failed");
  await verifyPlatform(environment);
}
