import { createHash } from "node:crypto";

import type {
  SendingReleaseEffectAdmissionPort,
  SendingReleaseEffectAdmissionRequest,
  SendingReleaseEffectAdmissionResult,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";

export type SendingReleaseEffectAdmissionStoreRequest = Readonly<{
  controlRequestId: string;
  expectedClaimToken: string;
  expectedClaimGeneration: number;
  expectedEffectClaimToken: string;
  expectedEffectClaimGeneration: number;
  providerCredentialSha256: string;
  correlationId: string;
}>;

export interface SendingReleaseEffectAdmissionStore {
  admitSendingReleaseEffect(
    request: SendingReleaseEffectAdmissionStoreRequest,
  ): Promise<SendingReleaseEffectAdmissionResult>;
}

function credentialSha256(credential: string): string {
  return `sha256:${createHash("sha256").update(credential, "utf8").digest("hex")}`;
}

export const unavailableSendingReleaseEffectAdmission: SendingReleaseEffectAdmissionPort =
  Object.freeze({
    admit: async () => Object.freeze({ outcome: "unavailable" as const }),
  });

/** Add the workflow-owned credential binding without mutating a shared store. */
export function bindSendingReleaseEffectAdmission<T extends object>(
  store: T,
  admission: SendingReleaseEffectAdmissionPort,
): T & SendingReleaseEffectAdmissionPort {
  return new Proxy(store as T & SendingReleaseEffectAdmissionPort, {
    get(target, property) {
      if (property === "admit") return admission.admit;
      return Reflect.get(target, property, target);
    },
  });
}

/**
 * Fail-closed release authority composition. The release gate deliberately
 * applies to activation and resume as well as lead add; pause, stop and reads
 * do not use this port and remain available after revocation.
 */
export function createSendingReleaseEffectAdmission(
  config: Pick<
    WorkflowsConfig,
    | "instantlyApiKey"
    | "instantlyProviderExecutionEnabled"
    | "sendingReleaseEnabled"
  >,
  store: SendingReleaseEffectAdmissionStore | null,
): SendingReleaseEffectAdmissionPort {
  if (
    !config.instantlyProviderExecutionEnabled ||
    !config.sendingReleaseEnabled ||
    config.instantlyApiKey === undefined ||
    store === null
  )
    return unavailableSendingReleaseEffectAdmission;

  const providerCredentialSha256 = credentialSha256(config.instantlyApiKey);
  return Object.freeze({
    admit: (request: SendingReleaseEffectAdmissionRequest) =>
      store.admitSendingReleaseEffect({
        controlRequestId: request.controlRequestId,
        expectedClaimToken: request.ownerToken,
        expectedClaimGeneration: request.ownerGeneration,
        expectedEffectClaimToken: request.effectToken,
        expectedEffectClaimGeneration: request.effectGeneration,
        providerCredentialSha256,
        correlationId: request.correlationId,
      }),
  });
}
