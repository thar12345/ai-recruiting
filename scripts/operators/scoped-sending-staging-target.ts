import {
  parseDatabaseUrl,
  validHostedOwnerUrl,
  hostedUrlMatchesProject,
  readEnvironment,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";

/** The existing staging project; this does not imply a production project exists. */
export const scopedSendingStagingProjectRef = "awlmdhtbmdygijyshhyp";

export function validScopedSendingStagingDatabaseUrl(
  value: string | undefined,
): value is string {
  const parsed = value === undefined ? undefined : parseDatabaseUrl(value);
  return (
    parsed !== undefined &&
    validHostedOwnerUrl(parsed) &&
    hostedUrlMatchesProject(parsed, scopedSendingStagingProjectRef)
  );
}

export function loadScopedSendingStagingTargetConfig(
  environment: Readonly<{
    DIRECT_URL?: string | undefined;
    SUPABASE_PROJECT_REF?: string | undefined;
    SUPABASE_REGION?: string | undefined;
  }>,
): SendingReleaseAuthorityConfig {
  if (
    environment.SUPABASE_PROJECT_REF !== scopedSendingStagingProjectRef ||
    environment.SUPABASE_REGION !== "us-east-1" ||
    !validScopedSendingStagingDatabaseUrl(environment.DIRECT_URL)
  )
    throw new Error("Scoped staging operator target unavailable.");
  return Object.freeze({
    environment: "staging",
    directUrl: environment.DIRECT_URL,
  });
}

export function loadScopedSendingStagingTargetRuntimeConfig(): SendingReleaseAuthorityConfig {
  return loadScopedSendingStagingTargetConfig(readEnvironment());
}
