import type { Environment } from "./base.ts";
import { ConfigValidationError } from "./errors.ts";

export type ScopedSendingRuntimeConfig = Readonly<{
  sendingScopedAcceptance?: Readonly<{ grantId: string }>;
}>;

/** Explicit trusted workflow selection. Neither a grant ID alone nor an invalid
 * selector may fall back to the general policy. No credential is read here. */
export function parseScopedSendingRuntime(
  environment: Environment,
): ScopedSendingRuntimeConfig {
  const policy = environment.SENDING_AUTHORITY_POLICY;
  const grantId = environment.SENDING_SCOPED_GRANT_ID;
  const absent = (value: unknown) => value === undefined || value === "";
  if ((absent(policy) || policy === "general_v1") && absent(grantId))
    return Object.freeze({});
  if (
    policy === "scoped_acceptance_v1" &&
    typeof grantId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      grantId,
    )
  )
    return Object.freeze({
      sendingScopedAcceptance: Object.freeze({ grantId }),
    });
  throw new ConfigValidationError("scoped sending", [
    {
      path: "SENDING_AUTHORITY_POLICY/SENDING_SCOPED_GRANT_ID",
      message:
        "must select the general policy without a grant or scoped_acceptance_v1 with one UUID grant",
    },
  ]);
}
